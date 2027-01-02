#include "../rt/d3d_calls.h"
#include "buffers.h"
#include "frame.h"
#include "link.h"
#include "log.hpp"
#include <nvsdk_ngx_defs.h>
#include <dxgi1_4.h>

namespace brt {

// Never destroyed: when the game quits, its graphics device is beyond use before this would be.
Frame& Frame::get() { static Frame* f = new Frame; return *f; }

// ---------------------------------------------------------------- files

static std::wstring wide(const std::string& s) {
    std::wstring w(size_t(MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0)), 0);
    MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), w.data(), int(w.size()));
    return w;
}

void Frame::start(const std::wstring& bin64) {
    folder_ = bin64 + L"BeamRT\\";
    CreateDirectoryW(folder_.c_str(), nullptr);
    std::string text;
    json_lite::Value v;
    if (pfs::read_file(folder_ + L"settings.json", text) && json_lite::parse(text, v)) {
        settings_.preset = v["preset"].as_string(settings_.preset);
        settings_.overlay_key = int(v["overlayKey"].as_number(settings_.overlay_key));
        settings_.safe_key = int(v["safeKey"].as_number(settings_.safe_key));
        settings_.safe_shift = v["safeShift"].as_bool(settings_.safe_shift);
        settings_.dlss_model = std::clamp(int(v["dlssModel"].as_number(settings_.dlss_model)), 0, 4);
    }
    // active.json holds the preset with the user's changes, the files in presets\ stay as they were installed.
    if (!pfs::read_file(folder_ + L"active.json", text) || !preset_.load(text)) {   // new here: the card decides, once it is known
        load_preset(settings_.preset, false);
        first_start_ = true;
    }
    else if (preset_.version < Preset::kVersion) {
        Preset fresh;
        if (pfs::read_file(folder_ + L"presets\\" + wide(preset_.name) + L".json", text)) fresh.load(text);
        const bool old = preset_.version < 8;
        preset_.update_from(fresh);
        recheck_ = old && preset_.json() == fresh.json();
        set_preset(preset_);
        info("settings from an older version: GI now uses %d ray(s) per traced pixel, %d in dark places", preset_.gi_rays, preset_.gi_dark_rays);
    }
    if (pfs::read_file(folder_ + L"calibration.json", text) && json_lite::parse(text, v)) {
        sx_ = v["mvX"].as_number(1) < 0 ? -1.f : 1.f;
        sy_ = v["mvY"].as_number(1) < 0 ? -1.f : 1.f;
        lag_ = std::clamp(int(v["cameraLag"].as_number(0)), 0, 3);
        sun_ = std::clamp(int(v["sun"].as_number(-1)), -1, SunSolver::kCandidates - 1);
        stored_ = true;
    }
    if (pfs::read_file(folder_ + L"gbuffer.json", text) && json_lite::parse(text, v)) {
        buffers::Roles r;
        r.albedo = v["albedo"].as_string(""); r.material = v["material"].as_string("");
        r.roughness = std::clamp(int(v["roughnessChannel"].as_number(0)), 0, 4); r.metal = std::clamp(int(v["metalChannel"].as_number(0)), 0, 4);
        r.auto_normals = v["autoNormals"].as_bool(true);
        buffers::set_roles(r);
    }
    // Left behind when the game died within the first seconds of ray tracing.
    if (pfs::write_time(folder_ + L"starting.flag")) {
        safe_ = true;
        DeleteFileW((folder_ + L"starting.flag").c_str());
        warn("the last session ended while ray tracing was starting: safe mode is on. Shift+F6 turns it off");
        say("Safe mode", "The game stopped while ray tracing was starting last time. Press Shift+F6 to try again.");
    }
    ngx::set_model(ngx::DlssModel(settings_.dlss_model));
    info("preset %s, %s", preset_.name.c_str(), stored_ ? "conventions from the last session, checked again while driving" : "no stored conventions yet");
}

