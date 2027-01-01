#pragma once
// Which preset a card starts with. The rays and Ray Reconstruction cost about the same work on every RTX card, but a small
// or older one takes several times as long for it. Only used until the user picks something.
#include <cctype>
#include <cstdlib>
#include <string>

namespace brt {

// 0 Performance, 1 Balanced, 2 Quality
inline int card_tier(const std::string& name, double vram_mb) {
    const auto has = [&](const char* s) { return name.find(s) != std::string::npos; };
    int tier = 2;
    const size_t at = name.find("GeForce RTX ");
    const int model = at == std::string::npos ? 0 : std::atoi(name.c_str() + at + 12);
    if (model >= 2000) {
        const int series = model / 1000, size = model % 100;
        const bool better = has(" Ti") || has(" SUPER");
        if (series >= 4) tier = size >= 70 ? 2 : size >= 60 ? 1 : 0;
        else if (series == 3) tier = size >= 80 ? 2 : size >= 70 || (size == 60 && better) ? 1 : 0;
        else tier = size >= 80 ? 1 : 0;
        if (has("Laptop") || has("Max-Q")) --tier;   // the same name, but a smaller chip with less power
    } else if (has("RTX")) tier = 1;                  // workstation cards and the TITAN: all sizes are possible
    if (vram_mb > 0 && vram_mb < 7000) tier = 0;
    else if (vram_mb > 0 && vram_mb < 9000 && tier > 1) tier = 1;
    return tier < 0 ? 0 : tier;
}
// RTX 20 and 30. NVIDIA's own figures for Ray Reconstruction at 1920x1080: 4.8 ms on an RTX 2080 Ti, 3.4 on a 3070, 1.5 on a 5070.
inline bool slow_reconstruction(const std::string& name) {
    const size_t at = name.find("GeForce RTX ");
    const int model = at == std::string::npos ? 0 : std::atoi(name.c_str() + at + 12);
    return (model >= 2000 && model < 4000) || name.find("TITAN RTX") != std::string::npos;
}
inline int preset_tier(const std::string& preset) { return preset == "Performance" ? 0 : preset == "Balanced" ? 1 : preset == "Quality" ? 2 : 3; }
inline const char* first_preset(const std::string& name, double vram_mb) {
    static const char* const names[] = {"Performance", "Balanced", "Quality"};
    return names[card_tier(name, vram_mb)];
}

// The limit in the presets fits a 12 GB card. A larger card may use more of what it has, unless the user set a limit.
inline double vram_limit(double wanted_mb, double card_mb) {
    constexpr double kDefault = 10240;
    return wanted_mb == kDefault && card_mb > 13000 ? card_mb * 0.85 : wanted_mb;
}

}  // namespace brt
