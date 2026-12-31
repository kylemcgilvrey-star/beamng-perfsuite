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
#define MAX 6144
#define ENDS 160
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
#define ROW 324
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
    v4 IR = 1 / R, U = M * IR, speed = mag(U); U = U / (1 + dt * (L(rub, j) * speed + L(drag, j)));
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
    // The joint is a small room. What flows in fills and heats it, what leaves empties it; a stream that turns in loses part of its push.
    const int *l = meets + i * 24, ins = l[0], outs = l[1]; double *N = meetN + i * 8, p = N[0], h = N[1], crit = N[2], V = N[3], into = 0, heat = 0, more = p + N[5], brought = 0, given = 0, asked = 0; const int strict = N[4] > 0; l += 2;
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
    double y = G - 1, M = (P0 + p) * V * CPG / (287 * h), U = M * h / G, now = top(U * 0.5, U + heat * dt); // mass in it, and energy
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
