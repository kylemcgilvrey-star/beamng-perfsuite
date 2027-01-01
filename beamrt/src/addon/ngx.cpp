#include "../rt/d3d_calls.h"
#include "log.hpp"
#include "ngx.h"
#include "parts.hpp"
#include <MinHook.h>
#include <nvsdk_ngx.h>
#include <nvsdk_ngx_defs.h>
#include <nvsdk_ngx_helpers_dlssd.h>
#include <nvsdk_ngx_params.h>
#include <atomic>
#include <mutex>

namespace brt::ngx {
namespace {

using PfnCreate = NVSDK_NGX_Result(NVSDK_CONV*)(ID3D12GraphicsCommandList*, NVSDK_NGX_Feature, NVSDK_NGX_Parameter*, NVSDK_NGX_Handle**);
using PfnEvaluate = NVSDK_NGX_Result(NVSDK_CONV*)(ID3D12GraphicsCommandList*, const NVSDK_NGX_Handle*, const NVSDK_NGX_Parameter*, PFN_NVSDK_NGX_ProgressCallback);
using PfnAllocate = NVSDK_NGX_Result(NVSDK_CONV*)(NVSDK_NGX_Parameter**);
using PfnDestroy = NVSDK_NGX_Result(NVSDK_CONV*)(NVSDK_NGX_Parameter*);
using PfnRelease = NVSDK_NGX_Result(NVSDK_CONV*)(NVSDK_NGX_Handle*);

PfnCreate g_create = nullptr;
PfnEvaluate g_evaluate = nullptr;
PfnAllocate g_allocate = nullptr;
PfnDestroy g_destroy = nullptr;
PfnRelease g_release = nullptr;
void *g_create_at = nullptr, *g_evaluate_at = nullptr;
std::atomic<bool> g_hooked{false}, g_behind_warp{false}, g_failed{false};
std::atomic<Handler> g_handler{nullptr};
std::atomic<double> g_fg{0};
std::string g_order = "NGX not loaded yet";
std::mutex g_order_mutex;
std::recursive_mutex g_mutex;   // around the handler: two threads must not record with the same buffers

struct Slot { const void* handle = nullptr; int feature = -1, flags = -1; unsigned w = 0, h = 0, ow = 0, oh = 0; };
Slot g_slots[64];
std::mutex g_slots_mutex;

Slot find(const void* h) {
    std::lock_guard<std::mutex> lock(g_slots_mutex);
    for (const auto& s : g_slots) if (s.handle == h) return s;
    return {};
}
void remember(const Slot& n) {
    std::lock_guard<std::mutex> lock(g_slots_mutex);
    for (auto& s : g_slots) if (!s.handle || s.handle == n.handle) { s = n; return; }
    g_slots[(reinterpret_cast<uintptr_t>(n.handle) >> 4) % 64] = n;
}

template <class T> bool get(const NVSDK_NGX_Parameter* p, const char* name, T* out) { return NVSDK_NGX_SUCCEED(p->Get(name, out)); }

std::atomic<int> g_model{int(DlssModel::automatic)};
std::mutex g_upscaler_mutex;
Upscaler g_upscaler;

// i: as in create_upscaler: DLAA, Ultra Quality, Quality, Balanced, Performance, Ultra Performance.
unsigned hint(DlssModel m, int i) {
    switch (m) {
    // NVIDIA's own choice per mode (nvsdk_ngx_defs.h). M everywhere cost frame rate at Quality and DLAA, where K is the default.
    case DlssModel::dlss45: return i == 5 ? NVSDK_NGX_DLSS_Hint_Render_Preset_L : i == 4 ? NVSDK_NGX_DLSS_Hint_Render_Preset_M : NVSDK_NGX_DLSS_Hint_Render_Preset_K;
    case DlssModel::m: return NVSDK_NGX_DLSS_Hint_Render_Preset_M;
    case DlssModel::l: return NVSDK_NGX_DLSS_Hint_Render_Preset_L;
    case DlssModel::k: return NVSDK_NGX_DLSS_Hint_Render_Preset_K;
    default: return NVSDK_NGX_DLSS_Hint_Render_Preset_Default;
    }
}

NVSDK_NGX_Result create_upscaler(ID3D12GraphicsCommandList* list, NVSDK_NGX_Parameter* p, NVSDK_NGX_Handle** out) {
    static const char* const names[] = {NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_DLAA, NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_UltraQuality, NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_Quality,
        NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_Balanced, NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_Performance, NVSDK_NGX_Parameter_DLSS_Hint_Render_Preset_UltraPerformance};
    DlssModel m = DlssModel(g_model.load());
    NVSDK_NGX_Result r;
    if (m == DlssModel::automatic) r = g_create(list, NVSDK_NGX_Feature_SuperSampling, p, out);
    else {
        unsigned was[6] = {};
        for (int i = 0; i < 6; ++i) { if (!get(p, names[i], &was[i])) was[i] = 0; p->Set(names[i], hint(m, i)); }
        r = g_create(list, NVSDK_NGX_Feature_SuperSampling, p, out);
        for (int i = 0; i < 6; ++i) p->Set(names[i], was[i]);   // whoever owns the parameters finds them as they were
        if (NVSDK_NGX_FAILED(r)) {
            warn("DLSS didn't start with the chosen model (0x%08x): starting it with its own", unsigned(r));
            r = g_create(list, NVSDK_NGX_Feature_SuperSampling, p, out);
            m = DlssModel::automatic;
        }
    }
    if (NVSDK_NGX_FAILED(r)) return r;
    Upscaler u;
    u.asked = int(m);
    wchar_t path[MAX_PATH] = {};
    if (const HMODULE d = GetModuleHandleW(L"nvngx_dlss.dll")) GetModuleFileNameW(d, path, MAX_PATH);
    if (path[0]) u.version = file_version(path);
    unsigned a = 0, b = 0;
    u.old = std::sscanf(u.version.c_str(), "%u.%u", &a, &b) == 2 && (a < 310 || (a == 310 && b < 5));   // M and L came with 310.5
    static const char* const said[] = {"its own choice", "DLSS 4.5 (K, M for Performance, L for Ultra Performance)", "M", "L", "K"};
    info("DLSS upscaler: model asked for: %s, nvngx_dlss.dll %s", said[int(m)], u.version.empty() ? "not loaded as a file of its own" : u.version.c_str());
    if (u.old && m != DlssModel::automatic && m != DlssModel::k) warn("this nvngx_dlss.dll is older than 310.5, the first one with the DLSS 4.5 models");
    std::lock_guard<std::mutex> lock(g_upscaler_mutex);
    g_upscaler = u;
    return r;
}

NVSDK_NGX_Result NVSDK_CONV hk_create(ID3D12GraphicsCommandList* list, NVSDK_NGX_Feature feature, NVSDK_NGX_Parameter* params, NVSDK_NGX_Handle** out) {
    const NVSDK_NGX_Result r = feature == NVSDK_NGX_Feature_SuperSampling && params ? create_upscaler(list, params, out) : g_create(list, feature, params, out);
    if (NVSDK_NGX_SUCCEED(r) && out && *out && params) {
        Slot s{*out, int(feature)};
        get(params, NVSDK_NGX_Parameter_Width, &s.w); get(params, NVSDK_NGX_Parameter_Height, &s.h);
        get(params, NVSDK_NGX_Parameter_OutWidth, &s.ow); get(params, NVSDK_NGX_Parameter_OutHeight, &s.oh);
        if (!get(params, NVSDK_NGX_Parameter_DLSS_Feature_Create_Flags, &s.flags)) s.flags = -1;
        remember(s);
        info("NGX feature %d created: %ux%u to %ux%u, flags 0x%x", int(feature), s.w, s.h, s.ow, s.oh, unsigned(s.flags));
    }
    return r;
}

ID3D12Resource* before(ID3D12GraphicsCommandList* list, const NVSDK_NGX_Handle* handle, const NVSDK_NGX_Parameter* params, ID3D12Resource*& color) {
    const Handler h = g_handler.load();
    if (!h || !list || !handle || !params) return nullptr;
    const Slot s = find(handle);
    if (s.feature == NVSDK_NGX_Feature_FrameGeneration) {
        unsigned on = 1;
        if (!get(params, "DLSSG.EnableInterp", &on)) on = 1;
        if (on) g_fg = seconds();
        return nullptr;
    }
    if (s.feature == NVSDK_NGX_Feature_Reserved15 || s.feature == NVSDK_NGX_Feature_DeepDVC) return nullptr;   // Latewarp, a colour filter
    Call c;
    c.list = list; c.handle = handle; c.params = params; c.feature = s.feature; c.flags = s.flags;
    c.width = s.w; c.height = s.h; c.out_width = s.ow; c.out_height = s.oh;
    if (!get(params, NVSDK_NGX_Parameter_Color, &c.color)) c.color = nullptr;
    if (!get(params, NVSDK_NGX_Parameter_Depth, &c.depth)) c.depth = nullptr;
    if (!get(params, NVSDK_NGX_Parameter_MotionVectors, &c.motion)) c.motion = nullptr;
    if (!c.color) return nullptr;
    color = c.color;
    try { return h(c); } catch (const std::exception& e) { fail("in the frame: %s", e.what()); set_handler(nullptr); return nullptr; }
}

NVSDK_NGX_Result NVSDK_CONV hk_evaluate(ID3D12GraphicsCommandList* list, const NVSDK_NGX_Handle* handle, const NVSDK_NGX_Parameter* params, PFN_NVSDK_NGX_ProgressCallback cb) {
    std::lock_guard<std::recursive_mutex> lock(g_mutex);
    ID3D12Resource* color = nullptr;
    ID3D12Resource* ours = before(list, handle, params, color);
    if (!ours) return g_evaluate(list, handle, params, cb);
    auto* p = const_cast<NVSDK_NGX_Parameter*>(params);
    p->Set(NVSDK_NGX_Parameter_Color, ours);
    const NVSDK_NGX_Result r = g_evaluate(list, handle, params, cb);
    p->Set(NVSDK_NGX_Parameter_Color, color);   // whoever owns the parameters finds them as they were
    return r;
}

// Where a jump at the start of a function leads: somebody hooked it before.
std::wstring detour_owner(void* f, HMODULE own, void** end) {
    auto* p = static_cast<const uint8_t*>(f);
    for (int i = 0; i < 6; ++i) {
        const uint8_t* to = nullptr;
        *end = const_cast<uint8_t*>(p);
        if (p[0] == 0xE9) { int32_t d; std::memcpy(&d, p + 1, 4); to = p + 5 + d; }
        else if (p[0] == 0xEB) to = p + 2 + static_cast<int8_t>(p[1]);
        else if (p[0] == 0x48 && p[1] == 0xB8 && p[10] == 0xFF && p[11] == 0xE0) std::memcpy(&to, p + 2, 8);
        else if (p[0] == 0xFF && p[1] == 0x25) { int32_t d; std::memcpy(&d, p + 2, 4); std::memcpy(&to, p + 6 + d, 8); }
        else break;
        MEMORY_BASIC_INFORMATION m;
        if (!VirtualQuery(to, &m, sizeof(m)) || m.State != MEM_COMMIT || (m.Protect & (PAGE_NOACCESS | PAGE_GUARD))) break;
        p = to;
        *end = const_cast<uint8_t*>(p);
        HMODULE mod = nullptr;
        if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, reinterpret_cast<LPCWSTR>(p), &mod) && mod != own) {
            wchar_t path[MAX_PATH] = {};
            GetModuleFileNameW(mod, path, MAX_PATH);
            const std::wstring s = path;
            return s.substr(s.find_last_of(L"\\/") + 1);
        }
    }
    return p == f ? L"" : L"unknown code";
}

