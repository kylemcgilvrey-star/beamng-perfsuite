#pragma once
// How far Frame Warp may move a picture. `reach` is the latency slider, 0 to 1. Pure functions, tested on their own.
#include <algorithm>
#include <cmath>

namespace pfs {

// Share of the screen's width a warp of a generated picture may uncover at one edge.
inline float generated_edge(float reach) { return 0.004f + 0.036f * std::clamp(reach, 0.0f, 1.0f); }

// A picture aims this far between its own camera (0) and now (1). All pictures of a frame generation group move by the
// same share, so their spacing on screen stays even.
inline long long aim_at(long long picture, long long now, float reach) {
    return now <= picture ? picture : picture + (long long)(double(now - picture) * double(std::clamp(reach, 0.0f, 1.0f)));
}

// The part of the wanted turn that was left after the edge limits.
inline float kept_share(float want_yaw, float want_pitch, float yaw, float pitch) {
    const float want = std::hypot(want_yaw, want_pitch);
    return want < 1e-6f ? 1.0f : std::min(1.0f, std::hypot(yaw, pitch) / want);
}

// Share of the screen's width that a turn by `yaw` uncovers at the edge.
inline float uncovered(float yaw, float tan_half_width) {
    return std::fabs(yaw) * (1.0f + tan_half_width * tan_half_width) / (2.0f * tan_half_width);
}

}  // namespace pfs
