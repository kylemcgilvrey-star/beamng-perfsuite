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
// Per pipe: first slice, how many, and how many smaller steps it takes in one.
OUT int pipes[ENDS * 4]; static int count;
// Per pipe and end, what comes in from outside: mass, momentum and energy through the end; and what the pipe offers there: the pressure of the wave
// that arrives (twice its height), density, speed of sound, temperature, speed, pressure.
OUT float inn[ENDS * 8], out[ENDS * 16];
OUT void setPipes(int n) { count = n; }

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
// What the ends of a pipe offer to whatever is joined to them: the wave that arrives there during the next step.
static void offer(int i, int s, int n) {
  for (int side = 0; side < 2; side++) {
    int x = side ? s + n - 1 : s, y = side ? x - 1 : x + 1, z = side ? x - 2 : x + 2; float *o = out + (i * 2 + side) * 8;
    float c = __builtin_sqrtf((g[x] + 1) * (P + p[x]) / r[x]), Z = side ? r[x] * c : -r[x] * c, un = side ? u[x] : -u[x];
    float w = p[x] + Z * u[x], w1 = p[y] + Z * u[y], w2 = p[z] + Z * u[z], nu = least(3, k[x] * (c + un)), d = w - w1, d1 = w1 - w2;
    float sl = 0.5f * d + (nu < 1 ? (d - d1) * (2 - nu) / 6 : 0); if (sl * d < 0) sl = 0; else if (absf(sl) > absf(d)) sl = d; // up to a parabola through the last three
    o[0] = w + (1 - nu) * sl; o[1] = r[x]; o[2] = c; o[3] = (P + p[x]) / (RG * r[x]); o[4] = u[x]; o[5] = p[x];
  }
}
// Slices beyond the ends, for the polynomials: the line of the last ones goes on for half a slice.
INLINE void lay(float *b, int x, int d) { float v = b[x], z = v - b[x - d], y = b[x - d] - b[x - 2 * d], s = z * y > 0 ? (absf(z) < absf(y) ? z : y) * 0.5f : 0; b[x + d] = b[x + 2 * d] = b[x + 3 * d] = v + s; }
static void ghosts(int s, int n) { int t = s + n - 1; lay(r, t, 1); lay(u, t, 1); lay(p, t, 1); lay(r, s, -1); lay(u, s, -1); lay(p, s, -1); }

static float solve(int s, int n, int i, float part, float dt) {
  float quick = flux(s + 1, s + n, part), *A = inn + i * 8, *B = A + 4; int t = s + n;
  fr[s] = A[0]; fm[s] = A[1]; fe[s] = A[2]; fr[t] = B[0]; fm[t] = B[1]; fe[t] = B[2];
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

// One step of dt seconds for all pipes. Where the gas is too fast for one, it takes smaller ones.
OUT void step(float dt) {
  for (int i = 0; i < count; i++) {
    int *t = pipes + i * 4, s = t[0], n = t[1], parts = t[2]; float part = 1.f / parts, quick = 0;
    for (int x = 0; x < parts; x++) { float f = solve(s, n, i, part, dt * part); if (f > quick) quick = f; }
    quick *= parts * 1.06f; t[2] = quick > 0 && quick < 12 ? 1 + (int)quick : 12; offer(i, s, n);
  }
}
OUT void offers(void) { for (int i = 0; i < count; i++) { int *t = pipes + i * 4; ghosts(t[0], t[1]); offer(i, t[0], t[1]); } }

INLINE void move(int x, float dm, float dh) { float R = r[x] + dm, U = u[x] * (dm < 0 ? 1 : r[x] / R), E = e[x] + dh, M = R * U; r[x] = R; m[x] = M; e[x] = E; u[x] = U; p[x] = g[x] * (E - 0.5f * M * U); }
// Pairs of slices, a tube with holes and the box around it, let gas through where the pressure differs. The same mass leaves one and enters the other.
// size: open area for each square metre of the tube's cross-section and metre of its length. V, W: the areas of the tube and of the box around it.
OUT void holes(int s, int o, int n, float size, float V, float W, float dt) {
  for (int j = 0; j < n; j++) {
    int x = s + j, y = o + j; float d = p[x] - p[y]; int f = d > 0 ? x : y;
    float v = 0.7f * size * V * __builtin_sqrtf(2 * absf(d) * r[f] + 1), most = absf(d) * r[f] / (1.4f * P) * 0.3f * least(V, W) / dt, mm = least(v, most) * (d > 0 ? dt : -dt), hh = (e[f] + p[f] + P * ig[f] + P) / r[f] * mm;
    move(x, -mm / V, -hh / V); move(y, mm / W, hh / W);
  }
}