// The winmm.dll in Zip's downloads for RTX 20 to 40 hooks NGX with a two-byte jump, which MinHook can't move. Then the function that jump
// leads to is hooked instead: the call goes through the other mod, through BeamRT and on to NGX.
MH_STATUS hook(void*& at, void* end, void* ours, void** original) {
    MH_STATUS s = MH_CreateHook(at, ours, original);
    if (s == MH_ERROR_UNSUPPORTED_FUNCTION && end != at) { at = end; s = MH_CreateHook(at, ours, original); }
    return s;
}

}  // namespace

unsigned Call::get(const char* n, unsigned f) const { unsigned v = 0; return ngx::get(params, n, &v) ? v : f; }
int Call::geti(const char* n, int f) const { int v = 0; return ngx::get(params, n, &v) ? v : f; }
float Call::getf(const char* n, float f) const { float v = 0; return ngx::get(params, n, &v) ? v : f; }

void set_handler(Handler h) { g_handler = h; }
void set_model(DlssModel m) { g_model = int(m); }
Upscaler upscaler() { std::lock_guard<std::mutex> lock(g_upscaler_mutex); return g_upscaler; }
bool hooked() { return g_hooked; }
bool failed() { return g_failed; }
bool behind_warp() { return g_behind_warp; }
double fg_seen() { return g_fg; }
std::string order() { std::lock_guard<std::mutex> lock(g_order_mutex); return g_order; }

