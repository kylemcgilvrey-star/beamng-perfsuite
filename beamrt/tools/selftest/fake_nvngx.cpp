// Stands in for the driver's _nvngx.dll in hooktest: the same exports, no AI. The upscaler copies its colour input to its
// output, Ray Reconstruction copies the noisy light, and both check what they are given. It is never installed.
#include "../../src/rt/d3d_calls.h"
#include <map>
#include <string>
#include <variant>
#include <cstring>
#include <nvsdk_ngx_defs.h>
#include <nvsdk_ngx_params.h>

#define FAKE_EXPORT extern "C" __declspec(dllexport)
using Result = NVSDK_NGX_Result;

struct Params final : NVSDK_NGX_Parameter {
    std::map<std::string, std::variant<unsigned long long, float, double, unsigned, int, void*>> v;
    void Set(const char* n, unsigned long long x) override { v[n] = x; }
    void Set(const char* n, float x) override { v[n] = x; }
    void Set(const char* n, double x) override { v[n] = x; }
    void Set(const char* n, unsigned x) override { v[n] = x; }
    void Set(const char* n, int x) override { v[n] = x; }
    void Set(const char* n, ID3D11Resource* x) override { v[n] = static_cast<void*>(x); }
    void Set(const char* n, ID3D12Resource* x) override { v[n] = static_cast<void*>(x); }
    void Set(const char* n, void* x) override { v[n] = x; }
    template <class T> Result num(const char* n, T* o) const {
        const auto i = v.find(n);
        if (i == v.end()) return NVSDK_NGX_Result_FAIL_UnsupportedParameter;
        return std::visit([&](auto x) { if constexpr (std::is_same_v<decltype(x), void*>) return NVSDK_NGX_Result_FAIL_UnsupportedParameter; else { *o = T(x); return NVSDK_NGX_Result_Success; } }, i->second);
    }
    template <class T> Result ptr(const char* n, T** o) const {
        const auto i = v.find(n);
        if (i == v.end() || !std::holds_alternative<void*>(i->second)) return NVSDK_NGX_Result_FAIL_UnsupportedParameter;
        *o = static_cast<T*>(std::get<void*>(i->second));
        return NVSDK_NGX_Result_Success;
    }
    Result Get(const char* n, unsigned long long* o) const override { return num(n, o); }
    Result Get(const char* n, float* o) const override { return num(n, o); }
    Result Get(const char* n, double* o) const override { return num(n, o); }
    Result Get(const char* n, unsigned* o) const override { return num(n, o); }
    Result Get(const char* n, int* o) const override { return num(n, o); }
    Result Get(const char* n, ID3D11Resource**) const override { return v.count(n) ? NVSDK_NGX_Result_FAIL_UnsupportedParameter : NVSDK_NGX_Result_FAIL_UnsupportedParameter; }
    Result Get(const char* n, ID3D12Resource** o) const override { return ptr(n, o); }
    Result Get(const char* n, void** o) const override { return ptr(n, o); }
    void Reset() override { v.clear(); }
};

struct Counters { int sr = 0, rr = 0, rr_created = 0, released = 0, bad = 0; char why[200] = {}; bool refuse_rr = false; unsigned model = 99, model_ultra = 99, model_fast = 99; bool refuse_model = false; };
static Counters g;
struct Handle { unsigned id; int feature; };

static void copy(ID3D12GraphicsCommandList* l, ID3D12Resource* from, ID3D12Resource* to) {
    D3D12_RESOURCE_BARRIER b[2]{};
    b[0].Transition = {from, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_COPY_SOURCE};
    b[1].Transition = {to, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COPY_DEST};
    l->ResourceBarrier(2, b);
    l->CopyResource(to, from);
    for (auto& x : b) std::swap(x.Transition.StateBefore, x.Transition.StateAfter);
    l->ResourceBarrier(2, b);
}
static void need(bool ok, const char* what) { if (!ok && !g.bad++) std::strncpy(g.why, what, sizeof(g.why) - 1); }

