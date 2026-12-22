#pragma once
// Keeps the card out of system memory: gives up GI resolution first, then world cache range. Never the car's reflections.
#include <string>

namespace brt {

struct Governor {
    double budget_mb = 10240;
    int step = 0;           // 0 full, 1 to 2: GI scale one or two steps down, 3: the cache range is halved as well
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

}  // namespace brt
