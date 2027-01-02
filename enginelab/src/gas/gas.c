// The gas in the pipes, slice by slice. Every pipe is cut into slices of one to three centimetres, and in each of them the gas keeps its mass, its
// momentum and its energy (the Euler equations, for a pipe whose width may change). Shock waves, the pull of the flow on the sound, hot slugs of gas
// that drift down the pipe, friction and the heat lost to the walls all come out of these three sums. Nothing about them is added by hand.
//
// Scheme: waves are followed back along their own paths over one step and averaged with a fifth-order polynomial (as in PPM and OSMP schemes), limited
// where a front is too steep for it (Suresh and Huynh). A tone needs about six slices per wave length to get through a car's exhaust unharmed.
//
// Pressures and energies are kept as differences from a reference, so that single precision is enough for the quietest idle.
// Compiled by tools/gas.mjs. Four slices are worked on at a time.
#include <wasm_simd128.h>
#define MAX 8192
#define ENDS 256
#define OUT __attribute__((visibility("default")))
#define INLINE static inline __attribute__((always_inline))
typedef float v4 __attribute__((vector_size(16))); typedef float u4 __attribute__((vector_size(16), aligned(4))); typedef int i4 __attribute__((vector_size(16)));
static const float P = 101325, RG = 287;
#define F(n) OUT float n[MAX + 8] __attribute__((aligned(16)));
// Per slice. r: density. m: momentum. e: energy above that of still air at P. u, p: speed, and pressure above P.
F(r) F(m) F(e) F(u) F(p)
// k: dt / length of the slice. g: ratio of heats - 1. a: area of the slice, al: area of its left face, both against the pipe's own. rub: friction, 1/m.
// drag: friction that grows with the speed only (narrow channels, wool), 1/s. hot: wall temperature. film: 4 / diameter. still: heat passed on by gas at
// rest. ig: 1 / g. ka: k / a. stir: how readily moving gas gives off heat.
F(k) F(g) F(a) F(al) F(rub) F(drag) F(hot) F(film) F(still) F(ig) F(ka) F(stir)
// What reached the walls since they were last asked about: heat, and how readily it goes over.
F(q) F(h)
static F(fr) static F(fm) static F(fe)
// Per pipe: first slice, how many, how many smaller steps it takes in one of its own, and how many samples one of its own steps lasts. A pipe cut into
// thick slices needs no step for every sample: a wave takes several to cross one of them.
OUT int pipes[ENDS * 4]; static int count;
// The ends of the pipes. Number of an end: twice that of its pipe, and one more where it leads to. Each value has a row of its own, ROW apart, so that four
// ends can be worked on at once. ends: what the pipe offers there: the height of the wave that arrives, its impedance, density, temperature, enthalpy, speed,
// pressure. give: what goes through the end, as whoever is joined to it says: flow along the pipe, pressure, enthalpy of what comes in from outside.
#define ROW 516
OUT float ends[ROW * 7] __attribute__((aligned(16))), give[ROW * 3] __attribute__((aligned(16)));
#define OF(n) (ends + ROW * (n))
// geo: area of the end, the same against the area the pipe begins with, 1 where it begins and -1 where it leads to, ratio of heats - 1.
OUT float geo[ROW * 4] __attribute__((aligned(16)));
// What comes in through the ends: mass, momentum and energy, and the same gathered over the samples of a long step.
static float inn[ROW * 3] __attribute__((aligned(16))), sum[ROW * 3]; static int done[ENDS], goal[ENDS];
// Still air outside, against P.
static float dP;
OUT void setPipes(int n, float air) { count = n; dP = air; for (int i = 0; i < n; i++) { int every = pipes[i * 4 + 3]; done[i] = 0; goal[i] = every > 1 ? 1 + i % every : 1; } for (int i = 0; i < ROW * 3; i++) sum[i] = 0; } // not all at the same sample

#define L(b, i) ((v4)(*(const u4 *)((b) + (i))))
#define S(b, i, x) (*(u4 *)((b) + (i)) = (x))
INLINE v4 c4(float x) { return (v4){x, x, x, x}; }
INLINE v4 lo(v4 x, v4 y) { return (v4)wasm_f32x4_pmin((v128_t)x, (v128_t)y); }
INLINE v4 hi(v4 x, v4 y) { return (v4)wasm_f32x4_pmax((v128_t)x, (v128_t)y); }
INLINE v4 mag(v4 x) { return (v4)wasm_f32x4_abs((v128_t)x); }
INLINE v4 root(v4 x) { return (v4)wasm_f32x4_sqrt((v128_t)x); }
INLINE v4 pick(i4 c, v4 x, v4 y) { return (v4)wasm_v128_bitselect((v128_t)x, (v128_t)y, (v128_t)c); }
INLINE int any(i4 c) { return wasm_v128_any_true((v128_t)c); }
INLINE v4 minmod(v4 x, v4 y) { return hi(lo(x, y), c4(0)) + lo(hi(x, y), c4(0)); }