bool poll() {
    static bool tried = false;
    if (g_hooked || tried) return g_hooked;
    HMODULE m = GetModuleHandleW(L"_nvngx.dll");
    if (!m) m = GetModuleHandleW(L"nvngx.dll");
    if (!m) return false;
    tried = true;
    const auto at = [&](const char* name) { return reinterpret_cast<void*>(GetProcAddress(m, name)); };
    g_create_at = at("NVSDK_NGX_D3D12_CreateFeature");
    g_evaluate_at = at("NVSDK_NGX_D3D12_EvaluateFeature");
    g_allocate = reinterpret_cast<PfnAllocate>(at("NVSDK_NGX_D3D12_AllocateParameters"));
    g_destroy = reinterpret_cast<PfnDestroy>(at("NVSDK_NGX_D3D12_DestroyParameters"));
    g_release = reinterpret_cast<PfnRelease>(at("NVSDK_NGX_D3D12_ReleaseFeature"));
    if (!g_create_at || !g_evaluate_at || !g_allocate || !g_destroy || !g_release) {
        fail("the driver's NGX core has no Direct3D 12 functions");
        g_failed = true;
        std::lock_guard<std::mutex> lock(g_order_mutex);
        g_order = "the driver's NGX core has no Direct3D 12 functions";
        return false;
    }
    void *create_end = nullptr, *evaluate_end = nullptr;
    detour_owner(g_create_at, m, &create_end);
    const std::wstring owner = detour_owner(g_evaluate_at, m, &evaluate_end);
    std::string text = "BeamRT is first";
    if (!owner.empty()) {
        text = "behind " + utf8(owner);
        std::wstring low = owner;
        for (auto& c : low) c = wchar_t(towlower(c));
        const HMODULE mod = GetModuleHandleW(owner.c_str());
        // Our FrameWarp build skips evaluations marked as internal and says so with this export.
        if (low.find(L"warp") != std::wstring::npos && !(mod && GetProcAddress(mod, "BNGFrameWarpSkipsInternal"))) g_behind_warp = true;
    }
    MH_STATUS s = MH_Initialize();
    if (s == MH_ERROR_ALREADY_INITIALIZED) s = MH_OK;
    if (s == MH_OK) s = hook(g_create_at, create_end, reinterpret_cast<void*>(&hk_create), reinterpret_cast<void**>(&g_create));
    if (s == MH_OK) s = hook(g_evaluate_at, evaluate_end, reinterpret_cast<void*>(&hk_evaluate), reinterpret_cast<void**>(&g_evaluate));
    if (s == MH_OK) s = MH_EnableHook(g_create_at);
    if (s == MH_OK) s = MH_EnableHook(g_evaluate_at);
    if (s != MH_OK) { MH_RemoveHook(g_create_at); MH_RemoveHook(g_evaluate_at); g_failed = true; fail("NGX could not be hooked, %s: %s", text.c_str(), MH_StatusToString(s)); text = std::string("hook failed: ") + MH_StatusToString(s); }
    else { g_hooked = true; info("NGX hooked, %s", text.c_str()); }
    std::lock_guard<std::mutex> lock(g_order_mutex);
    g_order = text;
    return g_hooked;
}