std::vector<std::string> Frame::presets() {
    std::vector<std::string> r;
    for (const char* n : {"Cinematic", "Quality", "Balanced", "Performance"}) if (pfs::write_time(folder_ + L"presets\\" + wide(n) + L".json")) r.push_back(n);
    return r;
}
bool Frame::load_preset(const std::string& name, bool save) {
    std::string text;
    Preset p;
    if (!pfs::read_file(folder_ + L"presets\\" + wide(name) + L".json", text) || !p.load(text)) { warn("preset %s is missing or damaged, using the built-in Quality values", name.c_str()); return false; }
    p.name = name;
    set_preset(p, save);
    Settings s = settings();
    if (save && s.preset != name) { s.preset = name; set_settings(s); }
    return true;
}
Preset Frame::preset() { std::lock_guard<std::mutex> lock(m_); return preset_; }
void Frame::set_preset(const Preset& p, bool save) {
    { std::lock_guard<std::mutex> lock(m_); preset_ = p; }
    if (save) first_start_ = false;
    if (save && !folder_.empty() && !pfs::write_file(folder_ + L"active.json", p.json())) warn("BeamRT\\active.json can't be written");
}
bool Frame::wants() {
    std::lock_guard<std::mutex> lock(m_);
    return !safe_ && preset_.enabled && (preset_.reflections || preset_.gi || preset_.sun_shadows || preset_.local_shadows);
}
Settings Frame::settings() { std::lock_guard<std::mutex> lock(m_); return settings_; }
void Frame::set_settings(const Settings& s) {
    { std::lock_guard<std::mutex> lock(m_); settings_ = s; }
    pfs::write_file(folder_ + L"settings.json", "{\n  \"preset\": " + json_lite::quote(s.preset) + ",\n  \"overlayKey\": " + std::to_string(s.overlay_key) + ",\n  \"safeKey\": " + std::to_string(s.safe_key) +
                    ",\n  \"safeShift\": " + (s.safe_shift ? "true" : "false") + ",\n  \"dlssModel\": " + std::to_string(s.dlss_model) + "\n}\n");
}
void Frame::set_roles(const buffers::Roles& r) {
    buffers::set_roles(r);
    pfs::write_file(folder_ + L"gbuffer.json", "{\"autoNormals\":" + std::string(r.auto_normals ? "true" : "false") + ",\"albedo\":" + json_lite::quote(r.albedo) + ",\"material\":" + json_lite::quote(r.material) +
                    ",\"roughnessChannel\":" + std::to_string(r.roughness) + ",\"metalChannel\":" + std::to_string(r.metal) + "}\n");
}

// ---------------------------------------------------------------- the F3 menu of the Performance Suite

std::string Frame::menu_status() {
    const Status s = status();
    const Settings set = settings();
    const buffers::Roles r = buffers::roles();
    const ngx::Upscaler u = ngx::upscaler();
    const auto yes = [](bool b) { return std::string(b ? "true" : "false"); };
    const auto num = [](double v) { return json_lite::num(std::isfinite(v) ? v : 0); };
    using json_lite::quote;
    static const std::vector<std::string> names = presets();
    std::string all, targets;
    for (const auto& n : names) all += (all.empty() ? "" : ",") + quote(n);
    for (const auto& t : buffers::list(s.width, s.height)) if (t.readable) targets += (targets.empty() ? "" : ",") + quote(t.id());
    return "\"drawing\":" + yes(s.drawing) + ",\"wants\":" + yes(wants()) + ",\"state\":" + quote(s.state) + ",\"error\":" + quote(s.error) + ",\"rr\":" + quote(s.rr) + ",\"rtMs\":" + num(s.rt_ms) + ",\"rrMs\":" + num(s.rr_ms) + ",\"fps\":" + num(s.fps) +
        ",\"vramUsed\":" + num(s.vram_used) + ",\"vramBudget\":" + num(s.vram_budget) + ",\"giStep\":" + num(s.gi_step) + ",\"speedStep\":" + num(s.speed_step) + ",\"sunKnown\":" + yes(s.sun >= 0) + ",\"menuSeq\":" + quote(menu_seq_) +
        ",\"presets\":[" + all + "],\"settings\":" + preset().json() +
        ",\"options\":{\"safe\":" + yes(safe_) + ",\"debugView\":" + num(debug_view) + ",\"overlayKey\":" + num(set.overlay_key) + ",\"safeKey\":" + num(set.safe_key) +
        ",\"safeShift\":" + yes(set.safe_shift) + ",\"dlssModel\":" + num(set.dlss_model) + ",\"autoNormals\":" + yes(r.auto_normals) + ",\"albedo\":" + quote(r.albedo) + ",\"material\":" + quote(r.material) +
        ",\"roughnessChannel\":" + num(r.roughness) + ",\"metalChannel\":" + num(r.metal) + "},\"targets\":[" + targets + "]" +
        ",\"dlss\":{\"asked\":" + num(u.asked) + ",\"version\":" + quote(u.version) + ",\"old\":" + yes(u.old) + ",\"running\":" + yes(seconds() - entry_at_ < 1) + "}";
}

void Frame::menu_request(const std::string& json) {
    json_lite::Value v;
    if (!json_lite::parse(json, v)) { warn("a request from the F3 menu wasn't understood"); return; }
    const std::string seq = v["seq"].as_string("");
    if (seq.empty() || seq == menu_seq_) return;
    menu_seq_ = seq;
    const json_lite::Value& set = v["set"];
    if (set.type != json_lite::Value::Type::object || set.o.empty()) return;
    const std::string name = set["preset"].as_string("");
    for (const auto& n : presets()) if (n == name) load_preset(n);   // only names of our own files
    const Preset had = preset();
    Preset p = had;
    p.apply(set);
    if (p.json() != had.json()) set_preset(p);

    Settings s = settings();
    const auto key = [&](const char* k, int now) { const int n = int(std::clamp(set[k].as_number(now), 0.0, 254.0)); return n > 6 ? n : now; };   // never a mouse button
    s.overlay_key = key("overlayKey", s.overlay_key);
    s.safe_key = key("safeKey", s.safe_key);
    s.safe_shift = set["safeShift"].as_bool(s.safe_shift);
    s.dlss_model = int(std::clamp(set["dlssModel"].as_number(s.dlss_model), 0.0, 4.0));
    const Settings old = settings();
    if (s.overlay_key != old.overlay_key || s.safe_key != old.safe_key || s.safe_shift != old.safe_shift || s.dlss_model != old.dlss_model) set_settings(s);
    if (const bool on = set["safe"].as_bool(safe_); on != safe_) safe_mode(on);
    debug_view = int(std::clamp(set["debugView"].as_number(debug_view), 0.0, 16.0));

    const buffers::Roles was = buffers::roles();
    buffers::Roles r = was;
    r.auto_normals = set["autoNormals"].as_bool(r.auto_normals);
    r.albedo = set["albedo"].as_string(r.albedo); r.material = set["material"].as_string(r.material);
    r.roughness = int(std::clamp(set["roughnessChannel"].as_number(r.roughness), 0.0, 4.0)); r.metal = int(std::clamp(set["metalChannel"].as_number(r.metal), 0.0, 4.0));
    if (r.auto_normals != was.auto_normals || r.albedo != was.albedo || r.material != was.material || r.roughness != was.roughness || r.metal != was.metal) set_roles(r);
}