FAKE_EXPORT Counters* Fake_Counters() { return &g; }
FAKE_EXPORT Result NVSDK_CONV NVSDK_NGX_D3D12_AllocateParameters(NVSDK_NGX_Parameter** o) { *o = new Params; return NVSDK_NGX_Result_Success; }
FAKE_EXPORT Result NVSDK_CONV NVSDK_NGX_D3D12_DestroyParameters(NVSDK_NGX_Parameter* p) { delete static_cast<Params*>(p); return NVSDK_NGX_Result_Success; }
FAKE_EXPORT Result NVSDK_CONV NVSDK_NGX_D3D12_ReleaseFeature(NVSDK_NGX_Handle* h) { ++g.released; delete reinterpret_cast<Handle*>(h); return NVSDK_NGX_Result_Success; }
FAKE_EXPORT Result NVSDK_CONV Fake_CreateFeature(ID3D12GraphicsCommandList*, NVSDK_NGX_Feature f, NVSDK_NGX_Parameter* p, NVSDK_NGX_Handle** o) {
    if (f == NVSDK_NGX_Feature_RayReconstruction) {
        if (g.refuse_rr) return NVSDK_NGX_Result_FAIL_FeatureNotFound;
        unsigned w = 0, ow = 0, rough = 9, depth = 9; int flags = 0, mode = 0;
        p->Get("Width", &w); p->Get("OutWidth", &ow); p->Get("DLSS.Roughness.Mode", &rough); p->Get("DLSS.Use.HW.Depth", &depth); p->Get("DLSS.Denoise.Mode", &mode); p->Get("DLSS.Feature.Create.Flags", &flags);
        need(w && w == ow, "RR must denoise only, at render resolution");
        need(rough == 1 && depth == 0 && mode == 1, "RR modes");
        need((flags & 11) == 11 && !(flags & 4), "RR flags: HDR, low resolution unjittered vectors, reversed depth");
        ++g.rr_created;
    }
    if (f == NVSDK_NGX_Feature_SuperSampling) {
        g.model = g.model_ultra = g.model_fast = 0;
        p->Get("DLSS.Hint.Render.Preset.Quality", &g.model); p->Get("DLSS.Hint.Render.Preset.UltraPerformance", &g.model_ultra); p->Get("DLSS.Hint.Render.Preset.Performance", &g.model_fast);
        if (g.refuse_model && g.model) return NVSDK_NGX_Result_FAIL_InvalidParameter;
    } else { unsigned m = 0; p->Get("DLSS.Hint.Render.Preset.Quality", &m); need(m == 0 || m == 5, "only the upscaler gets a model"); }
    *o = reinterpret_cast<NVSDK_NGX_Handle*>(new Handle{1, f});
    return NVSDK_NGX_Result_Success;
}
FAKE_EXPORT Result NVSDK_CONV Fake_EvaluateFeature(ID3D12GraphicsCommandList* l, const NVSDK_NGX_Handle* h, const NVSDK_NGX_Parameter* p, PFN_NVSDK_NGX_ProgressCallback) {
    ID3D12Resource *color = nullptr, *output = nullptr;
    p->Get("Color", &color); p->Get("Output", &output);
    if (!color || !output) return NVSDK_NGX_Result_FAIL_InvalidParameter;
    if (reinterpret_cast<const Handle*>(h)->feature == NVSDK_NGX_Feature_RayReconstruction) {
        ++g.rr;
        const auto size = brt::desc_of(color);
        for (const char* n : {"Depth", "MotionVectors", "DLSS.Input.DiffuseAlbedo", "DLSS.Input.SpecularAlbedo", "GBuffer.Normals", "DLSSD.SpecularHitDistance"}) {
            ID3D12Resource* r = nullptr;
            p->Get(n, &r);
            need(r != nullptr, n);
            if (r) { const auto d = brt::desc_of(r); need(d.Width == size.Width && d.Height == size.Height, "RR input size"); }
        }
        void *v = nullptr, *c = nullptr;
        p->Get("WorldToViewMatrix", &v); p->Get("ViewToClipMatrix", &c);
        need(v && c, "RR matrices");
        float s = 0; unsigned mark = 0;
        p->Get("MV.Scale.X", &s); need(s == 1, "RR motion scale");
        p->Get("BeamRT.Internal", &mark); need(mark == 1, "RR evaluations are marked as internal");
    } else ++g.sr;
    copy(l, color, output);
    return NVSDK_NGX_Result_Success;
}
// The exports only pass the call on, so the test can put another mod's hook at their start and still reach the work behind them.
FAKE_EXPORT Result NVSDK_CONV NVSDK_NGX_D3D12_CreateFeature(ID3D12GraphicsCommandList* l, NVSDK_NGX_Feature f, NVSDK_NGX_Parameter* p, NVSDK_NGX_Handle** o) { return Fake_CreateFeature(l, f, p, o); }
FAKE_EXPORT Result NVSDK_CONV NVSDK_NGX_D3D12_EvaluateFeature(ID3D12GraphicsCommandList* l, const NVSDK_NGX_Handle* h, const NVSDK_NGX_Parameter* p, PFN_NVSDK_NGX_ProgressCallback c) { return Fake_EvaluateFeature(l, h, p, c); }
BOOL APIENTRY DllMain(HMODULE, DWORD, LPVOID) { return TRUE; }