void shutdown() {
    g_handler = nullptr;
    if (!g_hooked) return;
    MH_DisableHook(g_evaluate_at);
    MH_DisableHook(g_create_at);
    g_hooked = false;
}

void RayReconstruction::frame() {
    for (size_t i = 0; i < old_.size();)
        if (--old_[i].frames <= 0) { g_release(old_[i].handle); old_[i] = old_.back(); old_.pop_back(); } else ++i;
}
// The caller makes sure the GPU is idle.
void RayReconstruction::release() {
    if (g_release) {
        for (auto& o : old_) g_release(o.handle);
        if (handle_) g_release(handle_);
    }
    if (params_ && g_destroy) g_destroy(params_);
    old_.clear();
    handle_ = nullptr; params_ = nullptr; w_ = h_ = 0;
    retry();
}

bool RayReconstruction::evaluate(ID3D12GraphicsCommandList* list, const DenoiseInputs& in, float jx, float jy, bool reset, bool inverted, const Camera& cam, float near_z, float frame_ms) {
    if (!hooked()) { status = "NGX isn't loaded"; return false; }
    if (g_behind_warp) { status = "Off: another FrameWarp build loaded before BeamRT and would mistake it for the game's camera"; return false; }
    if (in.width == failed_w_ && in.height == failed_h_) return false;
    if (!params_ && NVSDK_NGX_FAILED(g_allocate(&params_))) { params_ = nullptr; status = "NGX gave no parameters"; return false; }
    params_->Set("BeamRT.Internal", 1u);
    if (!handle_ || w_ != in.width || h_ != in.height || inverted_ != int(inverted)) {
        if (handle_) old_.push_back({handle_, 16});
        handle_ = nullptr;
        NVSDK_NGX_DLSSD_Create_Params c{};
        c.InDenoiseMode = NVSDK_NGX_DLSS_Denoise_Mode_DLUnified;
        c.InRoughnessMode = NVSDK_NGX_DLSS_Roughness_Mode_Packed;
        c.InUseHWDepth = NVSDK_NGX_DLSS_Depth_Type_Linear;
        c.InWidth = c.InTargetWidth = in.width;      // it only denoises: the user's DLSS does the upscaling
        c.InHeight = c.InTargetHeight = in.height;
        c.InPerfQualityValue = NVSDK_NGX_PerfQuality_Value_DLAA;
        c.InFeatureCreateFlags = NVSDK_NGX_DLSS_Feature_Flags_IsHDR | NVSDK_NGX_DLSS_Feature_Flags_MVLowRes | (inverted ? NVSDK_NGX_DLSS_Feature_Flags_DepthInverted : 0);
        const NVSDK_NGX_Result r = NGX_D3D12_CREATE_DLSSD_EXT(list, 1, 1, &handle_, params_, &c);
        if (NVSDK_NGX_FAILED(r) || !handle_) {
            handle_ = nullptr;
            failed_w_ = in.width; failed_h_ = in.height;
            char t[200];
            std::snprintf(t, sizeof(t), "Couldn't start (NGX 0x%08x). %s", unsigned(r),
                          r == NVSDK_NGX_Result_FAIL_OutOfGPUMemory ? "Not enough video memory." : "nvngx_dlssd.dll is missing or the driver is too old: update the NVIDIA driver, or pick the file in the Performance Suite setup (Files, next to BeamRT).");
            status = t;
            fail("Ray Reconstruction %ux%u: %s", in.width, in.height, t);
            return false;
        }
        w_ = in.width; h_ = in.height; inverted_ = inverted; reset = true;
        wchar_t path[MAX_PATH] = {};
        if (const HMODULE d = GetModuleHandleW(L"nvngx_dlssd.dll")) GetModuleFileNameW(d, path, MAX_PATH);
        info("Ray Reconstruction started at %ux%u, preset default, %s", w_, h_, path[0] ? utf8(path).c_str() : "from the driver's own models");
        status = "Running";
    }
    // Row vectors, as Ray Reconstruction wants them: right-handed world, view space x right, y up, z forward.
    const float3 a[3] = {cam.right, cam.up, cam.fwd};
    float* v = world_to_view_;
    for (int i = 0; i < 3; ++i) { v[i] = a[i].x; v[4 + i] = a[i].y; v[8 + i] = a[i].z; v[12 + i] = -dot(cam.pos, a[i]); }
    v[3] = v[7] = v[11] = 0; v[15] = 1;
    const float p[16] = {1 / cam.tan_x, 0, 0, 0, 0, 1 / cam.tan_y, 0, 0, 0, 0, inverted ? 0.f : 1.f, 1, 0, 0, inverted ? near_z : -near_z, 0};
    std::memcpy(view_to_clip_, p, sizeof(p));

    NVSDK_NGX_D3D12_DLSSD_Eval_Params e{};
    e.pInColor = in.noisy; e.pInOutput = in.output; e.pInDepth = in.linear_depth; e.pInMotionVectors = in.motion;
    e.pInDiffuseAlbedo = in.diffuse_albedo; e.pInSpecularAlbedo = in.specular_albedo; e.pInNormals = in.normal_roughness; e.pInRoughness = nullptr;
    e.pInSpecularHitDistance = in.hit_distance;
    e.InJitterOffsetX = jx; e.InJitterOffsetY = jy;
    e.InRenderSubrectDimensions = {in.width, in.height};
    e.InReset = reset; e.InMVScaleX = e.InMVScaleY = 1;
    e.InFrameTimeDeltaInMsec = frame_ms;
    e.pInWorldToViewMatrix = world_to_view_; e.pInViewToClipMatrix = view_to_clip_;
    const NVSDK_NGX_Result r = NGX_D3D12_EVALUATE_DLSSD_EXT(list, handle_, params_, &e);
    if (NVSDK_NGX_FAILED(r)) {
        failed_w_ = in.width; failed_h_ = in.height;
        old_.push_back({handle_, 16});
        handle_ = nullptr;
        char t[120];
        std::snprintf(t, sizeof(t), "Stopped: NGX error 0x%08x", unsigned(r));
        status = t;
        fail("Ray Reconstruction: %s", t);
        return false;
    }
    return true;
}

}  // namespace brt::ngx

