#include "settings.h"
#include "common.h"
#include "rs.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <type_traits>
#include <string>

namespace r2w {

Settings g_settings;

namespace {
constexpr const char* kSection = "Reflex2Warp";

template <class F>
void each(Settings& s, F&& f) {
    f("Enabled", s.enabled);
    f("ToggleKey", s.toggle_key);
    f("CalibrateKey", s.calibrate_key);
    f("TraceKey", s.trace_key);
    f("PresentMode", s.present_mode);
    f("PresentFpsCap", s.present_fps_cap);
    f("LatencyReduction", s.latency_reduction);
    f("OutOfBandQueue", s.out_of_band_queue);
    f("PresentLowLatencyQueue", s.present_low_latency_queue);
    f("PresentQueuedFrames", s.present_queued_frames);
    f("FollowGameCamera", s.follow_game_camera);
    f("MouseTurns", s.mouse_turns);
    f("BeamNGDefaults", s.bng_defaults);
    f("UE4Camera", s.ue4_camera);
    f("WarpMovement", s.warp_movement);
    f("WarpMovementThirdPerson", s.warp_movement_third_person);
    f("ProtectCharacter", s.protect_character);
    f("SensitivityAuto", s.sens_auto);
    f("SensitivityYaw", s.sens_yaw);
    f("SensitivityPitch", s.sens_pitch);
    f("InvertY", s.invert_y);
    f("AutoFov", s.auto_fov);
    f("Fov", s.fov);
    f("FovHorizontal", s.fov_horizontal);
    f("MaxAngle", s.max_angle);
    f("UseGameDepth", s.use_depth);
    f("PivotMode", s.pivot_mode);
    f("PivotDistance", s.pivot_distance);
    f("UseReflexMarkers", s.use_markers);
    f("PresentsAgo", s.presents_ago);
    f("SkipWhenCursorVisible", s.skip_when_cursor);
    f("SkipWhenNoDlss", s.skip_when_no_dlss);
    f("HudEnable", s.hud_enable);
    f("HudStreamline", s.hud_streamline);
    f("HudPatterns", s.hud_patterns);
    f("HudThreshold", s.hud_threshold);
    f("HudDilate", s.hud_dilate);
    f("HudMaxCoverage", s.hud_max_coverage);
    f("WeaponMask", s.weapon_mask);
    f("WeaponDepth", s.weapon_depth);
    f("FrameGenerationSupport", s.fg_support);
    f("CleanWarp", s.clean_warp);
    f("EdgeBlur", s.edge_blur);
    f("NearExclusion", s.near_exclude);
}

// Reflex2Warp.ini next to the add-on's file (the game's folder; see module_folder).
const std::wstring& ini_path() {
    static const std::wstring path = module_folder(self_module()) + L"BNGFrameWarp.ini";
    return path;
}

bool exists(const std::wstring& path) { return GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES; }

void parse(const char* text, bool& v) { v = std::atoi(text) != 0; }
void parse(const char* text, int& v) { v = std::atoi(text); }
void parse(const char* text, float& v) { v = float(std::atof(text)); }
void format(char* out, size_t n, bool v) { std::snprintf(out, n, "%d", v ? 1 : 0); }
void format(char* out, size_t n, int v) { std::snprintf(out, n, "%d", v); }
void format(char* out, size_t n, float v) { std::snprintf(out, n, "%.6g", double(v)); }

}  // namespace

namespace {
// What the F3 menu may change here. Left out: what the menu sends on its own, and what suite_link sets for each camera.
struct Range { const char* key; double lo, hi; };
constexpr Range kAdvanced[] = {
    {"PresentMode", 0, 1}, {"PresentFpsCap", 0, 500}, {"OutOfBandQueue", 0, 1}, {"PresentLowLatencyQueue", 0, 1}, {"PresentQueuedFrames", 1, 3},
    {"FollowGameCamera", 0, 1}, {"SensitivityAuto", 0, 1}, {"SensitivityYaw", 0.0001, 1}, {"SensitivityPitch", 0.0001, 1}, {"InvertY", 0, 1},
    {"AutoFov", 0, 1}, {"Fov", 30, 150}, {"FovHorizontal", 0, 1}, {"MaxAngle", 1, 45}, {"UseGameDepth", 0, 1}, {"UseReflexMarkers", 0, 1}, {"PresentsAgo", 0, 4},
    {"SkipWhenCursorVisible", 0, 1}, {"SkipWhenNoDlss", 0, 1}, {"HudEnable", 0, 1}, {"HudStreamline", 0, 1}, {"HudPatterns", 0, 1},
    {"HudThreshold", 0.005, 0.2}, {"HudDilate", 0, 4}, {"HudMaxCoverage", 0.05, 1},
};
const Range* advanced(const char* key) {
    for (const auto& r : kAdvanced) if (!std::strcmp(r.key, key)) return &r;
    return nullptr;
}
}  // namespace

bool set_advanced(const char* key, double value) {
    if (!std::isfinite(value)) return false;
    if (!std::strcmp(key, "DebugView")) {   // not saved
        g_settings.debug_view = int(std::clamp(value, 0.0, 2.0));
        return false;
    }
    const Range* r = advanced(key);
    if (!r) return false;
    bool changed = false;
    each(g_settings, [&](const char* k, auto& at) {
        if (std::strcmp(k, key)) return;
        using T = std::decay_t<decltype(at)>;
        const T v = static_cast<T>(std::clamp(value, r->lo, r->hi));
        changed = v != at;
        at = v;
    });
    return changed;
}

std::string advanced_json() {
    std::string s = "{\"DebugView\":" + std::to_string(g_settings.debug_view);
    each(g_settings, [&](const char* key, auto& value) {
        if (!advanced(key)) return;
        char v[64];
        format(v, sizeof(v), value);
        s += std::string(",\"") + key + "\":" + v;
    });
    return s + "}";
}

void load_settings() {
    std::wstring path = ini_path();
    // Earlier versions saved it in the folder the Windows loader lists for the add-on, which a mod loader may have
    // pointed elsewhere (REFramework's "_storage_"): read that one and save it next to the add-on.
    const std::wstring listed = listed_module_folder(self_module());
    bool moved = !exists(path) && !listed.empty() && exists(listed + L"Reflex2Warp.ini");
    if (moved) path = listed + L"Reflex2Warp.ini";
    // BeamNG Frame Warp: take over the settings (and mouse calibration) of a Reflex2Warp set up before.
    const std::wstring old_r2w = module_folder(self_module()) + L"Reflex2Warp.ini";
    
    if (!moved && !exists(path) && exists(old_r2w)) { path = old_r2w; moved = true; }
    if (exists(path)) {
        g_settings.bng_defaults = 0;  // stays 0 when the file predates the BeamNG defaults
        each(g_settings, [&](const char* key, auto& value) {
            wchar_t wkey[64], wtext[64];
            MultiByteToWideChar(CP_UTF8, 0, key, -1, wkey, 64);
            if (!GetPrivateProfileStringW(L"Reflex2Warp", wkey, L"", wtext, 64, path.c_str())) return;
            char text[64];
            WideCharToMultiByte(CP_UTF8, 0, wtext, -1, text, sizeof(text), nullptr, nullptr);
            parse(text, value);
        });
        // Once over an older file: the F3 menu owns the keys, and pictures are warped in the game's own frames.
        if (g_settings.bng_defaults < 2) {
            g_settings.bng_defaults = 2;
            g_settings.toggle_key = g_settings.calibrate_key = g_settings.trace_key = 0;
            g_settings.present_mode = 0;
            g_settings.mouse_turns = false;
            moved = true;  // save below
            logf(Log::info, "settings: Performance Suite defaults applied");
        }
        if (moved) {
            save_settings();
            logf(Log::info, "settings: read %s, saved to %s from now on", utf8(path).c_str(), utf8(ini_path()).c_str());
        }
        return;
    }
    // Earlier versions kept the settings in ReShade.ini.
    each(g_settings, [](const char* key, auto& value) {
        auto v = value;
        if (reshade::get_config_value(nullptr, kSection, key, v)) value = v;
    });
}

void save_settings() {
    std::string text = "[Reflex2Warp]\r\n";
    each(g_settings, [&](const char* key, auto& value) {
        char v[64];
        format(v, sizeof(v), value);
        text += key;
        text += '=';
        text += v;
        text += "\r\n";
    });
    // Written in one go (fast enough for the present thread), through a temporary file.
    const std::wstring path = ini_path(), temp = path + L".tmp";
    const HANDLE f = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    const BOOL ok = WriteFile(f, text.data(), DWORD(text.size()), &written, nullptr);
    CloseHandle(f);
    if (ok && written == text.size())
        MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING);
    else
        DeleteFileW(temp.c_str());
}

}  // namespace r2w
