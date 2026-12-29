#pragma once
// Small vector maths shared by the add-on, the self-test and the unit tests. No Windows headers.
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace brt {

struct float3 { float x = 0, y = 0, z = 0; };
inline float3 operator+(float3 a, float3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline float3 operator-(float3 a, float3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline float3 operator*(float3 a, float s) { return {a.x * s, a.y * s, a.z * s}; }
inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline float3 cross(float3 a, float3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline float length(float3 a) { return std::sqrt(dot(a, a)); }
inline float3 normalize(float3 a) { const float l = length(a); return l > 0 ? a * (1 / l) : a; }

// BeamNG's camera: metres, z up, vertical field of view.
struct Camera {
    float3 pos, right{1, 0, 0}, up{0, 0, 1}, fwd{0, 1, 0};
    float tan_x = 1, tan_y = 0.5625f;  // tangent of half the field of view
};

// Pixel position (0..1, y down) and view distance of a world position. False behind the camera.
inline bool project(const Camera& c, float3 world, float& u, float& v, float& w) {
    const float3 d = world - c.pos;
    w = dot(d, c.fwd);
    if (w <= 1e-4f) return false;
    u = 0.5f + 0.5f * dot(d, c.right) / (w * c.tan_x);
    v = 0.5f - 0.5f * dot(d, c.up) / (w * c.tan_y);
    return true;
}
inline float3 unproject(const Camera& c, float u, float v, float w) {
    return c.pos + (c.fwd + c.right * ((2 * u - 1) * c.tan_x) + c.up * ((1 - 2 * v) * c.tan_y)) * w;
}

}  // namespace brt
