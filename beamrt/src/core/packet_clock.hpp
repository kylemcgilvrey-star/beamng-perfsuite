#pragma once
// Which camera packet belongs to the picture being drawn. Packets and pictures advance together, but packets arrive on their own
// thread: early, late, or not at all. The wrong camera for a single frame is a visible flicker, so the count goes on through all that.
#include "scene_packet.hpp"

namespace brt {

struct PacketClock {
    unsigned used = 0;
    int off = 0, lasted = 0;   // frames the count has been on the same side of what the newest packet says

    unsigned next(unsigned newest, int lag, bool restart) {
        const unsigned want = newest >= unsigned(lag) ? newest - unsigned(lag) : newest;
        if (restart) { used = want; off = lasted = 0; return used; }
        ++used;
        const int d = int(used - want);
        lasted = d == 0 ? 0 : (d > 0) == (off > 0) && off != 0 ? lasted + 1 : 1;
        off = d;
        if (d > 4 || d < -4 || lasted > (d == 1 || d == -1 ? 30 : 8)) { used = want; off = lasted = 0; }
        return used;
    }
};

// Goes on from packet `a` over packet `b` for another `k` frames.
inline ScenePacket carry_on(const ScenePacket& a, const ScenePacket& b, float k) {
    ScenePacket p = b;
    const auto ahead = [k](float3 x, float3 y) { return y + (y - x) * k; };
    if (length(b.cam.pos - a.cam.pos) > 5) return p;   // another camera
    p.cam.pos = ahead(a.cam.pos, b.cam.pos);
    p.cam.fwd = normalize(ahead(a.cam.fwd, b.cam.fwd));
    p.cam.right = normalize(cross(p.cam.fwd, ahead(a.cam.up, b.cam.up)));
    p.cam.up = cross(p.cam.right, p.cam.fwd);
    for (int i = 0; i < b.vehicles; ++i) for (int j = 0; j < a.vehicles; ++j)
        if (a.vehicle[j].id == b.vehicle[i].id && length(b.vehicle[i].centre - a.vehicle[j].centre) < 5) p.vehicle[i].centre = ahead(a.vehicle[j].centre, b.vehicle[i].centre);
    return p;
}

}  // namespace brt
