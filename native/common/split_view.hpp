#pragma once
// BeamNG's split screen, one packet per frame from the Lua mod:
//   PFV1 <n> <on> <pictures> <hold> <window w> <window h> <near> <count> { <x> <y> <w> <h> <position3> <right3> <up3> <forward3> <fov> }
// pictures: frames to generate between two real ones, 0 none. hold: 1 while something is being switched. Metres, z up, radians, pixels.
// Also the camera mathematics and the search for which DLSS call draws which view. No Windows headers, so it can be tested anywhere.
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>

namespace pfs {

struct SplitView {
    int x = 0, y = 0, w = 0, h = 0;
    float pos[3] = {}, right[3] = {}, up[3] = {}, fwd[3] = {}, fov = 1;
};
struct SplitPacket {
    static constexpr int kViews = 8;
    unsigned n = 0;
    int on = 0, pictures = 0, hold = 0, width = 0, height = 0, count = 0;
    float near_plane = 0.1f;
    SplitView view[kViews];
};

inline bool parse_split(const char* text, SplitPacket& o) {
    if (std::strncmp(text, "PFV1 ", 5) != 0) return false;
    const char* p = text + 5;
    bool ok = true;
    const auto num = [&]() -> double {
        char* end = nullptr;
        const double v = std::strtod(p, &end);
        if (end == p || !std::isfinite(v) || std::fabs(v) > 1e9) { ok = false; return 0; }
        p = end;
        return v;
    };
    o = {};
    o.n = unsigned(num());
    o.on = int(num()); o.pictures = int(num()); o.hold = int(num());
    o.width = int(num()); o.height = int(num());
    o.near_plane = float(num());
    o.count = int(num());
    if (!ok || o.count < 0 || o.count > SplitPacket::kViews || o.pictures < 0 || o.pictures > 7 || !(o.near_plane > 0)) return false;
    for (int i = 0; i < o.count && ok; ++i) {
        SplitView& v = o.view[i];
        v.x = int(num()); v.y = int(num()); v.w = int(num()); v.h = int(num());
        for (float* a : {v.pos, v.right, v.up, v.fwd}) for (int k = 0; k < 3; ++k) a[k] = float(num());
        v.fov = float(num());
        const auto dot = [](const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
        for (const float* a : {v.right, v.up, v.fwd}) ok = ok && std::fabs(dot(a, a) - 1) < 0.02f;
        ok = ok && std::fabs(dot(v.right, v.fwd)) < 0.02f && std::fabs(dot(v.up, v.fwd)) < 0.02f && std::fabs(dot(v.right, v.up)) < 0.02f;
        ok = ok && v.w >= 0 && v.h >= 0 && v.fov > 0.02f && v.fov < 3.0f;
    }
    return ok;
}

// ---------------------------------------------------------------- matrices: row vectors, row major (Streamline's and Direct3D's order)

struct Mat { double m[4][4] = {}; };
inline Mat mul(const Mat& a, const Mat& b) {
    Mat r;
    for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) for (int k = 0; k < 4; ++k) r.m[i][j] += a.m[i][k] * b.m[k][j];
    return r;
}
struct Lens { double sx = 1, sy = 1, near_plane = 0.1, far_plane = 0; bool inverted = true; };   // far 0: infinitely far
inline Lens lens_of(const SplitView& v, float near_plane, bool inverted) {
    const double t = std::tan(double(v.fov) / 2), aspect = v.h > 0 ? double(v.w) / v.h : 1;
    return {1 / (t * aspect), 1 / t, near_plane, inverted ? 0.0 : 20000.0, inverted};
}
inline void depth_terms(const Lens& l, double& a, double& b) {   // depth = a + b / distance
    const double n = l.near_plane, f = l.far_plane;
    if (l.inverted) { a = f > 0 ? -n / (f - n) : 0; b = f > 0 ? n * f / (f - n) : n; }
    else { a = f > 0 ? f / (f - n) : 1; b = f > 0 ? -n * f / (f - n) : -n; }
}
inline Mat view_to_clip(const Lens& l) {
    Mat r;
    r.m[0][0] = l.sx; r.m[1][1] = l.sy;
    depth_terms(l, r.m[2][2], r.m[3][2]);
    r.m[2][3] = 1;
    return r;
}
inline Mat clip_to_view(const Lens& l) {
    double a, b;
    depth_terms(l, a, b);
    Mat r;
    r.m[0][0] = 1 / l.sx; r.m[1][1] = 1 / l.sy;
    r.m[2][3] = 1 / b;                       // w' = z / b - w * a / b
    r.m[3][2] = 1; r.m[3][3] = -a / b;
    return r;
}
// From this camera's view space to that one's, through the difference of the positions: whole-map coordinates keep their precision.
inline Mat view_to_view(const SplitView& from, const SplitView& to) {
    const float* f[3] = {from.right, from.up, from.fwd};
    const float* t[3] = {to.right, to.up, to.fwd};
    Mat r;
    for (int i = 0; i < 3; ++i) for (int j = 0; j < 3; ++j) for (int k = 0; k < 3; ++k) r.m[i][j] += double(f[i][k]) * t[j][k];
    for (int j = 0; j < 3; ++j) for (int k = 0; k < 3; ++k) r.m[3][j] += (double(from.pos[k]) - to.pos[k]) * t[j][k];
    r.m[3][3] = 1;
    return r;
}
inline Mat clip_to_clip(const SplitView& from, const Lens& lf, const SplitView& to, const Lens& lt) {
    return mul(mul(clip_to_view(lf), view_to_view(from, to)), view_to_clip(lt));
}

// ---------------------------------------------------------------- which DLSS call draws which view

// Pictures of 16 x 16 brightness values. The upscaler's input has no tone mapping yet, so only the pattern is compared: 1 the same, 0 unrelated.
inline float likeness(const float* a, const float* b, int n) {
    double ma = 0, mb = 0, ab = 0, aa = 0, bb = 0;
    for (int i = 0; i < n; ++i) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    for (int i = 0; i < n; ++i) { const double x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
    if (!(aa > 1e-9) || !(bb > 1e-9)) return 0;
    return float(ab / std::sqrt(aa * bb));
}

// Gives every view its own call, with the largest sum of scores. fits: the sizes agree. Returns how many whole assignments the
// sizes allow (0: none, 1: no doubt). margin: how far the best is ahead of the next. Equal scores keep the order of the calls.
inline int assign_views(int views, int calls, const bool fits[8][8], const float score[8][8], int out[8], float& margin) {
    int now[8] = {}, found = 0;
    bool used[8] = {};
    float best = -1e9f, second = -1e9f;
    margin = 0;
    const auto go = [&](const auto& self, int v, float sum) -> void {
        if (v == views) {
            ++found;
            if (sum > best + 1e-6f) { second = best; best = sum; std::copy(now, now + views, out); }
            else second = std::max(second, sum);
            return;
        }
        for (int c = 0; c < calls; ++c) {
            if (used[c] || !fits[v][c]) continue;
            used[c] = true; now[v] = c;
            self(self, v + 1, sum + score[v][c]);
            used[c] = false;
        }
    };
    if (views > 0 && views <= calls && calls <= 8) go(go, 0, 0);
    if (found > 1) margin = best - second;
    return found;
}

}  // namespace pfs
