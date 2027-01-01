// The BeamRT window (Insert). Every change applies from the next frame and is written to BeamRT\active.json.
#include <windows.h>
#include <imgui.h>
#include <reshade.hpp>
#include "overlay.h"
#include "../src/addon/buffers.h"
#include "../src/addon/frame.h"
#include "../src/addon/link.h"
#include "../src/addon/parts.hpp"
#include "../../native/common/game_window.hpp"

namespace brt::overlay {
namespace {

bool g_open = false;
std::vector<Part> g_parts;
double g_parts_at = -1e9;

const ImVec4 kGood{0.45f, 0.85f, 0.45f, 1}, kWarn{1.0f, 0.75f, 0.25f, 1}, kBad{1.0f, 0.40f, 0.35f, 1}, kDim{0.65f, 0.65f, 0.65f, 1};
void line(const char* name, const std::string& value, const ImVec4* c = nullptr) {
    ImGui::TextUnformatted(name);
    ImGui::SameLine(190);
    ImGui::PushTextWrapPos(0);
    if (c) ImGui::PushStyleColor(ImGuiCol_Text, *c);
    ImGui::TextUnformatted(value.c_str());
    if (c) ImGui::PopStyleColor();
    ImGui::PopTextWrapPos();
}
std::string f1(const char* f, double a, double b = 0) { char t[128]; std::snprintf(t, sizeof(t), f, a, b); return t; }
void note(const char* text) { ImGui::PushTextWrapPos(0); ImGui::PushStyleColor(ImGuiCol_Text, kDim); ImGui::TextUnformatted(text); ImGui::PopStyleColor(); ImGui::PopTextWrapPos(); }

bool scale(const char* label, int& v, int most) {
    const char* names[] = {"Full", "Half", "Quarter", "Eighth"};
    int i = v >= 8 ? 3 : v >= 4 ? 2 : v >= 2 ? 1 : 0;
    if (!ImGui::Combo(label, &i, names, most)) return false;
    v = 1 << i;
    return true;
}

void pages() {
    Frame& f = Frame::get();
    Preset p = f.preset();
    Settings set = f.settings();
    const Status s = f.status();
    bool changed = false;
    const double now = seconds();
    if (now - g_parts_at > 3) { g_parts = parts(); g_parts_at = now; }
    const Part* warp = find_warp(g_parts);
    const bool fg = now - ngx::fg_seen() < 1;

    ImGui::PushStyleColor(ImGuiCol_Text, s.drawing ? kGood : s.error.empty() ? kWarn : kBad);
    ImGui::Text("%s", s.state.c_str());
    ImGui::PopStyleColor();
    if (!s.error.empty()) { ImGui::PushTextWrapPos(0); ImGui::TextUnformatted(s.error.c_str()); ImGui::PopTextWrapPos(); }
    if (fg && warp) { ImGui::PushStyleColor(ImGuiCol_Text, kWarn); ImGui::PushTextWrapPos(0);
        ImGui::TextUnformatted("DLSS Frame Generation and FrameWarp are both on. Turn one off: FrameWarp alone feels best unless the base frame rate is above about 50."); ImGui::PopTextWrapPos(); ImGui::PopStyleColor(); }
    ImGui::Text("RT %.1f ms   RR %.1f ms   base %.0f FPS   VRAM %.1f / %.1f GB", s.rt_ms, s.rr_ms, s.fps, s.vram_used / 1024, s.vram_budget / 1024);
    ImGui::Separator();

    if (!ImGui::BeginTabBar("beamrt")) return;
    if (ImGui::BeginTabItem("Preset")) {
        for (const auto& n : f.presets()) {
            if (ImGui::RadioButton(n.c_str(), p.name == n)) { f.load_preset(n); p = f.preset(); }
            ImGui::SameLine();
        }
        ImGui::NewLine();
        changed |= ImGui::Checkbox("Ray tracing", &p.enabled);
        bool safe = f.safe();
        if (ImGui::Checkbox(set.safe_shift ? "Safe mode (Shift+F6)" : "Safe mode", &safe)) f.safe_mode(safe);
        note("The DLSS 5 mod uses Shift+F6 as well. Another key can be set in BeamRT\\settings.json (safeKey, safeShift).");
        ImGui::Spacing();
        const char* views[] = {"Off", "Diffuse albedo", "Specular albedo", "Normals", "Roughness", "Motion vectors", "Linear depth", "Noisy diffuse (GI)", "Noisy specular (reflections)", "Denoised light",
                               "Shadow visibility", "Reflection hit distance", "Which car", "Noisy light, all", "Light taken out of the game's picture", "Normal buffer candidate"};
        int v = f.debug_view;
        if (ImGui::Combo("Debug view", &v, views, IM_ARRAYSIZE(views))) f.debug_view = v;
        if (ImGui::Button("Next view")) f.debug_view = (f.debug_view + 1) % IM_ARRAYSIZE(views);
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Reflections")) {
        changed |= ImGui::Checkbox("Ray traced reflections", &p.reflections);
        changed |= scale("Resolution##r", p.reflection_scale, 3);
        changed |= ImGui::SliderFloat("Range (m)##r", &p.reflection_range, 20, 1000, "%.0f");
        changed |= ImGui::SliderFloat("Strength##r", &p.reflection_strength, 0, 2, "%.2f");
        changed |= ImGui::SliderFloat("Roughest surface", &p.max_roughness, 0.1f, 1, "%.2f");
        changed |= ImGui::Checkbox("Trace clear coat and base paint separately", &p.both_lobes);
        ImGui::Separator();
        changed |= ImGui::SliderFloat("Paint roughness", &p.paint_roughness, 0.02f, 0.5f, "%.2f");
        changed |= ImGui::SliderFloat("World roughness", &p.world_roughness, 0.1f, 1, "%.2f");
        changed |= ImGui::SliderFloat("Wet ground", &p.wetness, 0, 1, "%.2f");
        note("Used where the game's own roughness buffer isn't assigned (see Buffers). Keep the game's SSR off: this replaces it.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("GI")) {
        changed |= ImGui::Checkbox("Ray traced global illumination", &p.gi);
        changed |= scale("Pixels traced per frame##g", p.gi_scale, 4);
        changed |= ImGui::SliderInt("Rays per traced pixel, in the open", &p.gi_rays, 1, 8);
        changed |= ImGui::SliderInt("Rays in dark and closed places", &p.gi_dark_rays, 1, 16);
        changed |= ImGui::SliderInt("Samples a pixel gathers", &p.gi_history, 1, 60);
        changed |= ImGui::SliderInt("Bounces", &p.gi_bounces, 1, 4);
        changed |= ImGui::SliderFloat("Range (m)##g", &p.gi_range, 10, 500, "%.0f");
        changed |= ImGui::SliderFloat("Range after the first bounce (m)", &p.second_bounce_range, 5, 500, "%.0f");
        changed |= ImGui::SliderFloat("Strength##g", &p.gi_strength, 0, 2, "%.2f");
        if (s.speed_step) ImGui::TextColored(kWarn, "Reduced by %d step(s): the rays take longer than their limit", s.speed_step);
        if (s.gi_step) ImGui::TextColored(kWarn, "Reduced by %d step(s): video memory is over budget", s.gi_step);
        note("Includes ambient occlusion. Keep the game's AO off or low, and Nova Overhaul's screen-space GI off, or the same shadowing is applied twice.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Shadows")) {
        changed |= ImGui::Checkbox("Sun", &p.sun_shadows);
        changed |= ImGui::SliderFloat("Sun range (m), the game's shadows beyond", &p.sun_shadow_range, 10, 400, "%.0f");
        changed |= ImGui::SliderFloat("Sun shadow length (m)", &p.sun_shadow_reach, 0.2f, 20, "%.1f");
        note("How far off things may be to cast a traced shadow. Longer ones are in the game's own shadows, which know the sides out of view too.");
        changed |= ImGui::SliderFloat("Sun size (degrees)", &p.sun_angle_deg, 0, 2, "%.2f");
        changed |= ImGui::Checkbox("Lamps", &p.local_shadows);
        const char* scope[] = {"Sun only", "Lamps on your car", "Lamps everywhere"};
        changed |= ImGui::Combo("Scope", &p.shadow_scope, scope, 3);
        line("Sun direction", s.sun >= 0 ? "Confirmed" : "Not confirmed yet: sun shadows wait for it", s.sun >= 0 ? &kGood : &kWarn);
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Clean-up")) {
        const char* ways[] = {"Automatic, what suits the card", "DLSS Ray Reconstruction", "Built in, the fastest"};
        changed |= ImGui::Combo("What takes the noise out", &p.denoiser, ways, 3);
        line("Status", s.rr, s.rr == "Running" || s.rr == "Built-in clean-up" ? &kGood : &kWarn);
        const Part* d = find_part(g_parts, "nvngx_dlssd");
        line("nvngx_dlssd.dll", d ? d->version + "  " + d->path : "not loaded as a file of its own");
        line("Resolution", f1("%.0f x %.0f, denoise only", s.width, s.height));
        line("NGX hook", ngx::order());
        note("Ray Reconstruction is NVIDIA's denoiser. On RTX 20 and 30 cards it takes about as long as all the rays, so Automatic uses BeamRT's own there. It also steps in where Ray Reconstruction can't run.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("DLSS 5")) {
        const Part *sr = find_part(g_parts, "nvngx_dlss.dll"), *nr = find_part(g_parts, "nvngx_dlssnr"), *g = find_part(g_parts, "nvngx_dlssg"), *zip = find_part(g_parts, "beamngnative"), *opti = find_part(g_parts, "optiscaler");
        line("Upscaler", sr ? "nvngx_dlss.dll " + sr->version : "nvngx_dlss.dll isn't loaded", sr ? &kGood : &kBad);
        line("Neural pass", nr ? "nvngx_dlssnr.dll " + nr->version : "-");
        line("Frame generation", g ? "nvngx_dlssg.dll " + g->version + (fg ? ", running" : ", not running") : "-");
        line("Installed by", zip ? zip->name + " " + zip->version : opti ? opti->name + " " + opti->version : "-");
        const double r = s.out_width ? double(s.width) / s.out_width : 0;
        line("Mode", s.width ? f1("%.0f x %.0f", s.width, s.height) + f1(" to %.0f x %.0f", s.out_width, s.out_height) + (r > 0.95 ? " (DLAA)" : r > 0.64 ? " (Quality)" : r > 0.56 ? " (Balanced)" : r > 0.45 ? " (Performance)" : " (Ultra Performance)") : "waiting");
        const char* models[] = {"Automatic (NVIDIA's choice for each mode)", "DLSS 4.5 (NVIDIA's choice for each mode: K, M for Performance, L for Ultra Performance)", "DLSS 4.5, always M (slower)", "DLSS 4.5, always L (slowest)", "DLSS 4 (K)"};
        if (ImGui::Combo("Upscaler model", &set.dlss_model, models, 5)) f.set_settings(set);
        const ngx::Upscaler u = ngx::upscaler();
        if (u.asked != set.dlss_model) ImGui::TextColored(kWarn, "Waits until DLSS starts again: change the DLSS mode once, or use the F3 menu, which does it for you");
        if (u.old && set.dlss_model && set.dlss_model != 4) ImGui::TextColored(kBad, "nvngx_dlss.dll %s is older than 310.5, the first one with DLSS 4.5", u.version.c_str());
        note("The F3 menu's switch between DLSS 5 and DLSS 4.5 sets this, so change it there: with DLSS 5 on it is DLSS 4 (K). BeamRT doesn't replace any of these files; DLSS 5's own settings are in its menu and in the F3 menu. A model chosen in the NVIDIA app wins over this one.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("FrameWarp")) {
        const Part* own = find_part(g_parts, "beamrt.addon64");
        line("FrameWarp", warp ? warp->name + " " + warp->version : "Not loaded", warp ? &kGood : &kDim);
        if (warp && own) line("Loaded after BeamRT", warp->order > own->order ? "Yes: it warps the finished picture" : "No: BeamRT has to load first", warp->order > own->order ? &kGood : &kBad);
        note("BeamRT draws before the upscaler and never touches the game's Present, so FrameWarp stays the last step.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("VRAM")) {
        line("In use", f1("%.0f MB of %.0f MB", s.vram_used, s.vram_budget), s.vram_used > s.vram_budget ? &kBad : &kGood);
        line("BeamRT's buffers", f1("%.0f MB, plus Ray Reconstruction's own", s.own_vram));
        changed |= ImGui::SliderFloat("Ray time limit (ms, 0: none)", &p.ray_budget_ms, 0, 30, "%.1f");
        float gb = p.vram_budget_mb / 1024;
        if (ImGui::SliderFloat("Budget (GB)", &gb, 4, 16, "%.1f")) { p.vram_budget_mb = gb * 1024; changed = true; }
        note("Over budget for 3 seconds: GI goes down one step, and the log says so. Reflections are never reduced.");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Timings")) {
        line("Ray tracing", f1("%.2f ms", s.rt_ms));
        line("Clean-up", f1("%.2f ms", s.rr_ms));
        line("All of BeamRT", f1("%.2f ms", s.total_ms));
        line("Base frame rate", f1("%.0f FPS, before frame generation", s.fps));
        line("Cars, lamps", f1("%.0f, %.0f", s.vehicles, s.lights));
        line("Conventions", s.calibration, s.calibration == "Confirmed" ? &kGood : &kWarn);
        line("Motion vectors", (s.mv_error >= 0 ? f1("sign %+.0f %+.0f", s.mv_x, s.mv_y) + f1(", error %.2f px", double(s.mv_error)) : std::string("not measured yet")) + (s.camera_lag >= 0 ? f1(", camera %.0f packet(s) old", s.camera_lag) : ""));
        line("Depth", s.width ? std::string(s.inverted ? "reversed" : "standard") + f1(", near plane %.3f m", double(s.near_z)) : "-");
        line("Colour", s.hdr ? "HDR, linear" : "Display range: bright lights are estimated");
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Buffers")) {
        line("In use", s.buffers);
        note("BeamNG doesn't say which buffer is which. Normals are used once they match the shape of the scene. Albedo and roughness are only used if you pick them here: look at the candidates with a graphics debugger or the debug views first.");
        buffers::Roles r = buffers::roles();
        bool role = ImGui::Checkbox("Find normals automatically", &r.auto_normals);
        const auto all = buffers::list(s.width, s.height);
        const auto choose = [&](const char* label, std::string& id) {
            if (!ImGui::BeginCombo(label, id.empty() ? "Estimated" : id.c_str())) return;
            if (ImGui::Selectable("Estimated", id.empty())) { id.clear(); role = true; }
            for (const auto& t : all) if (t.readable && ImGui::Selectable(t.id().c_str(), id == t.id())) { id = t.id(); role = true; }
            ImGui::EndCombo();
        };
        choose("Albedo", r.albedo);
        choose("Roughness, metallic", r.material);
        const char* ch[] = {"none", "red", "green", "blue", "alpha"};
        role |= ImGui::Combo("Roughness channel", &r.roughness, ch, 5);
        role |= ImGui::Combo("Metallic channel", &r.metal, ch, 5);
        if (role) f.set_roles(r);
        if (ImGui::Button("Write this list to the log")) for (const auto& t : all) info("target %s %ux%u %s, as normals %.3f (encoding %d, %d frames)", t.id().c_str(), t.width, t.height, t.readable ? "readable" : "not readable", double(t.agreement), int(t.code), t.judged);
        for (const auto& t : all) ImGui::Text("%-28s %s  normals %.2f", t.id().c_str(), t.readable ? "readable" : "in use   ", double(t.agreement));
        ImGui::EndTabItem();
    }
    if (ImGui::BeginTabItem("Log")) {
        const std::string n = link::mod_note();
        if (!n.empty()) { ImGui::PushTextWrapPos(0); ImGui::TextUnformatted(n.c_str()); ImGui::PopTextWrapPos(); ImGui::Separator(); }
        line("File", utf8(Log::get().path()));
        ImGui::BeginChild("log", ImVec2(0, 260), 0, ImGuiWindowFlags_HorizontalScrollbar);
        for (const auto& l : Log::get().tail()) ImGui::TextUnformatted(l.c_str());
        if (ImGui::GetScrollY() >= ImGui::GetScrollMaxY() - 4) ImGui::SetScrollHereY(1);
        ImGui::EndChild();
        ImGui::EndTabItem();
    }
    ImGui::EndTabBar();
    if (changed) f.set_preset(p);
}

}  // namespace

void draw_tab(reshade::api::effect_runtime*) { pages(); }

void draw(reshade::api::effect_runtime* rt) {
    if (!pfs::is_game_window(rt->get_hwnd())) return;
    Frame& f = Frame::get();
    const Settings set = f.settings();
    if (rt->is_key_pressed(uint32_t(set.safe_key)) && rt->is_key_down(VK_SHIFT) == set.safe_shift) f.safe_mode(!f.safe());
    if (rt->is_key_pressed(uint32_t(set.overlay_key))) g_open = !g_open;

    // Something is wrong: one line, for 15 seconds, without needing the menu.
    static std::string told;
    static double until = 0;
    const Status s = f.status();
    if (s.error != told) { told = s.error; until = seconds() + 15; }
    if (!g_open && !s.error.empty() && seconds() < until) {
        ImGui::SetNextWindowPos(ImVec2(16, 16));
        ImGui::SetNextWindowBgAlpha(0.7f);
        ImGui::Begin("BeamRT notice", nullptr, ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoInputs | ImGuiWindowFlags_AlwaysAutoResize | ImGuiWindowFlags_NoSavedSettings | ImGuiWindowFlags_NoFocusOnAppearing);
        ImGui::Text("BeamRT: %s. %s", s.state.c_str(), s.error.c_str());
        ImGui::End();
    }
    if (!g_open) return;
    rt->block_input_next_frame();
    ImGui::GetIO().MouseDrawCursor = true;
    ImGui::SetNextWindowSize(ImVec2(720, 520), ImGuiCond_FirstUseEver);
    if (ImGui::Begin("BeamRT", &g_open)) pages();
    ImGui::End();
}

}  // namespace brt::overlay