void Frame::save_calibration() {
    pfs::write_file(folder_ + L"calibration.json", "{\"mvX\":" + std::to_string(int(sx_)) + ",\"mvY\":" + std::to_string(int(sy_)) + ",\"cameraLag\":" + std::to_string(lag_) + ",\"sun\":" + std::to_string(sun_) + "}\n");
}

Status Frame::status() { std::lock_guard<std::mutex> lock(m_); return status_; }
void Frame::say(const char* state, const std::string& error) {
    std::lock_guard<std::mutex> lock(m_);
    if (status_.state != state || status_.error != error) { if (error.empty()) info("state: %s", state); else warn("state: %s. %s", state, error.c_str()); }
    status_.state = state;
    status_.error = error;
    status_.drawing = std::strcmp(state, "Ray tracing") == 0;
}
void Frame::safe_mode(bool on) {
    safe_ = on;
    info("safe mode %s", on ? "on: ray tracing and Ray Reconstruction are off" : "off");
    if (on) say("Safe mode"); else { rr_.retry(); refused_ = false; tries_ = 0; reset_ = true; }
}
// Off for now: tried again after 5, 15, 45 and 135 seconds, then no more.
void Frame::refuse(double now) {
    static constexpr double kWait[] = {5, 15, 45, 135};
    refused_ = true;
    retry_at_ = tries_ < 4 ? now + kWait[tries_++] : 1e18;
}

// ---------------------------------------------------------------- present thread

void Frame::set_queue(ID3D12CommandQueue* q) {
    if (queue_ == q || !q) return;
    queue_ = q;
    UINT64 f = 0;
    if (SUCCEEDED(q->GetTimestampFrequency(&f))) hz_ = f;
}

void Frame::present() {
    ++presents_;
    const double now = seconds();
    if (std::string asked; link::take_request(asked)) menu_request(asked);
    {   // On a server nothing about the game's picture is changed.
        ScenePacket scene;
        ngx::set_model(link::age() < 5 && link::packet(0, scene) && scene.multiplayer() ? ngx::DlssModel::automatic : ngx::DlssModel(settings().dlss_model));
    }
    // NVIDIA's frame generation rebuilds its swap chain on other threads when it is switched. Work of ours in between
    // could hang the GPU (seen on this RTX 5070 with FrameWarp), so BeamRT keeps still until that has settled.
    const bool fg = now - ngx::fg_seen() < 1;
    if (fg != fg_was_) { hold_until_ = now + 2; info("frame generation %s: pausing for 2 s", fg ? "on" : "off"); }
    fg_was_ = fg;
    if (first_present_ == 0) first_present_ = now;
    if (now - entry_at_ > 2 && !safe_ && ngx::failed()) say("Off", "BeamRT can't reach the game's DLSS (" + ngx::order() + "). Please send beamrt.log.");
    else if (now - entry_at_ > 2 && !safe_ && (status().drawing || (status().state == "Starting" && now - first_present_ > 10))) say("Waiting", "The game isn't running an upscaler. Pick a DLSS mode in the DLSS 5 menu or the game's options.");
}

void Frame::device_lost_or_gone(bool idle) {
    if (!device_) return;
    if (idle) {
        // Quitting within the first seconds is no crash.
        if (SUCCEEDED(device_->GetDeviceRemovedReason())) DeleteFileW((folder_ + L"starting.flag").c_str());
        rr_.release();
        renderer_.release();
    }
    device_ = nullptr;
    entry_ = nullptr;
    output_ = color_ = nullptr;
    refused_ = false; tries_ = 0;
    if (adapter_) adapter_->Release();
    adapter_ = nullptr; card_mb_ = 0;
    reset_ = true;
}

