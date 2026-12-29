#pragma once
// Works out how BeamNG stores depth and motion, and where its sun is, by measuring instead of assuming.
// The GPU hands over a coarse grid of samples each frame (raw depth, raw motion, normal, brightness). Motion that the
// camera alone should have caused is compared with what the game wrote. Everything here is plain CPU code with unit tests.
#include "math.hpp"
#include <array>
#include <cstdio>
#include <string>
#include <vector>

namespace brt {

struct Sample {
    float u, v;      // screen position, y down, jitter already removed
    float depth;     // raw hardware depth
    float mx, my;    // raw motion value times the scale DLSS was given: pixels
    float3 normal;   // world space, from depth
    float luma;      // linear brightness
};

// 1/distance = a * depth + b, whichever direction the depth runs.
struct DepthMap {
    float a = 10, b = 0;
    bool inverted() const { return a > 0; }
    float distance(float d) const { const float r = a * d + b; return r > 1e-7f ? 1 / r : 1e7f; }
    static DepthMap from(float near_z, float far_z, bool inverted) {
        const float n = 1 / near_z, f = far_z > near_z ? 1 / far_z : 0;
        return inverted ? DepthMap{n - f, f} : DepthMap{f - n, n};
    }
};

struct MotionConvention {
    float sx = 1, sy = 1;  // multiply the game's scaled vectors by this to get (previous - current) in pixels, y down
    int camera_lag = 0;    // the camera packet of this many frames ago belongs to the picture
};

struct MotionResult {
    bool ok = false;
    float error_px = 0;       // median, with the chosen convention
    float runner_up_px = 0;   // best other convention
    float camera_px = 0;      // how far the camera alone moved the picture
    MotionConvention convention;
};

inline float median(std::vector<float>& v) {
    if (v.empty()) return 1e9f;
    std::nth_element(v.begin(), v.begin() + v.size() / 2, v.end());
    return v[v.size() / 2];
}

// `cams[k]` is the camera k packets ago. Tries each sign and each packet; the right one matches static scenery.
template <size_t N>
MotionResult solve_motion(const std::vector<Sample>& s, const std::array<Camera, N>& cams, int have, DepthMap map, float width, float height) {
    MotionResult r;
    float best = 1e9f, second = 1e9f;
    for (int lag = 0; lag + 1 < have; ++lag) {
        std::vector<float> px, py, qx, qy, travel;
        for (const Sample& p : s) {
            const float w = map.distance(p.depth);
            if (w > 2000) continue;
            float u, v, pw;
            if (!project(cams[lag + 1], unproject(cams[lag], p.u, p.v, w), u, v, pw)) continue;
            px.push_back((u - p.u) * width);
            py.push_back((v - p.v) * height);
            qx.push_back(p.mx);
            qy.push_back(p.my);
            travel.push_back(std::hypot(px.back(), py.back()));
        }
        if (px.size() < 24) continue;
        const float moved = median(travel);
        if (moved < 1.5f) continue;  // a still camera proves nothing
        for (int c = 0; c < 4; ++c) {
            const float sx = c & 1 ? -1.f : 1.f, sy = c & 2 ? -1.f : 1.f;
            std::vector<float> e;
            for (size_t i = 0; i < px.size(); ++i) e.push_back(std::hypot(px[i] - sx * qx[i], py[i] - sy * qy[i]));
            const float m = median(e);
            if (m < best) {
                second = best;
                best = m;
                r.convention = {sx, sy, lag};
                r.camera_px = moved;
            } else if (m < second) second = m;
        }
    }
    r.error_px = best;
    r.runner_up_px = second;
    r.ok = best < 1.0f && best < 0.35f * r.camera_px && second > 1.5f * best;
    return r;
}

// Fits 1/distance = a * depth + b from parallax: only a camera that moves sideways gives distance away.
inline bool fit_depth(const std::vector<Sample>& s, const Camera& cur, const Camera& prev, MotionConvention m, float width, float height, DepthMap& out, float* spread = nullptr) {
    std::vector<std::pair<float, float>> pts;
    for (const Sample& p : s) {
        // previous view position of the pixel at distance w: w * d + t. Solve for 1/w from the observed previous pixel.
        const float3 ray = unproject(cur, p.u, p.v, 1) - cur.pos, t = cur.pos - prev.pos;
        const float u = p.u + m.sx * p.mx / width, v = p.v + m.sy * p.my / height;
        const float nx = (2 * u - 1) * prev.tan_x, ny = (1 - 2 * v) * prev.tan_y;
        // (dot(ray + t*r, right) - nx * dot(ray + t*r, fwd)) = 0 with r = 1/w, and the same for up
        const float ax = dot(t, prev.right) - nx * dot(t, prev.fwd), bx = nx * dot(ray, prev.fwd) - dot(ray, prev.right);
        const float ay = dot(t, prev.up) - ny * dot(t, prev.fwd), by = ny * dot(ray, prev.fwd) - dot(ray, prev.up);
        const float d = ax * ax + ay * ay;
        if (d < 1e-6f) continue;
        const float r = (ax * bx + ay * by) / d;
        // An error of a tenth of a pixel has to stay small next to the parallax itself.
        if (r * std::sqrt(d) < 4 * prev.tan_x / width || r > 5) continue;
        pts.push_back({p.depth, r});
    }
    if (pts.size() < 24) return false;
    // Theil-Sen: the median slope ignores moving cars.
    std::vector<float> slopes, offsets;
    for (size_t i = 0; i < pts.size(); ++i)
        for (size_t j = i + 1; j < pts.size(); ++j)
            if (std::fabs(pts[i].first - pts[j].first) > 1e-4f) slopes.push_back((pts[i].second - pts[j].second) / (pts[i].first - pts[j].first));
    if (slopes.size() < 50) return false;
    out.a = median(slopes);
    for (const auto& p : pts) offsets.push_back(p.second - out.a * p.first);
    out.b = median(offsets);
    std::vector<float> res;
    for (const auto& p : pts) res.push_back(std::fabs(p.second - out.a * p.first - out.b) / std::max(p.second, 1e-3f));
    const float e = median(res);
    if (spread) *spread = e;
    return e < 0.08f;
}

// BeamNG gives the sun as two angles. Which way they turn isn't documented, so the lit side of the scenery decides.
struct SunSolver {
    static constexpr int kCandidates = 8;
    double n = 0, sl = 0, sll = 0;
    std::array<double, kCandidates> sc{}, scc{}, slc{};