// NVIDIA's helper functions call these. They normally come from its static library, which would start a second NGX context;
// here they lead to the one the game already has, behind our own hook.
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_D3D12_CreateFeature(ID3D12GraphicsCommandList* l, NVSDK_NGX_Feature f, NVSDK_NGX_Parameter* p, NVSDK_NGX_Handle** h) { return brt::ngx::g_create(l, f, p, h); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_D3D12_EvaluateFeature_C(ID3D12GraphicsCommandList* l, const NVSDK_NGX_Handle* h, const NVSDK_NGX_Parameter* p, PFN_NVSDK_NGX_ProgressCallback_C) { return brt::ngx::g_evaluate(l, h, p, nullptr); }
NVSDK_NGX_API void NVSDK_CONV NVSDK_NGX_Parameter_SetF(NVSDK_NGX_Parameter* p, const char* n, float v) { p->Set(n, v); }
NVSDK_NGX_API void NVSDK_CONV NVSDK_NGX_Parameter_SetI(NVSDK_NGX_Parameter* p, const char* n, int v) { p->Set(n, v); }
NVSDK_NGX_API void NVSDK_CONV NVSDK_NGX_Parameter_SetUI(NVSDK_NGX_Parameter* p, const char* n, unsigned int v) { p->Set(n, v); }
NVSDK_NGX_API void NVSDK_CONV NVSDK_NGX_Parameter_SetD3d12Resource(NVSDK_NGX_Parameter* p, const char* n, ID3D12Resource* v) { p->Set(n, v); }
NVSDK_NGX_API void NVSDK_CONV NVSDK_NGX_Parameter_SetVoidPointer(NVSDK_NGX_Parameter* p, const char* n, void* v) { p->Set(n, v); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_Parameter_GetVoidPointer(NVSDK_NGX_Parameter* p, const char* n, void** v) { return p->Get(n, v); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_Parameter_GetUI(NVSDK_NGX_Parameter* p, const char* n, unsigned int* v) { return p->Get(n, v); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_Parameter_GetULL(NVSDK_NGX_Parameter* p, const char* n, unsigned long long* v) { return p->Get(n, v); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_Parameter_GetF(NVSDK_NGX_Parameter* p, const char* n, float* v) { return p->Get(n, v); }
NVSDK_NGX_API NVSDK_NGX_Result NVSDK_CONV NVSDK_NGX_Parameter_GetI(NVSDK_NGX_Parameter* p, const char* n, int* v) { return p->Get(n, v); }
