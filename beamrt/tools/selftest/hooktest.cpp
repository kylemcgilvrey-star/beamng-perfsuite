// The whole chain without the game: a stand-in NGX (fake_nvngx.cpp, loaded as _nvngx.dll), BeamRT's real hook, frame logic
// and ray tracing. Usage: beamrt_hooktest [--warp]. Exit code 0 when everything holds.
#include "harness.hpp"
#include "../../src/addon/frame.h"
#include "../../src/addon/link.h"
#include "../../src/addon/log.hpp"
#include <nvsdk_ngx_defs.h>
#include <nvsdk_ngx_params.h>

struct Counters { int sr, rr, rr_created, released, bad; char why[200]; bool refuse_rr; unsigned model, model_ultra, model_fast; bool refuse_model; };
using Create = NVSDK_NGX_Result(NVSDK_CONV*)(ID3D12GraphicsCommandList*, NVSDK_NGX_Feature, NVSDK_NGX_Parameter*, NVSDK_NGX_Handle**);
using Evaluate = NVSDK_NGX_Result(NVSDK_CONV*)(ID3D12GraphicsCommandList*, const NVSDK_NGX_Handle*, const NVSDK_NGX_Parameter*, void*);

// Another mod that hooked NGX first, the way the winmm.dll in Zip's downloads for RTX 20 to 40 cards does: a two-byte jump at the start of
// the function to a long jump just in front of it.
static Create g_real_create;
static Evaluate g_real_evaluate;
static int g_other_creates, g_other_evaluates;
static NVSDK_NGX_Result NVSDK_CONV other_create(ID3D12GraphicsCommandList* l, NVSDK_NGX_Feature f, NVSDK_NGX_Parameter* p, NVSDK_NGX_Handle** o) { ++g_other_creates; return g_real_create(l, f, p, o); }
static NVSDK_NGX_Result NVSDK_CONV other_evaluate(ID3D12GraphicsCommandList* l, const NVSDK_NGX_Handle* h, const NVSDK_NGX_Parameter* p, void* c) { ++g_other_evaluates; return g_real_evaluate(l, h, p, c); }
static bool short_jump(void* function, const void* to) {
    auto* p = static_cast<uint8_t*>(function);
    for (int i = 1; i <= 14; ++i) if (p[-i] != 0xCC && p[-i] != 0x90) return false;   // no room
    DWORD was = 0;
    if (!VirtualProtect(p - 14, 16, PAGE_EXECUTE_READWRITE, &was)) return false;
    const uint8_t code[6] = {0xFF, 0x25, 0, 0, 0, 0};
    std::memcpy(p - 14, code, 6);
    std::memcpy(p - 8, &to, 8);
    p[0] = 0xEB;
    p[1] = 0xF0;   // 16 back from the next instruction
    VirtualProtect(p - 14, 16, was, &was);
    return FlushInstructionCache(GetCurrentProcess(), p - 14, 16) != 0;
}

static std::string packet(int n, const Game& g, const Camera& c, int flags) {
    char b[2000];
    int at = std::snprintf(b, sizeof(b), "BRT1 %d %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g 0.1 4000 2.5 0.7 1 %d ", n, double(c.pos.x), double(c.pos.y), double(c.pos.z),
        double(c.right.x), double(c.right.y), double(c.right.z), double(c.up.x), double(c.up.y), double(c.up.z), double(c.fwd.x), double(c.fwd.y), double(c.fwd.z), 2 * std::atan(double(c.tan_y)), flags);
    at += std::snprintf(b + at, sizeof(b) - size_t(at), "%d", g.packet.vehicles);
    for (int i = 0; i < g.packet.vehicles; ++i) {
        const Vehicle& v = g.packet.vehicle[i];
        at += std::snprintf(b + at, sizeof(b) - size_t(at), " %d %g %g %g 1 0 0 0 1 0 %g %g %g", v.id, double(v.centre.x), double(v.centre.y), double(v.centre.z), double(v.half.x), double(v.half.y), double(v.half.z));
    }
    std::snprintf(b + at, sizeof(b) - size_t(at), " 0");
    return b;
}