// Once per device: making a factory goes through every mod that hooks DXGI and can take milliseconds.
void Frame::find_card(ID3D12Device* dev) {
    IDXGIFactory4* f = nullptr;
    using Create = HRESULT(WINAPI*)(REFIID, void**);
    const HMODULE dxgi = GetModuleHandleW(L"dxgi.dll");
    const auto create = dxgi ? reinterpret_cast<Create>(reinterpret_cast<void*>(GetProcAddress(dxgi, "CreateDXGIFactory1"))) : nullptr;
#if defined(_MSC_VER)
    const LUID id = dev->GetAdapterLuid();
#else
    LUID id; dev->GetAdapterLuid(&id);
#endif
    if (create && SUCCEEDED(create(IID_PPV_ARGS(&f)))) { f->EnumAdapterByLuid(id, IID_PPV_ARGS(&adapter_)); f->Release(); }
    IDXGIAdapter1* a = nullptr;
    DXGI_ADAPTER_DESC1 d{};
    if (!adapter_ || FAILED(adapter_->QueryInterface(IID_PPV_ARGS(&a)))) return;
    if (SUCCEEDED(a->GetDesc1(&d))) {
        const std::string name = utf8(d.Description);
        card_mb_ = double(d.DedicatedVideoMemory) / 1048576;
        info("%s, %.0f MB", name.c_str(), card_mb_);
        slow_rr_ = slow_reconstruction(name);
        // Settings that came along from an earlier version or another PC were never asked whether they suit this card.
        if (recheck_ && !first_start_ && preset_tier(preset().name) > card_tier(name, card_mb_)) {
            const std::string pick = first_preset(name, card_mb_);
            info("preset %s is meant for faster cards than this one: now %s. The F3 menu changes it back", preset().name.c_str(), pick.c_str());
            load_preset(pick);
        }
        recheck_ = false;
        if (first_start_) {
            const std::string pick = first_preset(name, card_mb_);
            info("first start on this card: preset %s", pick.c_str());
            load_preset(pick);
        }
    }
    a->Release();
}

// ---------------------------------------------------------------- render thread, in front of the upscaler

bool Frame::inputs(const ngx::Call& c, FrameInputs& in) {
    const auto color = desc_of(c.color), depth = desc_of(c.depth), motion = desc_of(c.motion);
    if (color.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D || color.SampleDesc.Count != 1 || depth.SampleDesc.Count != 1 || motion.SampleDesc.Count != 1 ||
        ((color.Flags | depth.Flags | motion.Flags) & D3D12_RESOURCE_FLAG_DENY_SHADER_RESOURCE)) { say("Off", "The game's buffers can't be read"); return false; }
    in.color = c.color; in.depth = c.depth; in.motion = c.motion;
    in.color_x = c.get(NVSDK_NGX_Parameter_DLSS_Input_Color_Subrect_Base_X, 0); in.color_y = c.get(NVSDK_NGX_Parameter_DLSS_Input_Color_Subrect_Base_Y, 0);
    in.depth_x = c.get(NVSDK_NGX_Parameter_DLSS_Input_Depth_Subrect_Base_X, 0); in.depth_y = c.get(NVSDK_NGX_Parameter_DLSS_Input_Depth_Subrect_Base_Y, 0);
    in.mv_x = c.get(NVSDK_NGX_Parameter_DLSS_Input_MV_SubrectBase_X, 0); in.mv_y = c.get(NVSDK_NGX_Parameter_DLSS_Input_MV_SubrectBase_Y, 0);
    in.width = c.get(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Width, 0); in.height = c.get(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Height, 0);
    if (!in.width || !in.height) { in.width = c.width; in.height = c.height; }
    if (!in.width || !in.height) { in.width = uint32_t(depth.Width) - in.depth_x; in.height = depth.Height - in.depth_y; }
    in.width = std::min<uint32_t>(in.width, std::min(uint32_t(color.Width) - std::min(uint32_t(color.Width), in.color_x), uint32_t(depth.Width) - std::min(uint32_t(depth.Width), in.depth_x)));
    in.height = std::min<uint32_t>(in.height, std::min(color.Height - std::min(color.Height, in.color_y), depth.Height - std::min(depth.Height, in.depth_y)));
    if (in.width < 64 || in.height < 64) { say("Off", "The game's buffers have no usable size"); return false; }
    in.jitter_x = c.getf(NVSDK_NGX_Parameter_Jitter_Offset_X, 0); in.jitter_y = c.getf(NVSDK_NGX_Parameter_Jitter_Offset_Y, 0);
    // What DLSS is told: vector * scale = way to the previous position, in pixels. Vectors at output resolution count output pixels.
    in.mv_scale_x = c.getf(NVSDK_NGX_Parameter_MV_Scale_X, 1); in.mv_scale_y = c.getf(NVSDK_NGX_Parameter_MV_Scale_Y, 1);
    if (in.mv_scale_x == 0) in.mv_scale_x = 1;
    if (in.mv_scale_y == 0) in.mv_scale_y = 1;
    const bool low = c.flags < 0 ? motion.Width <= in.width + in.mv_x + 64 : (c.flags & NVSDK_NGX_DLSS_Feature_Flags_MVLowRes) != 0;
    if (low) { in.mv_width = in.width; in.mv_height = in.height; }
    else {
        in.mv_width = std::min<uint32_t>(c.out_width ? c.out_width : uint32_t(motion.Width), uint32_t(motion.Width));
        in.mv_height = std::min<uint32_t>(c.out_height ? c.out_height : motion.Height, motion.Height);
        in.mv_scale_x *= float(in.width) / float(in.mv_width);
        in.mv_scale_y *= float(in.height) / float(in.mv_height);
    }
    in.mv_scale_x *= sx_; in.mv_scale_y *= sy_;
    const bool is_float = color.Format == DXGI_FORMAT_R16G16B16A16_FLOAT || color.Format == DXGI_FORMAT_R16G16B16A16_TYPELESS || color.Format == DXGI_FORMAT_R11G11B10_FLOAT || color.Format == DXGI_FORMAT_R32G32B32A32_FLOAT;
    in.hdr = c.flags < 0 ? is_float : (c.flags & NVSDK_NGX_DLSS_Feature_Flags_IsHDR) != 0;
    in.reset = c.geti(NVSDK_NGX_Parameter_Reset, 0) != 0 || reset_;
    return true;
}

