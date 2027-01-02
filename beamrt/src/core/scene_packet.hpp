#pragma once
// What the Lua mod sends once per rendered frame over localhost UDP, as text:
//   BRT1 <n> <pos3> <right3> <up3> <fwd3> <fov> <near> <far> <sun azimuth> <sun elevation> <sun known> <flags>
//        <vehicles> { <id> <centre3> <x axis3> <y axis3> <half extents3> } <lights> { <pos3> <dir3> <cos cone> <range> <rgb3> <kind> }
//        and since 0.2.2, optional: <wheels> { <place of its vehicle in the list> <centre3> <axle3> <radius> <half width> }, in the vehicle's axes from its centre
// Metres, z up, radians. flags: 1 paused/hold, 2 camera inside a car, 4 a multiplayer server that doesn't hand out the mod (BeamRT switches off), 8 split screen (one packet can't describe it: off), 16 under a roof on all sides, as in a tunnel.
#include "math.hpp"
#include <cstdlib>
#include <cstring>

namespace brt {

struct Vehicle { int id = 0; float3 centre, x{1, 0, 0}, y{0, 1, 0}, half; };
struct Wheel { int vehicle = 0; float3 pos, axis{1, 0, 0}; float radius = 0, half_width = 0; };
struct Light { float3 pos, dir; float cos_cone = -1, range = 0; float3 color; int kind = 0; };  // kind: 0 map, 1 headlight, 2 tail or brake light

struct ScenePacket {
    static constexpr int kVehicles = 8, kLights = 16, kWheels = 32;
    unsigned n = 0;
    Camera cam;
    float fov = 1, near_z = 0.1f, far_z = 0;
    float sun_azimuth = 0, sun_elevation = 0;
    bool sun_known = false;
    int flags = 0;
    int vehicles = 0, lights = 0, wheels = 0;
    Vehicle vehicle[kVehicles];
    Light light[kLights];
    Wheel wheel[kWheels];
    bool hold() const { return flags & 1; }
    bool multiplayer() const { return flags & 4; }
    bool split() const { return flags & 8; }
    bool roofed() const { return flags & 16; }
};

inline bool parse_scene(const char* text, ScenePacket& o) {
    if (std::strncmp(text, "BRT1 ", 5) != 0) return false;
    const char* p = text + 5;
    bool ok = true;
    const auto num = [&]() -> float {
        char* end = nullptr;
        const float v = std::strtof(p, &end);
        if (end == p || !std::isfinite(v)) { ok = false; return 0; }
        p = end;
        return v;
    };
    const auto vec = [&] { float3 v; v.x = num(); v.y = num(); v.z = num(); return v; };
    const auto unit = [&](float3 v) { if (std::fabs(length(v) - 1) > 0.02f) ok = false; return v; };
    ScenePacket s;
    {
        char* end = nullptr;
        s.n = unsigned(std::strtoul(p, &end, 10));
        if (end == p) return false;
        p = end;
    }
    s.cam.pos = vec();
    s.cam.right = unit(vec()); s.cam.up = unit(vec()); s.cam.fwd = unit(vec());
    s.fov = num(); s.near_z = num(); s.far_z = num();
    s.sun_azimuth = num(); s.sun_elevation = num(); s.sun_known = num() != 0; s.flags = int(num());
    if (!ok || std::fabs(dot(s.cam.right, s.cam.fwd)) > 0.02f || std::fabs(dot(s.cam.up, s.cam.fwd)) > 0.02f) return false;
    if (!(s.fov > 0.02f && s.fov < 3) || !(s.near_z > 0)) return false;
    s.vehicles = int(num());
    if (!ok || s.vehicles < 0 || s.vehicles > ScenePacket::kVehicles) return false;
    for (int i = 0; i < s.vehicles; ++i) {
        Vehicle& v = s.vehicle[i];
        v.id = int(num()); v.centre = vec(); v.x = unit(vec()); v.y = unit(vec()); v.half = vec();
    }
    s.lights = int(num());
    if (!ok || s.lights < 0 || s.lights > ScenePacket::kLights) return false;
    for (int i = 0; i < s.lights; ++i) {
        Light& l = s.light[i];
        l.pos = vec(); l.dir = vec(); l.cos_cone = num(); l.range = num(); l.color = vec(); l.kind = int(num());
    }
    if (!ok) return false;
    while (*p == ' ') ++p;
    if (*p >= '0' && *p <= '9') {
        s.wheels = int(num());
        if (!ok || s.wheels < 0 || s.wheels > ScenePacket::kWheels) return false;
        for (int i = 0; i < s.wheels; ++i) {
            Wheel& w = s.wheel[i];
            w.vehicle = int(num()); w.pos = vec(); w.axis = unit(vec()); w.radius = num(); w.half_width = num();
            if (!ok || w.vehicle < 0 || w.vehicle >= s.vehicles || !(w.radius > 0.02f) || !(w.half_width > 0.01f)) return false;
        }
    }
    o = s;
    return true;
}

}  // namespace brt
