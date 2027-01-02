#pragma once
// What the overlay and the preset files can change. One list of fields serves loading, saving and the checks.
#include "../../../native/common/json_lite.hpp"
#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <string>

namespace brt {

struct Preset {
    static constexpr int kVersion = 8;   // 2: GI rays per pixel. 3: world cache rebuilt every second frame in Quality. 4: remembered light, ray time limit. 5: looks the same farther away. 6: lighter. 7: light gathered over time and from neighbours. 8: a choice of clean-up. Older saved settings take the sampling from their preset file
    int version = kVersion;
    std::string name = "Quality";
    bool enabled = true;
    int denoiser = 0;              // 0 what suits the card, 1 Ray Reconstruction, 2 the built-in clean-up
    // Reflections. Scale: 1 traces every pixel, 2 every second in both directions, 4 every fourth.
    bool reflections = true;
    int reflection_scale = 1;
    float reflection_range = 1000, reflection_strength = 1, max_roughness = 0.4f;
    bool both_lobes = false;       // trace the base paint under a clear coat too, instead of lighting it with the light gathered around
    // Global illumination
    bool gi = true;
    int gi_scale = 2, gi_bounces = 2;   // scale: one pixel of scale x scale gets rays in a frame, in turns
    int gi_rays = 1, gi_dark_rays = 2;   // per traced pixel: in the open, and where it is dark or closed in
    int gi_history = 16;           // samples a pixel gathers over time before the oldest fade out
    float gi_range = 300, second_bounce_range = 200, gi_strength = 1;
    // Shadows
    bool sun_shadows = true, local_shadows = true;
    int shadow_scope = 2;          // 0 sun only, 1 also local lights on the player's car, 2 everywhere
    float sun_shadow_range = 250, sun_shadow_reach = 2, sun_angle_deg = 0.53f;
    // Materials, used where the game's own buffers haven't been identified
    float paint_roughness = 0.08f, world_roughness = 0.65f, wetness = 0;
    // Acceleration structures
    int mesh_step = 3;             // pixels between the vertices of the screen mesh
    int cache_refresh = 3;         // frames between world cache rebuilds; each does its share of the table
    float cache_range = 600;
    float vram_budget_mb = 10240;
    float ray_budget_ms = 5;       // GPU time for the rays; over it GI gets fewer rays for a while. 0: no limit

    template <class F> static void fields(F&& f) {
        f("enabled", &Preset::enabled, 0, 1); f("denoiser", &Preset::denoiser, 0, 2);
        f("reflections", &Preset::reflections, 0, 1); f("reflectionScale", &Preset::reflection_scale, 1, 4);
        f("reflectionRange", &Preset::reflection_range, 10, 2000); f("reflectionStrength", &Preset::reflection_strength, 0, 2);
        f("maxRoughness", &Preset::max_roughness, 0.05f, 1); f("bothLobes", &Preset::both_lobes, 0, 1);
        f("gi", &Preset::gi, 0, 1); f("giScale", &Preset::gi_scale, 1, 8); f("giBounces", &Preset::gi_bounces, 1, 4);
        f("giRays", &Preset::gi_rays, 1, 8); f("giDarkRays", &Preset::gi_dark_rays, 1, 16); f("giHistory", &Preset::gi_history, 1, 60);
        f("giRange", &Preset::gi_range, 5, 1000); f("secondBounceRange", &Preset::second_bounce_range, 1, 1000); f("giStrength", &Preset::gi_strength, 0, 2);
        f("sunShadows", &Preset::sun_shadows, 0, 1); f("localShadows", &Preset::local_shadows, 0, 1); f("shadowScope", &Preset::shadow_scope, 0, 2);
        f("sunShadowRange", &Preset::sun_shadow_range, 5, 400); f("sunShadowReach", &Preset::sun_shadow_reach, 0.2f, 100); f("sunAngle", &Preset::sun_angle_deg, 0, 3);
        f("paintRoughness", &Preset::paint_roughness, 0.02f, 1); f("worldRoughness", &Preset::world_roughness, 0.05f, 1); f("wetness", &Preset::wetness, 0, 1);
        f("meshStep", &Preset::mesh_step, 2, 8); f("cacheRefresh", &Preset::cache_refresh, 1, 8); f("cacheRange", &Preset::cache_range, 50, 1000);
        f("rayBudgetMs", &Preset::ray_budget_ms, 0, 30);
        f("vramBudgetMB", &Preset::vram_budget_mb, 2048, 32768);
    }

