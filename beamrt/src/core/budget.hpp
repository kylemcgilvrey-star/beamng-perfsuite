#pragma once
// Keeps the card out of system memory: gives up GI resolution first, then how often the world's discs are rebuilt. Never the car's reflections.
#include "preset.hpp"
#include <algorithm>
#include <string>

namespace brt {

struct Governor {
    double budget_mb = 10240;
    int step = 0;           // 0 full, 1 to 2: GI scale one or two steps down, 3: fewer rebuilds of the world's discs as well
    double over = 0, under = 0;

    // Returns true when `step` changed.
    bool tick(double used_mb, double dt) {
        if (used_mb <= 0) return false;
        over = used_mb > budget_mb ? over + dt : 0;
        under = used_mb < budget_mb * 0.85 ? under + dt : 0;
        if (over > 3 && step < 3) { ++step; over = 0; return true; }
        // Coming back up is slow, so a map on the edge doesn't flicker between two qualities.
        if (under > 60 && step > 0) { --step; under = 0; return true; }
        return false;
    }
};

// Keeps the rays within their time. Works in small steps and slowly, so the picture doesn't change back and forth.
struct SpeedGovernor {
    static constexpr int kSteps = 6;
    int step = 0;           // 1: half the extra rays in dark places, 2: none of them, 3: GI at half resolution, 4: reflections too, 5 and 6: what is left is the same work for every picture, so the shapes get coarser and the surroundings are renewed less often
    double average = 0, over = 0, under = 0, wait = 20, pace = 0;
    bool slow = false;

    // frame_ms: from one drawn picture to the next. Under 60 a second the rays get by with less.
    bool tick(double ray_ms, double budget_ms, double dt, double frame_ms = 0) {
        if (budget_ms <= 0) { const bool had = step > 0; *this = {}; return had; }
        if (ray_ms <= 0) return false;
        if (frame_ms > 0) pace = pace <= 0 ? frame_ms : pace + (frame_ms - pace) * std::min(dt, 1.0);
        slow = pace > (slow ? 16 : 17.5);
        if (slow) budget_ms = std::min(budget_ms, std::max(budget_ms * 0.6, 3.0));
        average = average <= 0 ? ray_ms : average + (ray_ms - average) * std::min(dt * 2, 1.0);
        over = average > budget_ms * 1.1 ? over + dt : 0;
        under = average < budget_ms * 0.6 ? under + dt : 0;
        if (over > (average > budget_ms * 1.6 ? 0.5 : 1.5) && step < kSteps) {
            if (since < wait) wait = std::min(wait * 2, 160.0);   // it had just come back up: try that less often
            ++step; since = 1e9;
            average = under = 0; over = -0.5;   // judge the new step by its own times
            return true;
        }
        since += dt;
        if (under > wait && step > 0) { --step; average = under = since = 0; over = -0.5; return true; }
        return false;
    }
    double since = 1e9;     // since the last step up
    void ease(Preset& p) const {
        if (step >= 1) p.gi_dark_rays = std::max(p.gi_rays, p.gi_dark_rays / 2);
        if (step >= 2) { p.gi_rays = 1; p.gi_dark_rays = 1; }
        if (step >= 3) p.gi_scale = std::min(p.gi_scale * 2, 8);
        if (step >= 4) p.reflection_scale = std::max(p.reflection_scale, 2);   // late: they are what one looks at
        if (step >= 5) { p.mesh_step = std::max(p.mesh_step, 5); p.cache_refresh = std::max(p.cache_refresh, 6); }
        if (step >= 6) { p.mesh_step = 6; p.gi_scale = 8; p.cache_refresh = 8; p.both_lobes = false; }
    }
};

}  // namespace brt