// Where a wave has made a front, the polynomial would ring. These are the bounds it has to stay within.
static __attribute__((noinline)) v4 bound(v4 f, v4 a2, v4 a1, v4 w, v4 b1, v4 b2, v4 n, v4 al4) {
  v4 rest = 1 - n, d0 = a1 - 2 * w + b1, dp = w - 2 * b1 + b2, dm = a2 - 2 * a1 + w;
  v4 mp = minmod(minmod(4 * d0 - dp, 4 * dp - d0), minmod(d0, dp)), mm = minmod(minmod(4 * d0 - dm, 4 * dm - d0), minmod(d0, dm));
  v4 step = w - a1, ul = w + al4 * step, md = w + rest * 0.5f * (b1 - w - mp), lc = w + rest * (0.5f * step + 1.3333333f * mm);
  v4 least = hi(lo(lo(w, b1), md), lo(lo(w, ul), lc)), most = lo(hi(hi(w, b1), md), hi(hi(w, ul), lc));
  return f + minmod(least - f, most - f);
}
// The mean, over one step, of what a wave brings to a face. w is the slice it comes from, a1 and a2 lie behind it, b1 and b2 in front. n: slices it travels in one step.
INLINE v4 trace(v4 a2, v4 a1, v4 w, v4 b1, v4 b2, v4 n) {
  v4 d1 = b1 - w, d0 = w - a1, D2 = d1 - d0, D3 = b2 - b1 - d1 - D2, D4 = D3 - (D2 - (d0 - (a1 - a2))), nn = n * n, c1 = 1 - n, c2 = 1 - nn;
  v4 f = w + c1 * 0.5f * d1 + c2 * ((4 - nn) * (1.f / 120) * D4 - (2 - n) * (1.f / 24) * D3 - (1.f / 6) * D2);
  // Fine as it is on a smooth crest (six slices per wave or more), where it lies between its neighbours, or only a whisper outside.
  i4 rough = mag(D4) > 0.8f * mag(D2); if (!any(rough)) return f;
  v4 al4 = lo(c4(4), c1 / hi(n, c4(0.05f))), top = minmod(d1, al4 * d0), x = f - w; i4 bad = rough & (x * (x - top) > 4);
  return any(bad) ? pick(bad, bound(f, a2, a1, w, b1, b2, n, al4), f) : f;
}

// Gives how many slices the fastest wave crosses in one step.
INLINE float flux(int from, int to, float part) {
  v4 quick = c4(0), zero = c4(0), top = c4(0.999f);
  for (int i = from; i < to; i += 4) {
    v4 r0 = L(r, i - 1), r1 = L(r, i), p0 = L(p, i - 1), p1 = L(p, i), u0 = L(u, i - 1), u1 = L(u, i), kk = part * L(k, i);
    v4 rm = 0.5f * (r0 + r1), irm = 1 / rm, cc = (L(g, i) + 1) * (P + 0.5f * (p0 + p1)) * irm, ic = 1 / cc, c = root(cc), um = 0.5f * (u0 + u1), Z = rm * c; quick = hi(quick, kk * (c + mag(um)));
    v4 nf = hi(zero, lo(top, kk * (c + um))), nb = hi(zero, lo(top, kk * (c - um)));
    v4 pa = L(p, i - 3), pb = L(p, i - 2), pc = L(p, i + 1), pd = L(p, i + 2), za = Z * L(u, i - 3), zb = Z * L(u, i - 2), z0 = Z * u0, z1 = Z * u1, zc = Z * L(u, i + 1), zd = Z * L(u, i + 2);
    v4 A = trace(pa + za, pb + zb, p0 + z0, p1 + z1, pc + zc, nf), B = trace(pd - zd, pc - zc, p1 - z1, p0 - z0, pb - zb, nb);
    // Faster than sound, both waves come from behind.
    i4 fast = mag(um) > c; if (any(fast)) { i4 fwd = um > 0; B = pick(fast & fwd, p0 - z0, B); A = pick(fast & ~fwd, p1 + z1, A); }
    v4 ps = 0.5f * (A + B), us = 0.5f * (A - B) * irm * c * ic;
    // Hot and cold gas drifts with the flow.
    i4 right = us > 0; v4 n0 = lo(top, kk * mag(us)), s0 = r0 - p0 * ic, s1 = r1 - p1 * ic, w = pick(right, s0, s1), b1 = pick(right, s1, s0), a1 = pick(right, L(r, i - 2) - pb * ic, L(r, i + 1) - pc * ic);
    v4 dn = b1 - w, up = w - a1, slope = 0.5f * dn - (1 + n0) * (1.f / 6) * (dn - up), rs = hi(c4(0.02f), w + (1 - n0) * minmod(slope, minmod(dn, 2 * up)) + ps * ic);
    // Area times mass, momentum (without the pressure, which acts on both sides of a wall that widens) and energy.
    v4 ar = L(al, i), ms = ar * rs * us, full = ps + P; S(fr, i, ms); S(fm, i, ms * us + ar * ps); S(fe, i, ar * us * full * (L(ig, i) + 1) + 0.5f * ms * us * us);
  }
  float x = quick[0] > quick[1] ? quick[0] : quick[1], y = quick[2] > quick[3] ? quick[2] : quick[3]; return x > y ? x : y;
}

INLINE float absf(float x) { return x < 0 ? -x : x; }
INLINE float least(float x, float y) { return x < y ? x : y; }
// What the ends of the pipes offer to whatever is joined to them: the wave that arrives there during the next sample.
static void offer(void) {
  for (int e = 0; e < count * 2; e += 4) {
    float R0[4], U0[4], Q0[4], R1[4], U1[4], Q1[4], K[4], G[4], late[4]; float U2[4], Q2[4]; // the last slice, the one before it and the one before that
    for (int i = 0; i < 4; i++) { int n = e + i < count * 2 ? e + i : e, *t = pipes + (n >> 1) * 4, s = n & 1, x = s ? t[0] + t[1] - 1 : t[0], d = s ? -1 : 1; R0[i] = r[x]; U0[i] = u[x]; Q0[i] = p[x]; U1[i] = u[x + d]; Q1[i] = p[x + d]; U2[i] = u[x + 2 * d]; Q2[i] = p[x + 2 * d]; K[i] = k[x]; G[i] = g[x]; late[i] = 2 * done[n >> 1] + 1; }
    v4 rr = L(R0, 0), uu = L(U0, 0), pp = L(Q0, 0), gg = L(G, 0), sign = -L(geo, ROW * 2 + e), ir = 1 / rr, c = root((gg + 1) * (P + pp) * ir), Z = sign * rr * c;
    v4 w = pp + Z * uu, d = w - (L(Q1, 0) + Z * L(U1, 0)), d1 = w - d - (L(Q2, 0) + Z * L(U2, 0)), nu = lo(c4(3), L(K, 0) * (c + sign * uu));
    v4 sl = 0.5f * d + pick(nu < 1, (d - d1) * (2 - nu) * (1.f / 6), c4(0)); sl = pick(sl * d < 0, c4(0), pick(mag(sl) > mag(d), d, sl)); // up to a parabola through the last three
    v4 T = (P + pp) * ir * (1 / RG); S(OF(0), e, 0.5f * (w + (1 - nu * L(late, 0)) * sl - dP)); S(OF(1), e, c / L(geo, e)); S(OF(2), e, rr); S(OF(3), e, T); S(OF(4), e, (gg + 1) / gg * RG * T + 0.5f * uu * uu); S(OF(5), e, uu); S(OF(6), e, pp - dP);
  }
}
// Slices beyond the ends, for the polynomials: the line of the last ones goes on for half a slice.
INLINE void lay(float *b, int x, int d) { float v = b[x], z = v - b[x - d], y = b[x - d] - b[x - 2 * d], s = z * y > 0 ? (absf(z) < absf(y) ? z : y) * 0.5f : 0; b[x + d] = b[x + 2 * d] = b[x + 3 * d] = v + s; }
static void ghosts(int s, int n) { int t = s + n - 1; lay(r, t, 1); lay(u, t, 1); lay(p, t, 1); lay(r, s, -1); lay(u, s, -1); lay(p, s, -1); }