ID3D12Resource* Frame::upscale(const ngx::Call& c) {
    const double now = seconds();
    // Another evaluation that takes the same picture (DLSS 5's neural pass, for one) gets the same replacement.
    if (entry_ && c.handle != entry_ && now - entry_at_ < 0.25) {
        if (c.color != color_ || !output_) return nullptr;
        if (entry_present_ != presents_ && c.depth && c.motion && switches_ < 3) {   // it comes before the one picked so far: draw there
            ++switches_;
            info("feature %d reads the game's picture earlier than the upscaler: BeamRT draws in front of it from now on", c.feature);
            entry_ = c.handle;
        } else return output_;
    }
    if (!c.depth || !c.motion) return nullptr;
    const unsigned w = c.get(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Width, c.width);
    if (!entry_ || c.handle != entry_) {
        if (entry_ && now - entry_at_ < 0.25) return nullptr;
        entry_ = c.handle;
        reset_ = true;
        info("drawing in front of NGX feature %d, render width %u, flags 0x%x", c.feature, w, unsigned(c.flags));
    }
    const double since = now - entry_at_;
    entry_at_ = now;
    entry_present_ = presents_;
    color_ = c.color;
    output_ = nullptr;
    rr_.frame();
    const char* why = reset_ ? "after a break" : nullptr;
    if (since > 2) { reset_ = true; why = "no pictures for a while"; }   // a stutter isn't one: the next picture follows from the last
    ++fps_n_;
    if (now - fps_from_ > 1) { std::lock_guard<std::mutex> lock(m_); status_.fps = fps_n_ / (now - fps_from_); fps_from_ = now; fps_n_ = 0; }

    // Without drawing for a while, the video memory goes back to the game.
    struct Rest {
        Frame& f; const uint64_t was;
        ~Rest() { if (f.renderer_.frame() != was) return; f.renderer_.rest(); std::lock_guard<std::mutex> lock(f.m_); f.status_.own_vram = double(f.renderer_.memory()) / 1048576; }
    } rest{*this, renderer_.frame()};
    Preset p = preset();
    const int view = debug_view;
    if (safe_) { reset_ = true; return nullptr; }
    if (!p.enabled || !(p.reflections || p.gi || p.sun_shadows || p.local_shadows)) { say("Off"); reset_ = true; return nullptr; }
    if (refused_ && w == refused_w_) {   // another resolution is worth another try, and so is some time: memory gets freed, a mode switch ends
        if (now < retry_at_) return nullptr;
        info("trying ray tracing again");
        rr_.retry();
        reset_ = true;
    }
    refused_ = false;
    refused_w_ = w;
    if (now < hold_until_) { reset_ = true; return nullptr; }

    ScenePacket scene;
    unsigned newest = 0;
    if (link::age() > 2.5 || !link::packet(0, scene, &newest)) {
        say("Waiting", "No camera from the game mod yet. Load a map, and check in the Mod Manager that BeamRT is active.");
        reset_ = true;
        return nullptr;
    }
    if (scene.multiplayer()) { say("Off", "This BeamMP server doesn't hand out BeamRT's mod. For your own server, press BeamMP in the suite's setup."); reset_ = true; return nullptr; }
    if (scene.split()) { say("Off", "Split screen: ray tracing follows one camera, so it rests. DLSS and frame generation go on."); reset_ = true; return nullptr; }
    if (scene.hold()) { hold_until_ = now + 0.2; reset_ = true; return nullptr; }

    // The camera that belongs to this picture is `lag_` packets old.
    const unsigned use = clock_.next(newest, lag_, !have_prev_ || reset_);
    if (!camera_packet(use, newest, scene)) { reset_ = true; return nullptr; }

    ID3D12Device* dev = nullptr;
    if (FAILED(c.list->GetDevice(IID_PPV_ARGS(&dev)))) return nullptr;
    dev->Release();   // the list keeps it alive
    if (dev != device_) {
        if (device_) { warn("the game changed its Direct3D device"); device_lost_or_gone(false); }
        std::string error;
        const double t = seconds();
        pfs::write_file(folder_ + L"starting.flag", "1");
        started_ = 0;
        if (!renderer_.init(dev, error)) {
            refused_ = true; retry_at_ = 1e18;   // the card or driver can't do it: time won't change that
            DeleteFileW((folder_ + L"starting.flag").c_str());
            fail("ray tracing can't start: %s", error.c_str());
            say("Off", error + ". The game draws as usual.");
            return nullptr;
        }
        device_ = dev;
        find_card(dev);
        info("ray tracing ready after %.0f ms", (seconds() - t) * 1000);
    }

    FrameInputs in;
    if (!inputs(c, in)) return nullptr;
    in.cam = scene.cam;
    // The packet carries the vertical field of view; the picture's shape gives the other one.
    in.cam.tan_y = std::tan(scene.fov * 0.5f);
    in.cam.tan_x = in.cam.tan_y * float(in.width) / float(in.height);
    in.prev = have_prev_ && !in.reset ? prev_ : in.cam;
    const bool inverted = c.flags < 0 || (c.flags & NVSDK_NGX_DLSS_Feature_Flags_DepthInverted);
    const float near_z = scene.near_z, far_z = scene.far_z > near_z ? scene.far_z : 0;
    in.depth_map = DepthMap::from(near_z, far_z, inverted);
    in.sky_distance = far_z > 0 ? far_z * 0.98f : 20000;
    if (sun_ >= 0 && scene.sun_known && scene.sun_elevation > 0.02f && !scene.roofed()) { in.sun_dir = SunSolver::direction(scene.sun_azimuth, scene.sun_elevation, sun_); in.sun_ok = true; }
    roofed_ = std::clamp(roofed_ + float(std::min(since, 0.1)) * (scene.roofed() ? 1.f : -1.f), 0.f, 1.f);
    in.roofed = roofed_;
    const float sun = std::clamp(std::sin(scene.sun_elevation) * 5, 0.f, 1.f) * 3;
    in.sun_color = {sun, sun, sun};
    if (const float d = length(in.cam.pos - in.prev.pos); d > 20 + 150 * float(std::min(since, 2.0))) { in.reset = true; in.prev = in.cam; why = "the camera jumped"; }   // not a drive
    // The scenery and the sky seen so far stay valid through a stutter or a change of camera. Losing them changes the whole
    // picture's brightness, so that is for a new map or a new time of day only.
    const bool sun_jumped = in.sun_ok && length(sun_was_) > 0 && dot(sun_was_, in.sun_dir) < 0.9986f;   // 3 degrees
    in.forget = now - drawn_at_ > 5 || sun_jumped;
    if (in.sun_ok) sun_was_ = in.sun_dir;
    if (in.forget) { in.reset = true; warm_ = 0; if (sun_jumped) why = "the time of day changed"; }
    if (in.reset && ++restarts_ && now - restart_said_ > 10) {
        info("the picture restarted (%s), %d time(s) since the last line", why ? why : "the game asked for it", restarts_);
        restart_said_ = now; restarts_ = 0;
    }
    in.scene = &scene;
    in.debug_view = view;
    const auto dd = desc_of(c.depth);
    const auto b = buffers::pick(unsigned(dd.Width), dd.Height);
    in.normal = b.normal; in.albedo = b.albedo; in.material = b.material; in.roughness_channel = b.roughness; in.metal_channel = b.metal;
    if (b.judging) in.judge = NormalCode::world_unorm; else in.normal_code = b.code;

    // Ray Reconstruction where the card is made for it. Everywhere else, and where it can't run, BeamRT cleans the light up itself.
    const bool reconstruct = (p.denoiser == 1 || (p.denoiser == 0 && !slow_rr_)) && !ngx::behind_warp() && !rr_.gave_up(in.width, in.height);
    in.own_clean = !reconstruct;

    Seen& s = seen_[renderer_.frame() % 16];
    s = {renderer_.frame(), newest, use, sx_, sy_, in.depth_map, in.cam, in.prev, scene.sun_azimuth, scene.sun_elevation, scene.sun_known, b.judging ? b.normal : nullptr, in.width, in.height};
    const float frame_ms = float(std::clamp(since * 1000, 1.0, 200.0));
    speed_.ease(p);
    std::string error;
    const auto denoise = [&](ID3D12GraphicsCommandList4* l, const DenoiseInputs& d) { return rr_.evaluate(l, d, in.jitter_x, in.jitter_y, in.reset, inverted, in.cam, near_z, frame_ms); };
    ID3D12Resource* out = renderer_.record(c.list, in, p, governor_.step, denoise, false, error);
    prev_ = in.cam; have_prev_ = true; reset_ = false; drawn_at_ = now;
    if (out && (renderer_.memory() != said_memory_)) {
        said_memory_ = renderer_.memory();
        info("ray tracing holds %.0f MB of video memory: %.0f for pictures of %ux%u, %.0f for the scenery. Ray Reconstruction's own comes on top", double(said_memory_) / 1048576, double(renderer_.pictures()) / 1048576, in.width, in.height, double(said_memory_ - renderer_.pictures()) / 1048576);
    }
    if (++started_ == 120) DeleteFileW((folder_ + L"starting.flag").c_str());
    if (!error.empty()) { say("Off", error + ". The game draws as usual."); refuse(now); }
    else if (out) { say("Ray tracing"); if (tries_ && now - retry_at_ > 60) tries_ = 0; }
    // Nothing at all: Ray Reconstruction gave up on the way, and the built-in clean-up takes over from the next picture on.
    learn(in);

    const double dt = std::min(since, 0.2);
    static double vram_at = 0;
    static double used = 0, budget = 0;
    if (now - vram_at > 0.5) {
        vram_at = now;
        DXGI_QUERY_VIDEO_MEMORY_INFO m{};
        if (adapter_ && SUCCEEDED(adapter_->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &m))) { used = double(m.CurrentUsage) / 1048576; budget = double(m.Budget) / 1048576; }
        if (const HRESULT gone = dev->GetDeviceRemovedReason(); FAILED(gone)) {
            char text[200];
            std::snprintf(text, sizeof(text), "Windows stopped the graphics card (0x%08x). Restart the game", unsigned(gone));
            fail("%s. Frame %llu, %ux%u, rays %.1f ms, video memory %.0f of %.0f MB", text, static_cast<unsigned long long>(renderer_.frame()), in.width, in.height, status().rt_ms, used, budget);
            say("Off", text);
            refused_ = true; retry_at_ = 1e18;
            return nullptr;
        }
    }
    const double limit = vram_limit(p.vram_budget_mb, card_mb_);
    governor_.budget_mb = budget > 0 ? std::min(limit, budget) : limit;
    if (governor_.tick(used, dt)) warn("video memory %.0f of %.0f MB: GI quality step is now %d (0 is full)", used, governor_.budget_mb, governor_.step);
    const auto t = renderer_.times(hz_);
    note_times(now, since, t);
    if (speed_.tick(out ? t.rt : 0, p.ray_budget_ms, dt, since < 0.2 ? since * 1000 : 0)) info("rays take %.1f of %.1f ms: savings are now at step %d (0 is full quality)", t.rt, double(p.ray_budget_ms), speed_.step);
    std::lock_guard<std::mutex> lock(m_);
    status_.width = in.width; status_.height = in.height; status_.out_width = c.out_width; status_.out_height = c.out_height;
    status_.hdr = in.hdr; status_.inverted = inverted; status_.near_z = near_z;
    status_.rt_ms = t.rt; status_.rr_ms = t.denoise; status_.total_ms = t.total;
    status_.vram_used = used; status_.vram_budget = governor_.budget_mb; status_.own_vram = double(renderer_.memory()) / 1048576;
    status_.gi_step = governor_.step; status_.speed_step = speed_.step; status_.vehicles = scene.vehicles; status_.lights = scene.lights;
    status_.rr = reconstruct ? rr_.status : p.denoiser == 1 || (p.denoiser == 0 && !slow_rr_) ? "Built-in clean-up, because Ray Reconstruction can't run. " + rr_.status : "Built-in clean-up"; status_.mv_x = int(sx_); status_.mv_y = int(sy_); status_.camera_lag = lag_known_ || stored_ ? lag_ : -1; status_.sun = sun_;
    status_.entry_feature = unsigned(std::max(c.feature, 0)); status_.frames = renderer_.frame();
    status_.calibration = !lag_known_ ? (stored_ ? "From the last session, checking" : "Drive a little: measuring motion and camera") : sun_ < 0 ? "Motion confirmed, looking for the sun's side (needs daylight and slopes or walls)" : "Confirmed";
    status_.buffers = std::string(b.normal && !b.judging ? "Normals from the game" : "Normals from depth") + (b.albedo ? ", albedo from the game" : ", albedo estimated") + (b.material ? ", roughness from the game" : ", roughness estimated");
    if (warm_ < 2) { ++warm_; if (!view) out = nullptr; }   // nothing is known in the first picture, and it would be far too bright
    output_ = out;
    return out;
}