    static float3 direction(float azimuth, float elevation, int k) {
        const float a = (k & 4 ? -azimuth : azimuth) + float(k & 3) * 1.57079633f;
        return {std::sin(a) * std::cos(elevation), std::cos(a) * std::cos(elevation), std::sin(elevation)};
    }
    void add(const std::vector<Sample>& s, float azimuth, float elevation) {
        if (elevation < 0.15f || elevation > 1.35f) return;  // night, or too high to tell the sides apart
        for (const Sample& p : s) {
            if (length(p.normal) < 0.5f || p.luma <= 0) continue;
            const double l = std::log(double(p.luma) + 1e-3);
            n += 1; sl += l; sll += l * l;
            for (int k = 0; k < kCandidates; ++k) {
                const double c = std::max(0.f, dot(p.normal, direction(azimuth, elevation, k)));
                sc[size_t(k)] += c; scc[size_t(k)] += c * c; slc[size_t(k)] += c * l;
            }
        }
    }
    double correlation(int k) const {
        const size_t i = size_t(k);
        const double cov = n * slc[i] - sc[i] * sl, va = n * scc[i] - sc[i] * sc[i], vb = n * sll - sl * sl;
        return va > 0 && vb > 0 ? cov / std::sqrt(va * vb) : 0;
    }
    // -1 until one direction clearly wins. Conventions that put the sun in the same place right now don't compete.
    int best(float azimuth, float elevation) const {
        if (n < 5000) return -1;
        int b = 0;
        for (int k = 1; k < kCandidates; ++k) if (correlation(k) > correlation(b)) b = k;
        double second = -2;
        for (int k = 0; k < kCandidates; ++k)
            if (dot(direction(azimuth, elevation, k), direction(azimuth, elevation, b)) < 0.9976f) second = std::max(second, correlation(k));  // 4 degrees
        return correlation(b) > 0.25 && correlation(b) - second > std::max(0.02, 4 / std::sqrt(n)) ? b : -1;
    }
};

// Which way of storing normals makes a candidate buffer agree with the normals worked out from depth.
enum class NormalCode { none = 0, world_unorm = 1, world_snorm = 2, view_unorm = 3, view_snorm = 4, world_oct = 5, view_oct = 6, view_yup_unorm = 7, count = 8 };

struct NormalScore {
    std::array<float, size_t(NormalCode::count)> sum{};
    float n = 0;
    NormalCode best(float* agreement = nullptr) const {
        NormalCode b = NormalCode::none;
        float first = -1, second = -1;
        for (size_t i = 1; i < sum.size(); ++i) {
            const float a = n > 0 ? sum[i] / n : 0;
            if (a > first) { second = first; first = a; b = NormalCode(i); } else if (a > second) second = a;
        }
        if (agreement) *agreement = first;
        return n >= 2000 && first > 0.9f && first - second > 0.03f ? b : NormalCode::none;
    }
};

}  // namespace brt
