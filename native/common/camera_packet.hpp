#pragma once
// The camera packet the Lua mod sends once per frame: "PFS1 <n> <position> <right> <up> <forward> <fov> <near> <kind> <pivot> <hold>".
// hold: 1 while frame generation is being switched. kind: 0 free camera, 1 on or in the car, 2 outside it, turning around it at the distance `pivot`.
// BeamNG: metres, z up, the field of view is vertical and in radians. No Windows headers, so it can be tested anywhere.
#include <cmath>
#include <cstdio>
#include <cstring>

namespace pfs {

struct CameraPacket {
    unsigned n = 0;
    float pos[3] = {}, right[3] = {}, up[3] = {}, fwd[3] = {};
    float fov = 0, near_plane = 0;
    int kind = 0;
    float pivot = 0;
    int hold = 0;
};

inline bool parse_camera(const char* text, CameraPacket& o) {
    if (std::strncmp(text, "PFS1 ", 5) != 0) return false;
    if (std::sscanf(text + 5, "%u %f %f %f %f %f %f %f %f %f %f %f %f %f %f %d %f %d", &o.n, &o.pos[0], &o.pos[1], &o.pos[2], &o.right[0], &o.right[1],
                    &o.right[2], &o.up[0], &o.up[1], &o.up[2], &o.fwd[0], &o.fwd[1], &o.fwd[2], &o.fov, &o.near_plane,
                    &o.kind, &o.pivot, &o.hold) != 18) return false;
    const auto unit = [](const float* v) {
        const float l = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        return std::isfinite(l) && std::fabs(l - 1.0f) < 0.02f;
    };
    const auto dot = [](const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
    if (!unit(o.right) || !unit(o.up) || !unit(o.fwd)) return false;
    if (std::fabs(dot(o.right, o.fwd)) > 0.02f || std::fabs(dot(o.up, o.fwd)) > 0.02f) return false;
    if (o.kind < 0 || o.kind > 2 || !std::isfinite(o.pivot) || (o.kind == 2 && !(o.pivot >= 0.5f && o.pivot < 10000.0f))) return false;
    for (float p : o.pos) if (!std::isfinite(p)) return false;
    return std::isfinite(o.fov) && o.fov > 0.02f && o.fov < 3.0f && std::isfinite(o.near_plane) && o.near_plane > 0;
}

}  // namespace pfs