    std::string json() const {
        std::string s = "{\n  \"version\": " + std::to_string(kVersion) + ",\n  \"name\": " + json_lite::quote(name);
        fields([&](const char* key, auto member, float, float) {
            using T = std::decay_t<decltype(this->*member)>;
            s += std::string(",\n  \"") + key + "\": ";
            if constexpr (std::is_same_v<T, bool>) s += this->*member ? "true" : "false";
            else s += json_lite::num(double(this->*member));
        });
        return s + "\n}\n";
    }

    bool load(const std::string& text) {
        json_lite::Value v;
        if (!json_lite::parse(text, v) || v.type != json_lite::Value::Type::object) return false;
        name = v["name"].as_string(name);
        version = int(v["version"].as_number(1));
        apply(v);
        if (version < 8 && !v["rayReconstruction"].as_bool(true)) denoiser = 2;   // it was switched off
        return true;
    }
    // Takes over the values that are there, within their limits. Everything else stays.
    void apply(const json_lite::Value& v) {
        fields([&](const char* key, auto member, float lo, float hi) {
            using T = std::decay_t<decltype(this->*member)>;
            T& at = this->*member;
            if constexpr (std::is_same_v<T, bool>) at = v[key].as_bool(at);
            else {
                const double n = v[key].as_number(double(at));
                if (std::isfinite(n)) at = T(std::clamp(n, double(lo), double(hi)));
            }
        });
    }

    // Settings saved by an older version: the user's choices stay, only what that version changed comes from the new preset.
    void update_from(const Preset& fresh) {
        if (version >= kVersion) return;
        if (version < 2) gi_scale = fresh.gi_scale, gi_rays = fresh.gi_rays, gi_dark_rays = fresh.gi_dark_rays, mesh_step = fresh.mesh_step;
        if (version < 3) cache_refresh = fresh.cache_refresh;
        if (version < 4) { gi_bounces = std::max(gi_bounces, fresh.gi_bounces); ray_budget_ms = fresh.ray_budget_ms; }
        // The distances grow where they were still one of the presets' old ones.
        const auto grow = [](float& at, float to, std::initializer_list<float> old) { for (float o : old) if (at == o) { at = std::max(at, to); return; } };
        grow(reflection_range, fresh.reflection_range, {300, 600}); grow(gi_range, fresh.gi_range, {200, 400});
        grow(sun_shadow_range, fresh.sun_shadow_range, {50, 80, 150}); grow(cache_range, fresh.cache_range, {250, 400, 600});
        if (version < 7) {   // a ray count that fitted single noisy pixels is far too many now
            gi_scale = fresh.gi_scale, gi_rays = fresh.gi_rays, gi_dark_rays = fresh.gi_dark_rays, gi_history = fresh.gi_history;
            for (float o : {0.75f, 0.6f, 0.5f}) if (max_roughness == o) { max_roughness = std::min(max_roughness, fresh.max_roughness); break; }
        }
        if (version < 7) {
            if (cache_refresh >= 2 && cache_refresh <= 3) cache_refresh = std::max(cache_refresh, fresh.cache_refresh);
            grow(second_bounce_range, fresh.second_bounce_range, {5});
            for (float o : {10.f, 7.f, 6.f, 4.5f, 4.f, 3.f}) if (ray_budget_ms == o) { ray_budget_ms = std::min(ray_budget_ms, fresh.ray_budget_ms > 0 ? fresh.ray_budget_ms : o); break; }
        }
        version = kVersion;
    }
};

}  // namespace brt