// One line a minute with what a report about stutter or a low frame rate needs.
void Frame::note_times(double now, double since, const Renderer::Times& t) {
    auto& m = minute_;
    if (since < 1) { ++m.n; m.sum += since; m.worst = std::max(m.worst, since); if (m.sum > 0 && since > 2.5 * m.sum / m.n && since > 0.025) ++m.hitches; }
    m.rays += t.rt; m.worst_rays = std::max(m.worst_rays, t.rt); m.rr += t.denoise;
    m.scene += t.scene; m.direct += t.direct; m.light += t.light;
    if (m.at <= 0) m.at = now;
    if (now - m.at < 60 || !m.n) return;
    info("the last minute: %.0f fps, longest picture %.0f ms, %d stutter(s); rays %.1f ms (longest %.1f): shapes %.1f, shadows and reflections %.1f, indirect light %.1f; clean-up %.1f ms, savings step %d, %ux%u%s",
         m.n / m.sum, m.worst * 1000, m.hitches, m.rays / m.n, m.worst_rays, m.scene / m.n, m.direct / m.n, m.light / m.n, m.rr / m.n, speed_.step, status().width, status().height, roofed_ > 0 ? ", under a roof" : "");
    m = {}; m.at = now;
}

// A packet that isn't here yet is worth a moment. After that the camera goes on as it moved, instead of a frame without ray tracing.
bool Frame::camera_packet(unsigned use, unsigned& newest, ScenePacket& out) {
    if (use > newest && late_ < 3 && link::wait_for(use, 1.5)) newest = std::max(newest, use);
    if (link::packet_number(use, out)) late_ = 0;
    else {
        ++late_; ++missed_;
        ScenePacket a, b;
        unsigned k = 1;
        while (k <= 4 && !(use >= k && link::packet_number(use - k, b))) ++k;
        if (k > 4) return link::packet(0, out);
        out = use > k && link::packet_number(use - k - 1, a) ? carry_on(a, b, float(k)) : b;
    }
    const double now = seconds();
    if (now - late_from_ > 60) {
        if (missed_ > 0) info("%d camera packet(s) came late or not at all in the last minute", missed_);
        late_from_ = now; missed_ = 0;
    }
    return true;
}