static float solve(int s, int n, int i, float part, float dt) {
  float quick = flux(s + 1, s + n, part); int t = s + n;
  fr[s] = inn[i]; fm[s] = inn[ROW + i]; fe[s] = inn[ROW * 2 + i]; fr[t] = inn[i + 1]; fm[t] = inn[ROW + i + 1]; fe[t] = inn[ROW * 2 + i + 1];
  for (int j = s; j < t; j += 4) {
    v4 G = L(g, j), IG = L(ig, j), kk = part * L(ka, j), pp = L(p, j);
    v4 R = hi(c4(0.03f), L(r, j) + kk * (L(fr, j) - L(fr, j + 1))), M = L(m, j) + kk * (L(fm, j) - L(fm, j + 1) + pp * (L(al, j + 1) - L(al, j))), E = L(e, j) + kk * (L(fe, j) - L(fe, j + 1));
    // Friction slows the gas down and leaves its energy as heat.
    // A slice that is all but empty keeps the least density above, so its gas may not go on with the push of more than that: nothing in a pipe gets this fast.
    v4 IR = 1 / R, U = hi(c4(-2200), lo(c4(2200), M * IR)), speed = mag(U); U = U / (1 + dt * (L(rub, j) * speed + L(drag, j)));
    M = R * U; v4 kin = 0.5f * M * U, pn = hi(c4(-92000), G * (E - kin));
    // Heat to the walls: turbulence carries it the way it carries the friction (Reynolds and Colburn), half as much again in a flow that pulses.
    v4 full = pn + P, T = full * IR * (1 / RG), hh = L(still, j) + L(stir, j) * R * speed, away = hh * (T - L(hot, j)), cool = dt * L(film, j) * away, room = 0.2f * full * IG;
    E = kin + pn * IG - hi(-room, lo(room, cool)); pn = G * (E - kin);
    S(q, j, L(q, j) + dt * away); S(h, j, L(h, j) + dt * hh); S(r, j, R); S(m, j, M); S(e, j, E); S(u, j, U); S(p, j, pn);
  }
  ghosts(s, n); return quick;
}

INLINE void move(int x, float dm, float dh) { float R = r[x] + dm, U = u[x] * (dm < 0 ? 1 : r[x] / R), E = e[x] + dh, M = R * U; r[x] = R; m[x] = M; e[x] = E; u[x] = U; p[x] = g[x] * (E - 0.5f * M * U); }
// Pairs of slices, a tube with holes and the box around it, let gas through where the pressure differs. The same mass leaves one and enters the other.
// size: open area for each square metre of the tube's cross-section and metre of its length. V, W: the areas of the tube and of the box around it.
static void holes(int s, int o, int n, float size, float V, float W, float dt) {
  for (int j = 0; j < n; j++) {
    int x = s + j, y = o + j; float d = p[x] - p[y]; int f = d > 0 ? x : y;
    float v = 0.7f * size * V * __builtin_sqrtf(2 * absf(d) * r[f] + 1), most = absf(d) * r[f] / (1.4f * P) * 0.3f * least(V, W) / dt, mm = least(v, most) * (d > 0 ? dt : -dt), hh = (e[f] + p[f] + P * ig[f] + P) / r[f] * mm;
    move(x, -mm / V, -hh / V); move(y, mm / W, hh / W);
  }
}
// Which pipes are such pairs: tube, box, and the size of the holes.
OUT int pairs[64]; OUT float open_[64]; static int twos;
OUT void setPairs(int n) { twos = n; }