int main(int argc, char** argv) {
    bool warp = false;
    for (int i = 1; i < argc; ++i) warp = warp || !std::strcmp(argv[i], "--warp");
    wchar_t temp[MAX_PATH];
    GetTempPathW(MAX_PATH, temp);
    const std::wstring dir = std::wstring(temp) + L"beamrt_hooktest\\";
    CreateDirectoryW(dir.c_str(), nullptr);
    CreateDirectoryW((dir + L"BeamRT").c_str(), nullptr);
    for (const wchar_t* f : {L"active.json", L"settings.json", L"starting.flag", L"calibration.json"}) DeleteFileW((dir + L"BeamRT\\" + f).c_str());
    pfs::write_file(dir + L"BeamRT\\calibration.json", "{\"mvX\":1,\"mvY\":1,\"cameraLag\":0,\"sun\":0}");   // the sun is known, the rest is wrong on purpose
    pfs::write_file(dir + L"BeamRT\\active.json", "{\"name\":\"Quality\",\"giScale\":2,\"giStrength\":0.9}");   // as 0.1.0 left it
    Log::get().open(dir + L"beamrt.log");
    open_device(warp);

    const HMODULE ngx_dll = LoadLibraryW(L"_nvngx.dll");
    if (!ngx_dll) { std::printf("FAIL _nvngx.dll (the stand-in) isn't next to the test\n"); return 2; }
    const auto fn = [&](const char* n) { return reinterpret_cast<void*>(GetProcAddress(ngx_dll, n)); };
    auto& count = *reinterpret_cast<Counters* (*)()>(fn("Fake_Counters"))();
    const auto create = reinterpret_cast<Create>(fn("NVSDK_NGX_D3D12_CreateFeature"));
    const auto evaluate = reinterpret_cast<Evaluate>(fn("NVSDK_NGX_D3D12_EvaluateFeature"));
    NVSDK_NGX_Parameter* params = nullptr;
    reinterpret_cast<NVSDK_NGX_Result (*)(NVSDK_NGX_Parameter**)>(fn("NVSDK_NGX_D3D12_AllocateParameters"))(&params);

    Frame& f = Frame::get();
    f.start(dir);
    check(f.preset().gi_scale == 2 && f.preset().gi_dark_rays == 2 && f.preset().gi_strength == 0.9f, "settings of an older version keep the user's values and get the new sampling");
    check(f.settings().dlss_model == 0, "nothing about DLSS changes until it is asked for");
    { Settings s = f.settings(); s.dlss_model = 1; f.set_settings(s); ngx::set_model(ngx::DlssModel::dlss45); }
    f.set_queue(queue);
    ngx::set_handler(&Frame::on_upscale);
    g_real_create = reinterpret_cast<Create>(fn("Fake_CreateFeature"));
    g_real_evaluate = reinterpret_cast<Evaluate>(fn("Fake_EvaluateFeature"));
    check(short_jump(fn("NVSDK_NGX_D3D12_CreateFeature"), reinterpret_cast<const void*>(&other_create)) &&
          short_jump(fn("NVSDK_NGX_D3D12_EvaluateFeature"), reinterpret_cast<const void*>(&other_evaluate)), "another mod hooks NGX with a short jump first");
    check(ngx::poll() && !ngx::failed(), "NGX is hooked behind the other mod's short jump");

    params->Set("Width", unsigned(Game::W)); params->Set("Height", unsigned(Game::H)); params->Set("OutWidth", unsigned(Game::W)); params->Set("OutHeight", unsigned(Game::H));
    params->Set("DLSS.Feature.Create.Flags", 1 | 2 | 8);
    NVSDK_NGX_Handle *sr = nullptr, *second = nullptr;
    params->Set("DLSS.Hint.Render.Preset.Quality", 5u);   // the game's own wish
    create(list, NVSDK_NGX_Feature_SuperSampling, params, &sr);
    unsigned wish = 0;
    params->Get("DLSS.Hint.Render.Preset.Quality", &wish);
    check(count.model == 11 && count.model_ultra == 12 && count.model_fast == 13 && wish == 5, "the upscaler starts with NVIDIA's model for each mode (K, M for Performance, L for Ultra Performance) and the game's parameters are put back", count.model, 11);
    count.refuse_model = true;
    NVSDK_NGX_Handle* other = nullptr;
    params->Set("DLSS.Hint.Render.Preset.Quality", 0u);
    check(NVSDK_NGX_SUCCEED(create(list, NVSDK_NGX_Feature_SuperSampling, params, &other)) && other && ngx::upscaler().asked == 0, "a DLSS that refuses the model still starts");
    count.refuse_model = false;
    create(list, NVSDK_NGX_Feature_Reserved16, params, &second);
    submit();

    Game g;
    g.sign = -1;   // a game whose vectors point the other way
    ID3D12Resource* output = target(Game::W, Game::H, DXGI_FORMAT_R16G16B16A16_FLOAT);
    int n = 100, flags = 0, lose = 0;
    bool sending = true, restored = true;
    float t = 0;
    // One frame. The packet of the next frame's camera arrives before this frame is drawn: the mod runs ahead of the renderer.
    const auto pose = [&](Game& x, float at) { x.look(0.1f * std::sin(at * 0.5f), {0.6f * std::sin(at), -2 + 0.4f * std::sin(at * 0.7f), 1.6f + 0.05f * std::sin(at * 1.3f)}); };
    Image shown;
    const auto frame = [&](bool look = false, bool twice = false) {
        const float dt = 0.12f;
        pose(g, t + dt); const Camera ahead = g.cam;
        pose(g, t);
        t += dt;
        g.draw();
        if (sending) { ++n; if (lose > 0) --lose; else link::feed(packet(n, g, ahead, flags).c_str()); }
        params->Set("Color", g.colour); params->Set("Depth", g.depth); params->Set("MotionVectors", g.motion); params->Set("Output", output);
        params->Set("MV.Scale.X", 1.f); params->Set("MV.Scale.Y", 1.f); params->Set("Jitter.Offset.X", g.jx); params->Set("Jitter.Offset.Y", g.jy); params->Set("Reset", 0);
        evaluate(list, sr, params, nullptr);
        if (twice) evaluate(list, second, params, nullptr);
        ID3D12Resource* left = nullptr;
        params->Get("Color", &left);
        restored = restored && left == g.colour;
        if (look) { barrier(output, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, kSrv); shown = read(output); barrier(output, kSrv, D3D12_RESOURCE_STATE_UNORDERED_ACCESS); }
        else submit();
        g.next();
        f.present();
    };
    const auto difference = [&]() {   // between what the upscaler got and the game's own picture
        double d = 0;
        frame(true);
        barrier(g.colour, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, kSrv);
        const Image own = read(g.colour);
        barrier(g.colour, kSrv, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        for (size_t i = 0; i < own.px.size(); ++i) d = std::max(d, double(std::fabs(own.px[i] - shown.px[i])));
        return d;
    };

    sending = false;
    check(difference() == 0, "without the game mod the upscaler gets the game's own picture");
    check(f.status().state == "Waiting", "and the overlay says what is missing");
    sending = true;
    for (int i = 0; i < 40; ++i) frame();
    Status s = f.status();
    std::printf("state: %s %s, RR: %s\n", s.state.c_str(), s.error.c_str(), s.rr.c_str());
    check(s.drawing && s.state == "Ray tracing", "ray tracing runs in front of the upscaler");
    check(s.mv_x == -1 && s.mv_y == -1 && s.camera_lag == 1, "wrong stored conventions are corrected while driving: camera packets early", s.camera_lag, 1);
    check(count.rr_created == 1 && count.rr > 20, "Ray Reconstruction is created once and runs every frame", count.rr, 20);
    check(count.bad == 0, count.bad ? count.why : "and gets everything the integration guide asks for", count.bad, 0);
    const double drawn = difference();
    check(drawn > 0.05, "the upscaler gets the ray traced picture: largest change", drawn, 0.05);
    check(restored, "the game's parameters are put back after each evaluation");
    const int before = count.rr;
    frame(false, true);
    check(count.rr == before + 1, "a second NVIDIA pass on the same picture doesn't trace again", count.rr - before, 1);

    // Camera packets that come late or never: ray tracing goes on, with the camera where it would be
    lose = 1;
    const double lost = difference();
    lose = 2;
    frame(); const double lost2 = difference();
    check(lost > 0.05 && lost2 > 0.05 && f.status().state == "Ray tracing", "a lost camera packet doesn't switch ray tracing off for a frame: change", std::min(lost, lost2), 0.05);
    for (int i = 0; i < 12; ++i) frame();
    check(f.status().camera_lag == 1, "and the count of packets is right afterwards", f.status().camera_lag, 1);

    // The F3 menu
    const auto ask = [&](const char* j) { link::post_request(j); frame(); };
    ask("{\"seq\":\"7\",\"set\":{\"giDarkRays\":99,\"giStrength\":1.25,\"dlssModel\":4,\"overlayKey\":1,\"safeKey\":120,\"preset\":\"..\\\\x\",\"debugView\":3}}");
    check(f.preset().gi_dark_rays == 16 && f.preset().gi_strength == 1.25f && f.preset().name == "Quality" && f.settings().overlay_key == 0x2D && f.settings().safe_key == 120 && f.debug_view == 3, "requests from the F3 menu are applied within limits");
    json_lite::Value st;
    check(json_lite::parse("{" + f.menu_status() + "}", st) && st["menuSeq"].as_string("") == "7" && st["settings"]["giDarkRays"].as_number(0) == 16 && st["options"]["dlssModel"].as_number(0) == 4 && st["dlss"]["running"].as_bool(false), "and reported back");
    ask("{\"seq\":\"7\",\"set\":{\"giDarkRays\":2}}");
    check(f.preset().gi_dark_rays == 16, "the same request counts once");
    create(list, NVSDK_NGX_Feature_SuperSampling, params, &other);
    check(count.model == 11 && ngx::upscaler().asked == 4, "another model is used from the next start of DLSS", count.model, 11);
    ask("{\"seq\":\"8\",\"set\":{\"debugView\":0,\"dlssModel\":1}}");
    std::string saved;
    check(pfs::read_file(dir + L"BeamRT\\settings.json", saved) && saved.find("\"dlssModel\": 1") != std::string::npos, "the model is saved");

    f.safe_mode(true);
    check(difference() == 0, "safe mode: the game's own picture at once");
    f.safe_mode(false);
    for (int i = 0; i < 3; ++i) frame();
    check(f.status().drawing, "and back on");
    check(f.status().own_vram > 1, "it uses video memory", f.status().own_vram, 1);
    f.safe_mode(true);
    for (int i = 0; i < 620; ++i) frame();
    check(f.status().own_vram == 0, "after a while off the video memory is given back", f.status().own_vram, 0);
    f.safe_mode(false);
    for (int i = 0; i < 6; ++i) frame();
    check(f.status().drawing && difference() > 0.05 && f.status().own_vram > 1, "and taken again when it's back on");
    flags = 4;
    frame();
    check(difference() == 0 && f.status().state == "Off", "multiplayer switches it off");
    flags = 8;
    frame();
    check(difference() == 0 && f.status().state == "Off" && f.status().error.find("Split screen") == 0, "split screen: ray tracing rests and says why");
    flags = 0;
    Preset p = f.preset();
    p.denoiser = 2;
    f.set_preset(p);
    const int rr_before = count.rr;
    for (int i = 0; i < 3; ++i) frame();
    check(count.rr == rr_before && f.status().drawing && difference() > 0.05 && f.status().rr == "Built-in clean-up", "the built-in clean-up draws without Ray Reconstruction", difference(), 0.05);
    p.denoiser = 1;
    f.set_preset(p);
    for (int i = 0; i < 2; ++i) frame();
    check(count.rr > rr_before && f.status().drawing, "and back to Ray Reconstruction");

    // A driver without Ray Reconstruction
    f.device_lost_or_gone(true);
    count.refuse_rr = true;
    for (int i = 0; i < 6; ++i) frame();
    s = f.status();
    check(s.drawing && difference() > 0.05, "Ray Reconstruction missing: the built-in clean-up takes over", difference(), 0.05);
    check(s.rr.find("Built-in") == 0 && s.rr.find("driver") != std::string::npos, "and the overlay names the driver");
    check(pfs::write_time(dir + L"BeamRT\\calibration.json") != 0 && pfs::write_time(dir + L"beamrt.log") != 0, "calibration and log are on disk");
    f.device_lost_or_gone(true);
    check(count.released >= 1, "NGX features are released");
    check(g_other_creates > 0 && g_other_evaluates > 0, "the other mod still gets its calls");
    ngx::shutdown();
    check(SUCCEEDED(dev->GetDeviceRemovedReason()), "the device is still alive");
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