// Checks every assumption against what the GPU really saw, a few frames later.
void Frame::learn(const FrameInputs&) {
    static ProbeData d;
    if (!renderer_.read_probe(d)) return;
    const Seen s = seen_[d.frame % 16];
    if (s.frame != d.frame) return;
    if (s.judged) buffers::judge(s.judged, d.samples, d.candidates, s.cam);

    std::array<Camera, 4> cams;
    int have = 0;
    for (; have < 4; ++have) {
        ScenePacket p;
        if (s.newest < unsigned(have) || !link::packet_number(s.newest - unsigned(have), p)) break;
        cams[size_t(have)] = p.cam;
        cams[size_t(have)].tan_y = s.cam.tan_y; cams[size_t(have)].tan_x = s.cam.tan_x;
    }
    const MotionResult m = solve_motion(d.samples, cams, have, s.map, float(s.w), float(s.h));
    if (m.ok) {
        for (int& v : lag_votes_) v = v * 15 / 16;
        for (int& v : sign_votes_) v = v * 15 / 16;
        lag_votes_[std::clamp(m.convention.camera_lag, 0, 3)] += 16;
        // The samples already carry the signs in use, so what is measured comes on top of them.
        const float sx = m.convention.sx * s.sx, sy = m.convention.sy * s.sy;
        sign_votes_[(sx < 0 ? 1 : 0) + (sy < 0 ? 2 : 0)] += 16;
        const int lag = int(std::max_element(lag_votes_, lag_votes_ + 4) - lag_votes_), sign = int(std::max_element(sign_votes_, sign_votes_ + 4) - sign_votes_);
        const float nx = sign & 1 ? -1.f : 1.f, ny = sign & 2 ? -1.f : 1.f;
        if (lag_votes_[lag] > 100 && sign_votes_[sign] > 100) {
            const bool changed = !lag_known_ || lag != lag_ || nx != sx_ || ny != sy_;
            if (changed) {
                if (lag_known_ || stored_) { if (lag != lag_ || nx != sx_ || ny != sy_) reset_ = true; }
                lag_known_ = true; lag_ = lag; sx_ = nx; sy_ = ny;
                info("motion vectors measured: sign %+.0f %+.0f on DLSS's own scale, camera %d packet(s) old, error %.2f px (next best %.2f px)", double(nx), double(ny), lag, double(m.error_px), double(m.runner_up_px));
                save_calibration();
            }
        }
        DepthMap fitted;
        if (lag_known_ && fit_depth(d.samples, s.cam, s.prev, {m.convention.sx, m.convention.sy, 0}, float(s.w), float(s.h), fitted)) {
            wrong_depth_.push_back(fitted.a / s.map.a);
            if (wrong_depth_.size() == 60) {
                const float r = median(wrong_depth_);
                static bool said = false;
                if (r > 0.85f && r < 1.18f) { if (!said) info("depth confirmed from parallax: %s, near plane %.3f m", s.map.inverted() ? "reversed" : "standard", double(1 / (s.map.a + s.map.b))); said = true; }
                else if (!said) { said = true; fail("depth doesn't fit: parallax gives %.2f times the expected value. Distances and rays will be off; please report this log", double(r)); }
                wrong_depth_.clear();
            }
        }
    }
    { std::lock_guard<std::mutex> lock(m_); if (m.ok) status_.mv_error = m.error_px; }

    if (s.sun && lag_known_) {
        sun_solver_.add(d.samples, s.az, s.el);
        const double now = seconds();
        if (now - sun_check_ > 1) {
            sun_check_ = now;
            const int k = sun_solver_.best(s.az, s.el);
            if (k >= 0 && k != sun_ && (sun_ < 0 || dot(SunSolver::direction(s.az, s.el, k), SunSolver::direction(s.az, s.el, sun_)) < 0.9976f)) {
                sun_ = k;
                info("sun direction confirmed by the lit side of the scenery: convention %d, correlation %.2f", k, sun_solver_.correlation(k));
                save_calibration();
            }
        }
    }
}

}  // namespace brt