INLINE double top(double x, double y) { return x > y ? x : y; }
INLINE double low(double x, double y) { return x < y ? x : y; }
INLINE double held(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
INLINE double size(double x) { return x < 0 ? -x : x; }
#define P0 (P + dP)
// give, as the flows of mass, momentum and energy through the ends.
static void enter(void) {
  for (int e = 0; e < count * 2; e += 4) {
    v4 sign = L(geo, ROW * 2 + e), g = L(geo, ROW * 3 + e), wide = L(geo, ROW + e), S_ = L(geo, e), m = L(give, e), h = L(give, ROW * 2 + e), rho = L(OF(2), e), f = m / S_, into = f * sign;
    // The pressure at an end through which gas comes in: it has to push on what is there, at the speed it needs at that pressure. But not faster than
    // sound: then the pressure rises until it fits through.
    v4 J = 2 * L(OF(0), e) + dP, A = J + P, F = hi(into, c4(0)), y = rho * L(OF(1), e) * S_ * F * h * g / (g + 1), push = J + 2 * y / (A + root(A * A + 4 * y)), sonic = F * root(2 * g * h / (g + 2)) / (g + 1) - P;
    i4 out = into < 0; v4 q = pick(out, hi(c4(-96000), L(give, ROW + e) + dP), hi(hi(push, sonic), c4(-96000))), flow = f * wide;
    S(inn, e, flow); S(inn, ROW + e, (q + f * f * pick(out, 1 / rho, g * h / ((P + q) * (g + 1)))) * wide); S(inn, ROW * 2 + e, flow * pick(out, L(OF(4), e), h));
  }
}

// One sample of dt seconds for all pipes. Where the gas is too fast for one step, it takes smaller ones.
OUT void step(float dt) {
  enter();
  for (int i = 0; i < twos; i++) { int a = pairs[i * 2], b = pairs[i * 2 + 1], *x = pipes + a * 4, *y = pipes + b * 4; if (done[a] + 1 == goal[a]) holes(x[0], y[0], x[1], open_[i], geo[a * 2], geo[b * 2], dt * goal[a]); }
  for (int i = 0; i < count; i++) {
    int *t = pipes + i * 4, parts = t[2], far = goal[i], e = i * 2;
    if (++done[i] < far) { for (int x = 0; x < 3; x++) for (int y = e; y < e + 2; y++) sum[x * ROW + y] += inn[x * ROW + y]; continue; }
    if (far > 1) { float one = 1.f / far; for (int x = 0; x < 3; x++) for (int y = e; y < e + 2; y++) { inn[x * ROW + y] = (sum[x * ROW + y] + inn[x * ROW + y]) * one; sum[x * ROW + y] = 0; } }
    float part = (float)far / parts, quick = 0; for (int x = 0; x < parts; x++) { float f = solve(t[0], t[1], e, part, dt * part); if (f > quick) quick = f; }
    done[i] = 0; goal[i] = t[3]; quick *= (float)parts / far * t[3] * 1.06f; t[2] = quick > 0 && quick < 12 ? 1 + (int)quick : 12;
  }
  offer();
}
OUT void offers(void) { for (int i = 0; i < count; i++) ghosts(pipes[i * 4], pipes[i * 4 + 1]); offer(); }

// ---- where pipes meet. Each kind has its rows of numbers, filled in by gas.js.
// Flow from J1 behind Z1 to J2 behind Z2 (both twice the arriving waves), with a loss that grows with the square of the flow. forth, back: that loss in
// Pa/(kg/s)², for each direction. Below zero the pipe widens gently and gives pressure back.
INLINE double through(double J1, double J2, double Z, double forth, double back) { double d = J1 - J2, C = d > 0 ? forth : back, x = size(d); if (size(C) * x < 1e-6 * Z * Z) return d / Z; return (d > 0 ? 2 : -2) * x / (Z + __builtin_sqrt(top(0.16 * Z * Z, Z * Z + 4 * C * x))); }
// The most that fits through area A, from gas of density r that comes along at speed u; c is its speed of sound.
INLINE double choke(double r, double u, double c, double A) { double M = low(1.2, size(u) / c), k = 1 + 0.165 * M * M; return 0.585 * r * k * k * k * __builtin_sqrt(k) * c * A; }
INLINE void set(int e, double m, double p, double h) { give[e] = m; give[ROW + e] = p; give[ROW * 2 + e] = h; }
#define J(e) (double)ends[e]
#define Z(e) (double)ends[ROW + (e)]
#define RHO(e) (double)ends[ROW * 2 + (e)]
#define H(e) (double)ends[ROW * 4 + (e)]
#define SPEED(e) (double)ends[ROW * 5 + (e)]
// series: pipe a goes on as pipe b. Numbers: K, and the flow now.
OUT int series[ENDS * 2]; OUT double seriesN[ENDS * 2]; static int lines;
// meet: a list of pipes that end there and one of pipes that begin there. Numbers: pressure, enthalpy, the most that a square metre lets out, volume,
// whether it is part of a ring, and the push that the streams bring along there.
OUT int meets[64 * 24]; OUT double meetN[64 * 8]; static int rooms;
// shut: ends that are closed. tips: open ends. Numbers of a tip: radius, flow held back by the air in front, flow, and the pressure one metre away.
OUT int shut[ENDS], tips[32]; OUT double tipN[32 * 4]; static int closed, mouths;
OUT void setNodes(int a, int b, int c, int d) { lines = a; rooms = b; closed = c; mouths = d; }

// T0: temperature outside.
OUT void nodes(double dt, double T0) {
  const double G = 1.33, CPG = 287 * G / (G - 1), CPA = 1005;
  for (int i = 0; i < lines; i++) {
    int ai = series[i * 2], bi = series[i * 2 + 1]; double *N = seriesN + i * 2; int a = ai * 2 + 1, b = bi * 2; double A = geo[a], B = geo[b], x = 1 / A, y = 1 / B;
    double half = 0.5 / (N[1] >= 0 ? RHO(a) : RHO(b)), hit = (x - y) * (x - y), tight = 0.4 * size(x - y) * top(x, y), k = N[0] * top(x * x, y * y);
    // The speed changes with the area, and part of that is lost: all of the difference where a jet shoots into a wide room, less where it has to squeeze.
    double m = through(2 * J(a), 2 * J(b), Z(a) + Z(b), half * (y * y - x * x + (x > y ? hit : tight) + k), half * (x * x - y * y + (y > x ? hit : tight) + k));
    double full = m > 0 ? choke(RHO(a), SPEED(a), Z(a) * A, low(A, B)) : choke(RHO(b), SPEED(b), Z(b) * B, low(A, B)), w = N[1] = held(m, -full, full);
    set(a, w, 2 * J(a) - Z(a) * w, H(b)); set(b, w, 2 * J(b) + Z(b) * w, H(a));
  }
  for (int i = 0; i < rooms; i++) {
    // The pipes feel the pressure that the room will have half a step later. With that of the step before, a fast wave always gets a little more back than it gave, and between two
    // joints that lie close together (an X-pipe, a flap) that is enough to ring by itself as soon as little gas flows: 2,400 Hz at idle, 28 dB louder than the
    // engine.
    // The joint is a small room. What flows in fills and heats it, what leaves empties it; a stream that turns in loses part of its push.
    const int *l = meets + i * 24, ins = l[0], outs = l[1]; double *N = meetN + i * 8, was = N[0], p = was, h = N[1], crit = N[2], V = N[3], into = 0, heat = 0, more, brought = 0, given = 0, asked = 0; const int strict = N[4] > 0; l += 2;
    double flow = 0, give = 0; for (int k = 0; k < ins + outs; k++) { int e = l[k] * 2 + (k < ins); flow += (2 * J(e) - was) / Z(e); give += 1 / Z(e); }
    const double stiff = 0.5 * (G - 1) * h * dt / V; p += stiff * flow / (1 + stiff * give); more = p + N[5];
    for (int k = 0; k < ins; k++) {
      int a = l[k] * 2 + 1; double S = geo[a], loss = 0.125 / (RHO(a) * S * S), free = strict && 2 * J(a) < more ? -through(more, 2 * J(a), Z(a), 4 * loss, 4 * loss) : through(2 * J(a), p, Z(a), loss, loss), m = held(free, -crit * S, choke(RHO(a), SPEED(a), Z(a) * S, S));
      set(a, m, 2 * J(a) - Z(a) * m, h); if (strict) { double w = 4 * loss * m * m * m; if (m > 0) { brought += m; given += w; } else asked -= w; } into += m; heat += m * (m > 0 ? H(a) : h);
    }
    for (int k = ins; k < ins + outs; k++) {
      // In a ring of pipes the books have to be right: gas that leaves the joint has to be brought up to speed, and that costs pressure. The steady flow
      // brings along two fifths of what it had (a bend and a merge cost the rest), but a wave has to pay in full. Without this, the ring feeds itself and howls.
      int b = l[k] * 2; double S = geo[b], cost = strict ? 0.5 / (RHO(b) * S * S) : 0, free = strict && more > 2 * J(b) ? through(more, 2 * J(b), Z(b), cost, cost) : (p - 2 * J(b)) / Z(b), m = held(free, -choke(RHO(b), SPEED(b), Z(b) * S, S), crit * S);
      set(b, m, 2 * J(b) + Z(b) * m, h); if (strict) { double w = cost * m * m * m; if (m < 0) { brought -= m; given -= w; } else asked += w; } into -= m; heat -= m * (m > 0 ? h : H(b));
    }
    if (strict) N[5] += low(1, 50 * dt) * ((brought > 0 ? 0.4 * low(given, asked) / brought : 0) - N[5]);
    double y = G - 1, M = (P0 + was) * V * CPG / (287 * h), U = M * h / G, now = top(U * 0.5, U + heat * dt); // mass in it, and energy
    p = N[0] = held(now * y / V - P0, -0.9 * P0, 14 * P0); h = N[1] = held(now * G / top(M * 0.5, M + into * dt), 2.4e5, 3e6); N[2] = 0.67 * (P0 + p) / __builtin_sqrt(287 * h / CPG);
  }
  for (int i = 0; i < closed; i++) { set(shut[i], 0, 2 * J(shut[i]), 9e5); }
  // The open end of a pipe. The air in front of it has to be pushed out of the way (0.61 radii of it swing along), and what isn't thrown back is sound: the
  // pressure one metre away follows from how fast the volume that comes out changes.
  for (int i = 0; i < mouths; i++) {
    int a = tips[i] * 2 + 1; double *N = tipN + i * 4, S = geo[a], z = Z(a), wave = 2 * J(a), into = N[2] < 0 ? 1.5 / (2 * 1.2 * S * S) * -N[2] : 0;
    double free = (wave + z * N[1]) / (2 * z + into), most = choke(RHO(a), SPEED(a), z * S, S), m = N[2] = low(free, most), p = wave - z * m, k = 0.6133 * N[0] / (S * dt);
    // At the speed of sound the pressure that is left over no longer moves the air outside any faster: it goes on in the jet.
    double hold = free > most ? (m - N[1]) * k : p - into * m; N[1] += hold / k; set(a, m, p, CPA * T0); N[3] = 0.4076 * N[0] * hold * 1.2 / RHO(a);
  }
}

// ---- the cylinders of a four-stroke, sample by sample. What happens once per cycle (the fuel, how the charge will burn) is decided in sim.js: event says when.
#define MATHS(name) __attribute__((import_module("m"), import_name(#name)))
double pow(double, double) MATHS(pow); double exp(double) MATHS(exp); double log(double) MATHS(log);
// One row of numbers per cylinder, in the order that gas.js knows.
enum { own, force, late, fire, bank, m_, T_, burnt, fuel, p_, V_, phi, xb, dur, start, heat, on, spark, inject, pr, Tr, knocked, pitch, back, flowOut, lastP, ring, gone, rang, retard, hc, ready, t_, I_, pre, burnFuel, lambda, newAir, newFuel, backX, backF, outX, outF, mb, me, grab, rate, half_, guess, slow, slow0, kT, kp, stir_, rho0, airWas, pot, quick, gap, early, FIELDS };
#define CYLS 16
OUT double cyls[CYLS * 64]; OUT int cylPipes[CYLS * 2]; OUT double pots[CYLS * 2]; // pots: unburnt fuel and air that gather in the exhaust
// Areas of the valves for each half degree: intake and exhaust, small and big cam.
OUT double lifts[4 * 1444];
// plan: what stays as it is while the engine runs. dial: what changes with every sample, and what comes out. seed: of the hiss.
OUT double reach[CYLS]; // about half of what a primary holds, for each cylinder
OUT double plan[24], dial[40]; OUT unsigned seed; OUT int event[CYLS];
enum { N_, A_, CRANK, ROD, VC, HB, BORE, RINGS, LASH, SLAP, DIESEL, AFR, RON, DRY, CONTROL, IN_CYL, IN_OPEN, EX_SHUT, IN_SHUT, IN_OPEN2, EX_SHUT2, IN_SHUT2 };
enum { ANGLE, TURN, DT, SHIFT, CAM, COOLED, INSIDE, AIR, SPEED_, WALL, COLD, RPM, HIT, GONE, TORQUE, SLAM, TICK, RINGING, AFTER, FRONT, PEAK, KNOCK, EGT, EGTM, BACK, HISS, INTO, HEAT, BLOW_A, BLOW_B, BLOW_C, BRAKE };
#define PI 3.14159265358979323846
#define RA 287.
static double rnd(void) { unsigned x = seed; x ^= x << 13; x ^= x >> 17; x ^= x << 5; seed = x; return x / 4294967296.; }
INLINE int passed(double from, double to, double x) { return from <= to ? from < x && to >= x : from < x || to >= x; }
INLINE double wrap(double a) { a -= 720 * __builtin_floor(a / 720); return a; }
INLINE double turned(double a) { return a >= 2 * PI ? a - 2 * PI : a; }
INLINE void circle(double a, double *s, double *c) {
  double n = __builtin_floor(a * (2 / PI) + 0.5), x = a - n * (PI / 2), y = x * x; int q = (int)n & 3;
  double S = x * (1 + y * (-1. / 6 + y * (1. / 120 + y * (-1. / 5040 + y * (1. / 362880 - y * (1. / 39916800)))))), C = 1 + y * (-0.5 + y * (1. / 24 + y * (-1. / 720 + y * (1. / 40320 + y * (-1. / 3628800 + y * (1. / 479001600))))));
  double u = q & 1 ? C : S, v = q & 1 ? S : C; *s = q & 2 ? -u : u; *c = q == 1 || q == 2 ? -v : v;
}
// Flow through an opening of effective area a from pressure pu (absolute) to pd < pu. fast: 1 / root(R * temperature) of the gas in front.
INLINE double orifice(double pu, double pd, double fast, double a) { double x = pd / pu; if (!(x < 1) || pu <= 0) return 0; double f = 0.6847; if (x > 0.528) { x = (x - 0.528) / 0.472; f *= __builtin_sqrt(1 - x * x); } return a * pu * fast * f; } // an ellipse is within 1% of the exact curve
// Flow out of the cylinder (above 0) or into it. The pressure on both sides gives way as it flows, so it is solved for, not guessed.
// D: what stands behind a stream out of the pipe pushes it in: its speed counts as pressure.
static double valveFlow(double p, double T, double pd, double Td, double Zp, double area, double kc, double D) {
  double d = p - pd; if (d == 0) return 0;
  int outward = d > 0; double k = kc * 1.05 + Zp, lo = 0, hi = size(d) / k, fast = 1 / __builtin_sqrt(RA * (outward ? T : Td)), m = low(hi, outward ? orifice(p, top(pd, 1e3), fast, area) : orifice(pd, p, fast, area)); if (m <= 0) return 0;
  for (int i = 0; i < 5; i++) {
    double pu = outward ? p - kc * m : pd - Zp * m + D * m * m, pl = outward ? pd + Zp * m : p + kc * m, f = pu > pl ? orifice(pu, top(pl, 1e3), fast, area) - m : -m;
    if (f > 0) lo = m; else hi = m; double guess = m + 0.5 * f; m = guess > lo && guess < hi ? guess : 0.5 * (lo + hi);
  }
  return outward ? m : -m;
}
// The flame starts as a kernel at the plug and grows as a ball, until it meets the piston and the walls. Eddies carry it into the fresh gas at the speed
// they turn at, and what they have wrapped up burns from their edges (Blizard and Keck). How fast the flame eats into still gas follows from pressure,
// temperature and mixture (Metghalchi and Keck). So bore, compression, engine speed, boost, mixture and timing all change the burn by themselves.
static void flame(double *c, double v, double dt) {
  double Tu = c[Tr] * pow(top(0.3, c[p_] / c[pr]), 0.25), ru = c[p_] / (RA * Tu), SL = c[slow0] * pow(Tu / 298, c[kT]) * pow(c[p_] / 101325, c[kp]), up = c[stir_] * pow(ru / c[rho0], 1. / 3), H_ = v / plan[A_];
  double thin = 1 + 2100 / Tu, vol = v * (c[mb] * thin + c[me] - c[mb]) / (c[mb] * thin + 1 - c[mb]), ball = pow(top(vol, 0) * 3 / (2 * PI), 1. / 3), rad = ball < H_ ? ball : __builtin_sqrt((vol + PI * H_ * H_ * H_ / 3) / (PI * H_)), full = vol / v, area = (rad < H_ ? 2 * PI * rad * rad : 2 * PI * rad * H_) * __builtin_sqrt(top(0.003, 1 - full * full));
  double E = low(0.35 * H_, 0.012), fine = E * __builtin_sqrt(15 * 5.5e-5 / (ru * up * E)), tau = fine / SL, eat = ru * area / c[m_];
  c[grab] = c[me] < 1 ? eat * (SL + up * (1 - exp(-rad / top(E, 1e-3)))) : 0; c[rate] = low(1 / dt, eat * SL + top(0, c[me] - c[mb]) / tau);
}

OUT void cylinders(int w) {
  double *d = dial; const double *Y = plan, dt = d[DT], turn = d[TURN], pistonA = Y[A_], rk = Y[CRANK], rod = Y[ROD], pa = P0, kc0 = 1.33 * RA * dt, cooled = d[COOLED], inside = d[INSIDE]; double bias = d[HISS]; const int n = (int)Y[N_], diesel = Y[DIESEL] > 0, cam = d[CAM] > 0; const double *in = lifts + cam * 2888, *ex = in + 1444;
  double openAt = wrap(Y[cam ? IN_OPEN2 : IN_OPEN] + d[SHIFT]), shutAt = wrap(Y[cam ? IN_SHUT2 : IN_SHUT] + d[SHIFT]), exShut = Y[cam ? EX_SHUT2 : EX_SHUT], gone_ = 0, torque = 0, slam = 0, tick = 0, ringing = 0, blowA = 0, blowB = 0, blowC = 0;
  for (int i = 0; i < n; i++) {
    double *c = cyls + i * 64, old = c[phi], x = d[ANGLE] - c[fire], sn, cs; if (x < 0) x += 720; while (x >= 720) x -= 720; c[phi] = x; circle(x * (PI / 180), &sn, &cs);
    double q_ = __builtin_sqrt(rod * rod - rk * rk * sn * sn), v = Y[VC] + pistonA * (rk + rod - rk * cs - q_);
    // Squeezed or let out.
    double T = c[T_], gam = held(1.4 - 7.2e-5 * (T - 300), 1.25, 1.4), y = c[V_] / v - 1, kk = gam - 1; T *= 1 + kk * y * (1 + 0.5 * (kk - 1) * y * (1 + (kk - 2) * y / 3)); c[V_] = v; double cv = RA / kk;
    // The valves open and shut: what follows from it is worked out right after this sample.
    int ev = passed(old, x, openAt) | passed(old, x, shutAt) << 1; event[i] = ev;
    // Fire.
    double before = 720 - c[start]; if (c[on] == 0 && c[ready] > 0 && (c[start] >= 0 ? x >= before || x < 90 : x >= -c[start] && x < 90)) { c[on] = c[spark] > 0; c[ready] = 0; c[xb] = 0; c[t_] = 0; c[I_] = 0; c[mb] = c[me] = 0.002; c[half_] = 0; }
    if (c[on] > 0) {
      c[t_] += turn; double z = c[t_] / c[dur], b;
      if (diesel) { // a small first shot, if there is one; then what had time to mix before it caught fire, all at once; then the rest as fast as it finds air
        double late = c[t_] - c[gap], f = c[pre], g = c[early], u = top(0, late) / c[quick], e = low(1, c[t_] / (c[quick] * 0.8)); z = late / c[dur];
        b = g * (1 - exp(-5 * e * e * __builtin_sqrt(e))) + (late > 0 ? f * (1 - exp(-5 * u * u * __builtin_sqrt(u))) + (1 - f - g) * (1 - exp(-4.5 * pow(z, 1.35))) : 0); }
      else { if ((w & 1) == 0 || c[t_] <= turn) flame(c, v, 2 * dt); c[mb] = low(1, c[mb] + c[rate] * dt); c[me] = low(1, c[me] + c[grab] * dt); b = c[mb]; if (c[half_] == 0 && b > 0.5) c[half_] = c[t_]; }
      if (c[knocked] > 0) b = low(1, top(b, c[xb] + (1 - c[xb]) * 0.22));
      double dx = top(0, b - c[xb]), f = dx * c[burnFuel]; c[xb] = b; T += dx * c[heat] / (c[m_] * cv); c[fuel] -= f; c[burnt] += f * (1 + Y[AFR]);
      if ((diesel ? z > 1.3 : x > 130 && x < 360) || b > 0.997) { c[on] = 0; c[fuel] = top(0, c[fuel]); }
      // The gas the flame hasn't reached yet gets hot too, and goes off by itself when it has been hot for too long.
      if (!diesel && c[knocked] == 0 && b < 0.88 && (w & 3) == 0) {
        double Tu = c[Tr] * pow(top(0.2, c[p_] / c[pr]), 0.248), atm = c[p_] / pa;
        if (Tu > 650) c[I_] += c[slow] * dt * 4000 * 0.62 / (17.68 * Y[RON] * pow(atm, -1.7) * exp(3800 / Tu));
        if (c[I_] > 1) { double left = 1 - b; c[knocked] = 1; c[ring] += left * left * c[p_] * d[HIT]; c[pitch] = 1 + 0.07 * (rnd() * 2 - 1); d[KNOCK] = top(d[KNOCK], left); if (Y[CONTROL] > 0) c[retard] = low(18, c[retard] + 1 + 5 * left); }
      }
    }
    // Heat to the walls.
    double M = c[m_], p0 = M * RA * T / v, wv = 2.28 * d[SPEED_] + (c[on] > 0 ? 7 : 1.5) + 1;
    if (((w + i) & 7) == 0) c[hc] = Y[HB] * exp(0.8 * log(p0 / 1000 * wv) - 0.55 * log(T)) * (2.3 * pistonA + PI * Y[BORE] * (v - Y[VC]) / pistonA);
    T -= c[hc] * (T - d[WALL]) * dt / (M * cv); if (!(T > 200)) T = 200; double pp = M * RA * T / v;

    // Exhaust valve.
    int a = cylPipes[i * 2] * 2, b = cylPipes[i * 2 + 1] * 2 + 1; double j = x * 2; int ji = (int)j; double jx = j - ji, area = (ex[ji] * (1 - jx) + ex[ji + 1] * jx) * c[own]; // castings are never all alike
    // An engine brake cracks the exhaust valves open when the air is squeezed most, so none of that work comes back.
    if (d[BRAKE] > 0 && (x > 675 || x < 50)) { double u = (x > 360 ? x - 675 : x + 45) / 95, s, o; circle(u * PI, &s, &o); area += 0.022 * d[BRAKE] * pistonA * s * s * c[own]; }
    double wave = 2 * J(a), zp = Z(a), after, front, m = 0, *pot_ = pots + (int)c[pot] * 2;
    if (area > 1e-9) {
      m = valveFlow(pp, T, pa + wave, ends[ROW * 3 + a], zp, area, kc0 * T / v, 0.5 / (RHO(a) * geo[a] * geo[a]));
      if (m > 0) {
        double dm = low(m * dt, M * 0.4), share = dm / M, mix = low(1, dm / (reach[i] * RHO(a))), lost = c[fuel] * share; c[flowOut] += dm; c[outX] += (c[burnt] / M - c[outX]) * mix; c[outF] += (c[fuel] / M - c[outF]) * mix; pot_[0] += lost; pot_[1] += top(0, (M - c[burnt] - c[fuel]) * share);
        c[burnt] -= c[burnt] * share; c[fuel] -= lost; T -= dm * RA * T / (M * cv); M -= dm; d[EGT] += dm * T; d[EGTM] += dm;
      } else { double dm = -m * dt; T += dm * (ends[ROW * 3 + a] * (cv + RA) - cv * T) / (M * cv + dm * cv); M += dm; c[burnt] += dm * c[outX]; c[fuel] += dm * c[outF]; }
    }
    gone_ += m;
    // Gas rushing through a narrow gap is noisy.
    double hiss = 0; if (area >= 1e-9) { double s = low(1, size(m) / (area * 180 + 1e-9)); bias += 0.15 * (rnd() * 2 - 1 - bias); hiss = m * s * 0.045 * d[AIR] * bias; } // near 1 the gap is choked
    after = held(wave + zp * (m + hiss), -0.9 * pa, 14 * pa); set(a, m + hiss, after, RA * 1.33 / 0.33 * T);
    // Intake valve.
    double k2 = (x - d[SHIFT]) * 2; if (k2 < 0) k2 += 1440; else if (k2 >= 1440) k2 -= 1440; int ki = (int)k2; double kx = k2 - ki, inn_ = (in[ki] * (1 - kx) + in[ki + 1] * kx) * c[own], mi = 0; wave = 2 * J(b); zp = Z(b);
    if (inn_ > 1e-9) {
      double Tin = top(200, ends[ROW * 3 + b] - cooled); pp = M * RA * T / v; mi = valveFlow(pp, T, pa + wave, Tin, zp, inn_, kc0 * T / v, 0.5 / (RHO(b) * geo[b] * geo[b]));
      if (mi > 0) { double dm = low(mi * dt, M * 0.4), share = dm / M; c[backX] = (c[backX] * c[back] + dm * c[burnt] / M) / (c[back] + dm); c[back] += dm; c[burnt] -= c[burnt] * share; c[fuel] -= c[fuel] * share; T -= dm * RA * T / (M * cv); M -= dm; c[backF] = c[fuel] / M; }
      else if (mi < 0) {
        double dm = -mi * dt, Tn = Tin, new_ = dm; if (c[back] > 0) { double o = low(c[back], dm); c[back] -= o; c[burnt] += o * c[backX]; c[fuel] += o * c[backF]; new_ = dm - o; }
        if (new_ > 0) { // Fuel that goes straight into the cylinder takes no room from the air that comes in.
          double af = Y[AFR] * c[lambda], f = c[inject] > 0 && !diesel ? new_ / (1 + af / Y[DRY]) : 0, share = Y[IN_CYL], extra = f * share * (1 + 1 / af); f = f * (1 - share) + extra; M += extra; c[fuel] += f; c[newAir] += new_ - f + extra; c[newFuel] += f; }
        if (inside > 0 && c[inject] > 0 && !diesel) Tn -= inside; // sprayed into the cylinder, it cools the air in there
        T += dm * (Tn * (cv + RA) - cv * T) / (M * cv + dm * cv); M += dm;
      }
    }
    front = held(wave + zp * mi, -0.95 * pa, 9 * pa); set(b, -mi, front, 1005 * T);
    pp = M * RA * T / v; c[p_] = pp; c[T_] = T; c[m_] = M; if (pp > d[PEAK]) d[PEAK] = pp;
    // On the crank.
    torque += (pp - pa) * pistonA * rk * sn * (1 + rk * cs / q_);
    // What the metal hears of it: how fast the pressure rises, the valves landing, the piston changing sides.
    double dp = pp - c[lastP]; c[lastP] = pp; slam += dp > 0 ? dp : dp * 0.3;
    if (diesel) { double a1 = i * 137 % 360 * (PI / 180), s1, c1; circle(a1, &s1, &c1); blowA += dp * (1 + 0.5 * s1); blowB += dp * (1 + 0.6 * c1); blowC += dp * (1 - 0.35 * s1 - 0.5 * c1); } // each cylinder shakes another end of the block
    if (passed(old, x, exShut) || ev & 2) tick += (1 + 0.6 * d[COLD]) * (0.5 + 0.5 * rnd()) * (0.12 + Y[LASH]) * pow(d[RPM] / 3000, 1.1);
    // Pushed hard by the fire, the piston crosses over to the other wall.
    if (passed(old, x, 8)) slam += top(0, pp - pa) * 0.1 * Y[SLAP] * (1 + 1.6 * d[COLD]);
    if (c[ring] > 1) { double s, o; c[ring] *= 1 - 800 * dt; c[gone] = turned(c[gone] + 2 * PI * Y[RINGS] * c[pitch] * dt); c[rang] += 0.06 * (c[ring] - c[rang]); circle(c[gone], &s, &o); ringing += c[rang] * s; }
    if (passed(old, x, 0)) c[flowOut] = 0;
    if (i == 0) { d[BACK] += after; d[AFTER] = after; d[FRONT] = front; }
  }
  d[GONE] = gone_; d[TORQUE] = torque; d[SLAM] = slam; d[TICK] = tick; d[RINGING] = ringing; d[HISS] = bias; d[BLOW_A] = blowA; d[BLOW_B] = blowB; d[BLOW_C] = blowC;
}

// ---- into the runners
INLINE double fits(int e, double m, double p, double T) { double S = geo[e]; return held(m, -choke(RHO(e), SPEED(e), Z(e) * S, S), 0.67 * p / __builtin_sqrt(RA * T) * S); }
// From a plenum at pressure p (above the air outside) and temperature T. Leaves the flow out of it and the heat that goes along.
OUT void runners(double p, double T) {
  double into = 0, heat = 0; for (int i = 0; i < (int)plan[N_]; i++) { int e = cylPipes[i * 2 + 1] * 2; double S = geo[e], half = 0.5 / (RHO(e) * S * S), m = fits(e, through(p, 2 * J(e), Z(e), half * 1.1, 0), P0 + p, T); set(e, m, 2 * J(e) + Z(e) * m, 1005 * T); into -= m; heat -= m * (m > 0 ? T : (double)ends[ROW * 3 + e]); }
  dial[INTO] = into; dial[HEAT] = heat;
}
// Through a throttle each, whose loss is r.
static double each[CYLS];
OUT void stacks(double p, double r, double T) {
  double into = 0, all = 0; for (int i = 0; i < (int)plan[N_]; i++) { int e = cylPipes[i * 2 + 1] * 2; double m = fits(e, through(p, 2 * J(e), Z(e) + 2, r, r), P0 + p, T); m = each[i] += 0.5 * (m - each[i]); set(e, m, 2 * J(e) + Z(e) * m, 1005 * T); into += m; all += 2 * J(e); }
  dial[INTO] = into; dial[HEAT] = all;
}
