#include "d3d_calls.h"
#include "renderer.h"
#include "shaders_generated.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>

const unsigned char* brt_trial_peek = nullptr;   // what the instance list's place in the scratch memory held before the build
static bool trial(char c) { static const char* t = std::getenv("BRT_TRIAL"); return t && std::strchr(t, c); }

namespace brt {

namespace {

constexpr UINT64 align(UINT64 v, UINT64 a) { return (v + a - 1) & ~(a - 1); }
constexpr UINT kCbSize = UINT(align(sizeof(FrameConstants), 256));
constexpr UINT kInstances = 2 + BRT_VEHICLES;
constexpr UINT kProbeStride = 64;
constexpr auto kUav = D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
constexpr auto kSrv = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

template <class T> void drop(T*& p) { if (p) p->Release(); p = nullptr; }

struct Format { DXGI_FORMAT format; const wchar_t* name; };
constexpr DXGI_FORMAT kKept = DXGI_FORMAT_R16G16B16A16_TYPELESS;   // gathered light as integers; the old one is used again as REMOVED, as floats
constexpr Format kFormats[BRT_T_COUNT] = {
    {DXGI_FORMAT_R32_FLOAT, L"BeamRT linear depth"}, {DXGI_FORMAT_R16G16B16A16_FLOAT, L"BeamRT normal roughness"}, {DXGI_FORMAT_R10G10B10A2_UNORM, L"BeamRT diffuse albedo"},
    {DXGI_FORMAT_R10G10B10A2_UNORM, L"BeamRT specular albedo"}, {DXGI_FORMAT_R8_UINT, L"BeamRT mask"}, {DXGI_FORMAT_R16G16_FLOAT, L"BeamRT motion"},
    {DXGI_FORMAT_R16G16B16A16_FLOAT, L"BeamRT reflections, then clean light"}, {DXGI_FORMAT_R8G8_UNORM, L"BeamRT shadows"},
    {DXGI_FORMAT_R16G16B16A16_FLOAT, L"BeamRT noisy light"}, {DXGI_FORMAT_R16G16B16A16_FLOAT, L""}, {DXGI_FORMAT_R16_FLOAT, L"BeamRT hit distance"},
    {DXGI_FORMAT_R16G16B16A16_FLOAT, L"BeamRT sky"}, {DXGI_FORMAT_R16G16B16A16_FLOAT, L"BeamRT output"},
    {kKept, L"BeamRT gathered light"}, {kKept, L"BeamRT gathered light"}, {DXGI_FORMAT_R8_UNORM, L"BeamRT foliage"},
    {kKept, L"BeamRT light of the surroundings"}, {kKept, L"BeamRT light of the surroundings"},
};
constexpr UINT kStride[BRT_B_COUNT - BRT_T_COUNT] = {12, 4, 4, 16, 24, 4, kProbeStride};

// Games often make depth and colour typeless; a view needs a real format.
DXGI_FORMAT readable(DXGI_FORMAT f) {
    switch (f) {
    case DXGI_FORMAT_R32_TYPELESS: case DXGI_FORMAT_D32_FLOAT: return DXGI_FORMAT_R32_FLOAT;
    case DXGI_FORMAT_R32G8X24_TYPELESS: case DXGI_FORMAT_D32_FLOAT_S8X24_UINT: return DXGI_FORMAT_R32_FLOAT_X8X24_TYPELESS;
    case DXGI_FORMAT_R24G8_TYPELESS: case DXGI_FORMAT_D24_UNORM_S8_UINT: return DXGI_FORMAT_R24_UNORM_X8_TYPELESS;
    case DXGI_FORMAT_R16_TYPELESS: case DXGI_FORMAT_D16_UNORM: return DXGI_FORMAT_R16_UNORM;
    case DXGI_FORMAT_R16G16B16A16_TYPELESS: return DXGI_FORMAT_R16G16B16A16_FLOAT;
    case DXGI_FORMAT_R32G32B32A32_TYPELESS: return DXGI_FORMAT_R32G32B32A32_FLOAT;
    case DXGI_FORMAT_R16G16_TYPELESS: return DXGI_FORMAT_R16G16_FLOAT;
    case DXGI_FORMAT_R32G32_TYPELESS: return DXGI_FORMAT_R32G32_FLOAT;
    case DXGI_FORMAT_R10G10B10A2_TYPELESS: return DXGI_FORMAT_R10G10B10A2_UNORM;
    // Without HDR the shaders undo the display curve themselves, so the view must not do it as well.
    case DXGI_FORMAT_R8G8B8A8_TYPELESS: case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return DXGI_FORMAT_R8G8B8A8_UNORM;
    case DXGI_FORMAT_B8G8R8A8_TYPELESS: case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB: return DXGI_FORMAT_B8G8R8A8_UNORM;
    default: return f;
    }
}

f4 v4(float3 v, float w = 0) { return {v.x, v.y, v.z, w}; }

D3D12_RAYTRACING_GEOMETRY_DESC boxes(D3D12_GPU_VIRTUAL_ADDRESS at, UINT64 count) {
    D3D12_RAYTRACING_GEOMETRY_DESC g{};
    g.Type = D3D12_RAYTRACING_GEOMETRY_TYPE_PROCEDURAL_PRIMITIVE_AABBS;
    g.AABBs = {count, {at, sizeof(D3D12_RAYTRACING_AABB)}};
    return g;
}
D3D12_RAYTRACING_GEOMETRY_DESC triangles(D3D12_GPU_VIRTUAL_ADDRESS v, D3D12_GPU_VIRTUAL_ADDRESS i, UINT gw, UINT gh) {
    D3D12_RAYTRACING_GEOMETRY_DESC g{};
    g.Type = D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;
    g.Flags = D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE;
    g.Triangles.IndexFormat = DXGI_FORMAT_R32_UINT;
    g.Triangles.VertexFormat = DXGI_FORMAT_R32G32B32_FLOAT;
    g.Triangles.IndexCount = gw * gh * 6;
    g.Triangles.VertexCount = (gw + 1) * (gh + 1);
    g.Triangles.IndexBuffer = i;
    g.Triangles.VertexBuffer = {v, 12};
    return g;
}
D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS bottom(const D3D12_RAYTRACING_GEOMETRY_DESC* g) {
    D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS in{};
    in.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
    in.Flags = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_BUILD;
    in.NumDescs = 1;
    in.DescsLayout = D3D12_ELEMENTS_LAYOUT_ARRAY;
    in.pGeometryDescs = g;
    return in;
}
D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS top(D3D12_GPU_VIRTUAL_ADDRESS instances, UINT count) {
    D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS in{};
    in.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;
    in.Flags = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
    in.NumDescs = count;
    in.DescsLayout = D3D12_ELEMENTS_LAYOUT_ARRAY;
    in.InstanceDescs = instances;
    return in;
}

}  // namespace

ID3D12Resource* Renderer::buffer(uint64_t size, D3D12_HEAP_TYPE type, D3D12_RESOURCE_FLAGS flags, D3D12_RESOURCE_STATES state, const wchar_t* name) {
    D3D12_HEAP_PROPERTIES hp{};
    hp.Type = type;
    D3D12_RESOURCE_DESC d{};
    d.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
    d.Width = size;
    d.Height = d.DepthOrArraySize = d.MipLevels = 1;
    d.SampleDesc.Count = 1;
    d.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
    d.Flags = flags;
    ID3D12Resource* r = nullptr;
    if (FAILED(dev_->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, state, nullptr, IID_PPV_ARGS(&r)))) return nullptr;
    r->SetName(name);
    if (type == D3D12_HEAP_TYPE_DEFAULT) memory_ += size;
    return r;
}

bool Renderer::init(ID3D12Device* device, std::string& error) {
    release();
    if (FAILED(device->QueryInterface(IID_PPV_ARGS(&dev_)))) { error = "This Direct3D 12 device has no ray tracing interface"; return false; }
    const auto fail = [&](const char* text) { error = text; release(); return false; };
    D3D12_FEATURE_DATA_D3D12_OPTIONS5 rt{};
    dev_->CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS5, &rt, sizeof(rt));
    if (rt.RaytracingTier < D3D12_RAYTRACING_TIER_1_1) return fail("The graphics card or driver has no DXR 1.1 ray tracing");
    D3D12_FEATURE_DATA_SHADER_MODEL sm{D3D_SHADER_MODEL_6_6};
    if (FAILED(dev_->CheckFeatureSupport(D3D12_FEATURE_SHADER_MODEL, &sm, sizeof(sm))) || sm.HighestShaderModel < D3D_SHADER_MODEL_6_6) return fail("Shader model 6.6 is missing");

    D3D12_ROOT_PARAMETER p[3]{};
    p[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_CBV;
    p[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
    p[1].Constants = {1, 0, 4};
    p[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
    D3D12_STATIC_SAMPLER_DESC s{};
    s.Filter = D3D12_FILTER_MIN_MAG_LINEAR_MIP_POINT;
    s.AddressU = s.AddressV = s.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
    s.MaxLOD = D3D12_FLOAT32_MAX;
    s.ComparisonFunc = D3D12_COMPARISON_FUNC_NEVER;
    D3D12_ROOT_SIGNATURE_DESC rd{3, p, 1, &s, D3D12_ROOT_SIGNATURE_FLAG_CBV_SRV_UAV_HEAP_DIRECTLY_INDEXED};
    using Serialize = HRESULT(WINAPI*)(const D3D12_ROOT_SIGNATURE_DESC*, D3D_ROOT_SIGNATURE_VERSION, ID3DBlob**, ID3DBlob**);
    const HMODULE d3d = GetModuleHandleW(L"d3d12.dll");
    const auto serialize = d3d ? reinterpret_cast<Serialize>(reinterpret_cast<void*>(GetProcAddress(d3d, "D3D12SerializeRootSignature"))) : nullptr;
    ID3DBlob *blob = nullptr, *text = nullptr;
    const bool ok = serialize && SUCCEEDED(serialize(&rd, D3D_ROOT_SIGNATURE_VERSION_1, &blob, &text)) &&
                    SUCCEEDED(dev_->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&root_)));
    drop(blob);
    drop(text);
    if (!ok) return fail("The root signature wasn't accepted");
    for (const auto& sh : kShaders) {
        D3D12_COMPUTE_PIPELINE_STATE_DESC d{};
        d.pRootSignature = root_;
        d.CS = {sh.code, sh.size};
        ID3D12PipelineState* pso = nullptr;
        if (FAILED(dev_->CreateComputePipelineState(&d, IID_PPV_ARGS(&pso)))) { const std::string e = std::string("Shader ") + sh.name + " wasn't accepted"; return fail(e.c_str()); }
        pso_.push_back(pso);
    }
    D3D12_DESCRIPTOR_HEAP_DESC hd{D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, BRT_DESCRIPTORS * kRing, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0};
    if (FAILED(dev_->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap_)))) return fail("No descriptor heap");
    heap_step_ = dev_->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);

    cb_ = buffer(UINT64(kCbSize) * kRing, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_GENERIC_READ, L"BeamRT constants");
    inst_ = buffer(UINT64(kInstances) * sizeof(D3D12_RAYTRACING_INSTANCE_DESC) * kRing, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_GENERIC_READ, L"BeamRT instances");
    readback_ = buffer(UINT64(BRT_PROBES) * kProbeStride * kRing, D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST, L"BeamRT probe readback");
    ts_read_ = buffer(8 * 4 * kRing, D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST, L"BeamRT timestamps");
    D3D12_QUERY_HEAP_DESC qd{D3D12_QUERY_HEAP_TYPE_TIMESTAMP, 4 * kRing, 0};
    dev_->CreateQueryHeap(&qd, IID_PPV_ARGS(&ts_));
    if (!cb_ || !inst_ || !readback_ || !ts_read_ || !ts_) return fail("Out of memory");
    const D3D12_RANGE none{0, 0};
    if (FAILED(cb_->Map(0, &none, reinterpret_cast<void**>(&cb_map_))) || FAILED(inst_->Map(0, &none, reinterpret_cast<void**>(&inst_map_)))) return fail("Out of memory");
    return true;
}

void Renderer::retire(ID3D12Object* o) { if (o) retired_.push_back({o, tick_}); }
void Renderer::collect(bool all) {
    for (size_t i = 0; i < retired_.size();)
        if (all || tick_ > retired_[i].frame + kRing) { retired_[i].object->Release(); retired_[i] = retired_.back(); retired_.pop_back(); } else ++i;
}

// Gives the memory back that grows with the picture or holds the scene. The next record makes it again.
void Renderer::free_targets() {
    for (auto& t : tex_) { retire(t.res); t.res = nullptr; }
    const auto let_go = [&](ID3D12Resource*& r) { retire(r); r = nullptr; };
    let_go(blas_mesh_); let_go(blas_world_); let_go(tlas_); let_go(scratch_);
    for (auto& b : blas_veh_) let_go(b);
    w_ = h_ = out_w_ = out_h_ = step_ = 0;
    memory_ = 0;
    world_built_ = false;
    first_ = true;
    light_known_ = false;
    std::fill(std::begin(veh_built_), std::end(veh_built_), false);
}

void Renderer::rest() {
    if (!dev_) return;
    ++tick_;
    if (++idle_ == 600 && w_) free_targets();
    collect(false);
}

// The caller makes sure the GPU is done with everything (the device or the swap chain is going away).
void Renderer::release() {
    collect(true);
    for (auto& t : tex_) drop(t.res);
    drop(blas_mesh_); drop(blas_world_); drop(tlas_); drop(scratch_);
    for (auto& b : blas_veh_) drop(b);
    for (auto& p : pso_) drop(p);
    pso_.clear();
    drop(cb_); drop(inst_); drop(readback_); drop(ts_read_); drop(ts_); drop(heap_); drop(root_); drop(dev_);
    cb_map_ = inst_map_ = nullptr;
    w_ = h_ = out_w_ = out_h_ = step_ = 0;
    memory_ = frame_ = probe_seen_ = stamped_ = tick_ = 0;
    idle_ = 0;
    world_built_ = false;
    first_ = true;
    light_known_ = false;
    std::fill(std::begin(veh_built_), std::end(veh_built_), false);
    pending_.clear();
}

bool Renderer::make_targets(const FrameInputs& in, int mesh_step, std::string& error) {
    const auto cd = desc_of(in.color);
    const uint32_t ow = uint32_t(cd.Width), oh = cd.Height, step = uint32_t(mesh_step);
    const bool size = in.width != w_ || in.height != h_, out = ow != out_w_ || oh != out_h_, grid = size || step != step_;
    if (!size && !out && !grid) return true;
    const auto texture = [&](Tex& t, uint32_t w, uint32_t h, DXGI_FORMAT f, const wchar_t* name) {
        retire(t.res);
        t.res = nullptr;
        D3D12_HEAP_PROPERTIES hp{};
        hp.Type = D3D12_HEAP_TYPE_DEFAULT;
        D3D12_RESOURCE_DESC d{};
        d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        d.Width = w;
        d.Height = h;
        d.DepthOrArraySize = d.MipLevels = 1;
        d.Format = f;
        d.SampleDesc.Count = 1;
        d.Flags = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        t.state = kUav;
        t.format = f;
        if (FAILED(dev_->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, t.state, nullptr, IID_PPV_ARGS(&t.res)))) { t.res = nullptr; return false; }
        t.res->SetName(name);
        return true;
    };
    const auto storage = [&](int slot, uint64_t bytes, const wchar_t* name) {
        retire(tex_[slot].res);
        tex_[slot].res = buffer(bytes, D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COMMON, name);
        tex_[slot].state = D3D12_RESOURCE_STATE_COMMON;
        return tex_[slot].res != nullptr;
    };
    const auto structure = [&](ID3D12Resource*& r, const D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS& i, uint64_t& scratch, const wchar_t* name) {
        D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO info{};
        dev_->GetRaytracingAccelerationStructurePrebuildInfo(&i, &info);
        retire(r);
        r = info.ResultDataMaxSizeInBytes ? buffer(info.ResultDataMaxSizeInBytes, D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE, name) : nullptr;
        scratch = align(info.ScratchDataSizeInBytes, 256);
        return r != nullptr;
    };
    bool ok = true;
    w_ = h_ = 0;   // until everything is there
    if (size) for (int i = 0; ok && i < BRT_T_COUNT; ++i) {
        if (i == BRT_T_OUTPUT || i == BRT_T_REMOVED || (i == BRT_T_SKY && tex_[i].res)) continue;
        const bool soft = i == BRT_T_SOFT_NEW || i == BRT_T_SOFT_OLD;
        const UINT part = i == BRT_T_FRAY || soft ? 8 : 1;
        ok = i == BRT_T_SKY ? texture(tex_[i], BRT_SKY, BRT_SKY + 1, kFormats[i].format, kFormats[i].name) : texture(tex_[i], (in.width + part - 1) / part * (soft ? 2 : 1), (in.height + part - 1) / part, kFormats[i].format, kFormats[i].name);
    }
    if (size) light_known_ = false;
    if (out || !tex_[BRT_T_OUTPUT].res) ok = ok && texture(tex_[BRT_T_OUTPUT], ow, oh, kFormats[BRT_T_OUTPUT].format, kFormats[BRT_T_OUTPUT].name);
    const bool cache = !tex_[BRT_B_KEYS].res;
    if (cache) {
        ok = ok && storage(BRT_B_KEYS, 4ull * BRT_SLOTS, L"BeamRT cache keys") && storage(BRT_B_GEOM, 16ull * BRT_SLOTS, L"BeamRT cache discs") &&
             storage(BRT_B_LIGHT, 24ull * BRT_SLOTS, L"BeamRT cache light") && storage(BRT_B_AABB, 24ull * BRT_SLOTS, L"BeamRT cache boxes") &&
             storage(BRT_B_PROBE, uint64_t(BRT_PROBES) * kProbeStride, L"BeamRT probe");
        uint64_t s = 0;
        auto g = boxes(0, BRT_WORLD_SLOTS);
        ok = ok && structure(blas_world_, bottom(&g), scratch_world_, L"BeamRT world BLAS");
        g = boxes(0, BRT_VEHICLE_SLOTS);
        for (auto& b : blas_veh_) ok = ok && structure(b, bottom(&g), scratch_veh_, L"BeamRT vehicle BLAS");
        ok = ok && structure(tlas_, top(0, kInstances), s, L"BeamRT TLAS");
        scratch_veh_ = std::max(scratch_veh_, s);
        first_ = true;
        world_built_ = false;
    }
    if (grid) {
        const UINT gw = in.width / step, gh = in.height / step;
        ok = ok && storage(BRT_B_VERTEX, 12ull * (gw + 1) * (gh + 1), L"BeamRT mesh vertices") && storage(BRT_B_INDEX, 24ull * gw * gh, L"BeamRT mesh indices");
        if (ok) {
            const auto g = triangles(tex_[BRT_B_VERTEX].res->GetGPUVirtualAddress(), tex_[BRT_B_INDEX].res->GetGPUVirtualAddress(), gw, gh);
            ok = structure(blas_mesh_, bottom(&g), scratch_mesh_, L"BeamRT screen mesh BLAS");
        }
        retire(scratch_);
        scratch_ = ok ? buffer(scratch_mesh_ + scratch_world_ + scratch_veh_ * (BRT_VEHICLES + 1), D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COMMON, L"BeamRT build scratch") : nullptr;
        ok = ok && scratch_;
    }
    if (!ok) { free_targets(); error = "Not enough video memory for the ray tracing buffers"; return false; }
    w_ = in.width; h_ = in.height; out_w_ = ow; out_h_ = oh; step_ = step;
    // Counted anew, because replaced buffers are only released later.
    memory_ = 0;
    const auto count = [&](ID3D12Resource* r) {
        if (!r) return;
        memory_ += allocation_size(dev_, desc_of(r));
    };
    for (const auto& t : tex_) count(t.res);
    pictures_ = memory_;
    for (int i = BRT_T_COUNT; i < BRT_B_COUNT; ++i) if (tex_[i].res) pictures_ -= allocation_size(dev_, desc_of(tex_[i].res));
    for (auto* r : {blas_mesh_, blas_world_, tlas_, scratch_}) count(r);
    for (auto* r : blas_veh_) count(r);
    return true;
}

void Renderer::to(Tex& t, D3D12_RESOURCE_STATES s) {
    D3D12_RESOURCE_BARRIER b{};
    if (t.state == s) {
        if (s != kUav) return;
        b.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV;
        b.UAV.pResource = t.res;
    } else {
        b.Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
        b.Transition = {t.res, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, t.state, s};
        t.state = s;
    }
    pending_.push_back(b);
}
void Renderer::flush(ID3D12GraphicsCommandList* l) {
    if (!pending_.empty()) l->ResourceBarrier(UINT(pending_.size()), pending_.data());
    pending_.clear();
}
void Renderer::run(ID3D12GraphicsCommandList* l, int pso, uint32_t x, uint32_t y, uint32_t a, uint32_t b) {
    flush(l);
    const uint32_t c[4] = {base_, a, b, 0};
    l->SetPipelineState(pso_[size_t(pso)]);
    l->SetComputeRoot32BitConstants(1, 4, c, 0);
    l->Dispatch(x, y, 1);
}
void Renderer::stamp(ID3D12GraphicsCommandList* l, int which) { l->EndQuery(ts_, D3D12_QUERY_TYPE_TIMESTAMP, UINT(frame_ % kRing * 4 + uint64_t(which))); }

void Renderer::write_descriptors(const FrameInputs& in) {
    const auto at = [&](uint32_t slot) { auto h = cpu_start(heap_); h.ptr += SIZE_T(base_ + slot) * heap_step_; return h; };
    const auto srv = [&](uint32_t slot, ID3D12Resource* r, DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN) {
        D3D12_SHADER_RESOURCE_VIEW_DESC d{};
        d.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
        d.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        d.Format = f != DXGI_FORMAT_UNKNOWN ? f : r ? readable(desc_of(r).Format) : DXGI_FORMAT_R8G8B8A8_UNORM;
        d.Texture2D.MipLevels = 1;
        dev_->CreateShaderResourceView(r, &d, at(slot));
    };
    srv(BRT_D_COLOR, in.color); srv(BRT_D_DEPTH, in.depth); srv(BRT_D_MOTION, in.motion);
    srv(BRT_D_GNORMAL, in.normal); srv(BRT_D_GALBEDO, in.albedo); srv(BRT_D_GMATERIAL, in.material); srv(BRT_D_DENOISED, tex_[BRT_T_REFLECT].res, kFormats[BRT_T_REFLECT].format);
    for (uint32_t i = 0; i < BRT_T_COUNT; ++i) {
        ID3D12Resource* const res = tex_[i == BRT_T_REMOVED ? BRT_T_LIGHT_OLD : i].res;
        const DXGI_FORMAT format = kFormats[i].format == kKept ? DXGI_FORMAT_R16G16B16A16_UINT : i == BRT_T_REMOVED ? kFormats[i].format : tex_[i].format;
        srv(BRT_D_SRV + i, res, format);
        D3D12_UNORDERED_ACCESS_VIEW_DESC u{};
        u.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
        u.Format = format;
        dev_->CreateUnorderedAccessView(res, nullptr, &u, at(BRT_D_UAV + i));
    }
    for (uint32_t i = BRT_T_COUNT; i < BRT_B_COUNT; ++i) {
        D3D12_UNORDERED_ACCESS_VIEW_DESC u{};
        u.ViewDimension = D3D12_UAV_DIMENSION_BUFFER;
        u.Buffer.StructureByteStride = kStride[i - BRT_T_COUNT];
        u.Buffer.NumElements = UINT(desc_of(tex_[i].res).Width / u.Buffer.StructureByteStride);
        dev_->CreateUnorderedAccessView(tex_[i].res, nullptr, &u, at(BRT_D_UAV + i));
    }
}

// Each car keeps its place in the cache for as long as it is around. Returns the places that have to start empty.
uint32_t Renderer::assign_vehicles(const FrameInputs& in, FrameConstants& c) {
    uint32_t clear = 0;
    c.counts.x = 0;   // places to look through: up to the last one in use
    if (!in.scene) return 0;
    bool taken[BRT_VEHICLES] = {};
    int place[ScenePacket::kVehicles];
    for (int i = 0; i < in.scene->vehicles; ++i) {
        place[i] = -1;
        for (int s = 0; s < BRT_VEHICLES; ++s) if (veh_seen_[s] && veh_id_[s] == in.scene->vehicle[i].id && !taken[s]) { place[i] = s; taken[s] = true; break; }
    }
    for (int i = 0; i < in.scene->vehicles; ++i) {
        if (place[i] >= 0) continue;
        // The player's car (always first) belongs in place 0, which the shadow scope looks at.
        int best = -1;
        for (int s = 0; s < BRT_VEHICLES; ++s) if (!taken[s] && (best < 0 || veh_seen_[s] < veh_seen_[best]) && (s > 0 || i == 0)) best = s;
        if (best < 0) continue;
        place[i] = best;
        taken[best] = true;
        veh_id_[best] = in.scene->vehicle[i].id;
        clear |= 1u << best;
    }
    if (in.scene->vehicles > 0 && place[0] > 0 && !in.forget) {   // the player changed cars
        std::swap(veh_id_[0], veh_id_[place[0]]);
        std::swap(veh_seen_[0], veh_seen_[place[0]]);
        clear |= 1u | 1u << place[0];
        for (int i = 1; i < in.scene->vehicles; ++i) if (place[i] == 0) place[i] = place[0];
        place[0] = 0;
    }
    for (int i = 0; i < in.scene->vehicles; ++i) {
        if (place[i] < 0) continue;
        const Vehicle& v = in.scene->vehicle[i];
        const int s = place[i];
        const f4 was = before_[s];
        const bool followed = veh_seen_[s] == frame_ && frame_ > 0;
        c.veh_pos[s] = v4(v.centre, followed ? length(v.centre - float3{was.x, was.y, was.z}) : 0.f);
        c.veh_x[s] = v4(v.x);
        c.veh_y[s] = v4(v.y);
        c.veh_half[s] = v4(v.half, 1);
        veh_seen_[s] = frame_ + 1;
        c.counts.x = std::max(c.counts.x, uint32_t(s) + 1);
    }
    int wheels = 0;
    for (int i = 0; i < in.scene->wheels; ++i) {
        const Wheel& w = in.scene->wheel[i];
        if (place[w.vehicle] < 0) continue;
        c.wheel_pos[wheels] = v4(w.pos, w.radius);
        c.wheel_axis[wheels++] = v4(w.axis * (1 / w.half_width), float(place[w.vehicle]));
    }
    c.depth_map.w = float(wheels);
    std::copy(std::begin(c.veh_pos), std::end(c.veh_pos), before_);
    return clear;
}

// The player's car every frame. The others move with their transform, and new pieces of them can wait three frames.
bool Renderer::vehicle_due(uint32_t i, uint32_t fresh) const { return constants_.veh_half[i].w > 0 && (i == 0 || fresh >> i & 1 || first_ || !veh_built_[i] || (frame_ + i) % 4 == 0); }

void Renderer::build(ID3D12GraphicsCommandList4* l, bool world, uint32_t fresh) {
    // Every structure has scratch memory of its own. Sharing it, with barriers in between, is allowed and would save a little, but
    // Microsoft's WARP lost the device over it (self-test parts 13 and 17), and nothing says that no driver would.
    const auto as = [&](ID3D12Resource* dest, const D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS& in, uint64_t scratch) {
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_DESC d{};
        d.DestAccelerationStructureData = dest->GetGPUVirtualAddress();
        d.Inputs = in;
        if (trial('s')) { D3D12_RESOURCE_BARRIER u{}; u.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV; l->ResourceBarrier(1, &u); scratch = 0; }
        d.ScratchAccelerationStructureData = scratch_->GetGPUVirtualAddress() + scratch;
        l->BuildRaytracingAccelerationStructure(&d, 0, nullptr);
    };
    to(tex_[BRT_B_VERTEX], kSrv); to(tex_[BRT_B_INDEX], kSrv); to(tex_[BRT_B_AABB], kSrv);
    flush(l);
    const uint64_t tlas_at = scratch_mesh_ + scratch_world_ + scratch_veh_ * BRT_VEHICLES, all = tlas_at + scratch_veh_;
    const auto turn = [&](D3D12_RESOURCE_STATES from) {
        D3D12_RESOURCE_BARRIER t{};
        t.Transition = {scratch_, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, from, D3D12_RESOURCE_STATE_UNORDERED_ACCESS};
        l->ResourceBarrier(1, &t);
    };
    if (trial('f') || trial('z')) {
        static ID3D12Resource* fill = nullptr; static uint64_t size = 0;
        if (size < all) {
            fill = buffer(all, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_GENERIC_READ, L"trial fill"); size = all;
            void* m = nullptr; fill->Map(0, nullptr, &m); std::memset(m, trial('f') ? 0xff : 0, size_t(all));
        }
        l->CopyBufferRegion(scratch_, 0, fill, 0, all);
        turn(D3D12_RESOURCE_STATE_COPY_DEST);
    } else if (trial('p')) {
        static ID3D12Resource* peek = nullptr;
        if (!peek) { peek = buffer(4096, D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST, L"trial peek"); void* m = nullptr; peek->Map(0, nullptr, &m); std::memset(m, 0, 4096); brt_trial_peek = static_cast<const unsigned char*>(m); }
        if (frame_ == 1) {   // of the first build, which has long run by now
            bool any = false; uint32_t w[kInstances];
            for (UINT i = 0; i < kInstances; ++i) { std::memcpy(&w[i], brt_trial_peek + 0x18 + 36 * i + 12, 4); any = any || w[i]; }
            std::printf("PEEK new renderer, scratch %p, index words%s", static_cast<void*>(scratch_), any ? "" : " all zero");
            if (any) for (uint32_t x : w) std::printf(" %08x", x);
            std::printf("\n"); std::fflush(stdout);
        }
        l->CopyBufferRegion(peek, 0, scratch_, tlas_at, 512);
        turn(D3D12_RESOURCE_STATE_COPY_SOURCE);
    }
    const auto mesh = triangles(tex_[BRT_B_VERTEX].res->GetGPUVirtualAddress(), tex_[BRT_B_INDEX].res->GetGPUVirtualAddress(), w_ / step_, h_ / step_);
    as(blas_mesh_, bottom(&mesh), 0);
    const auto aabb = tex_[BRT_B_AABB].res->GetGPUVirtualAddress();
    auto* inst = reinterpret_cast<D3D12_RAYTRACING_INSTANCE_DESC*>(inst_map_) + frame_ % kRing * kInstances;
    std::memset(inst, 0, sizeof(*inst) * kInstances);
    // Only what is there goes into the list. DXR allows entries without a structure, but Microsoft's WARP (1.0.23) leaves their place in the
    // scratch memory unwritten and then uses what it finds there as an index: a crash or a lost device, depending on what was in that memory.
    UINT count = 0;
    const auto add = [&](ID3D12Resource* structure, UINT mask) -> D3D12_RAYTRACING_INSTANCE_DESC& {
        auto& d = inst[count++];
        d.Transform[0][0] = d.Transform[1][1] = d.Transform[2][2] = 1;
        d.InstanceMask = mask;
        d.Flags = D3D12_RAYTRACING_INSTANCE_FLAG_TRIANGLE_CULL_DISABLE;
        d.AccelerationStructure = structure->GetGPUVirtualAddress();
        return d;
    };
    const FrameConstants& c = constants_;
    add(blas_mesh_, BRT_MASK_SCREEN);
    auto& scenery = add(blas_world_, BRT_MASK_WORLD);
    scenery.Transform[0][3] = -c.cam_pos.x; scenery.Transform[1][3] = -c.cam_pos.y; scenery.Transform[2][3] = -c.cam_pos.z;
    for (UINT i = 0; i < BRT_VEHICLES; ++i) {
        if (c.veh_half[i].w == 0) { if (trial('n')) add(blas_mesh_, BRT_MASK_VEHICLE(i)).AccelerationStructure = 0; continue; }
        auto& d = add(blas_veh_[i], BRT_MASK_VEHICLE(i));
        d.InstanceID = BRT_WORLD_SLOTS + i * BRT_VEHICLE_SLOTS;
        if (vehicle_due(i, fresh)) {
            const auto g = boxes(aabb + 24ull * d.InstanceID, BRT_VEHICLE_SLOTS);
            as(blas_veh_[i], bottom(&g), scratch_mesh_ + scratch_world_ + scratch_veh_ * i);
            veh_built_[i] = true;
        }
        const float3 x{c.veh_x[i].x, c.veh_x[i].y, c.veh_x[i].z}, y{c.veh_y[i].x, c.veh_y[i].y, c.veh_y[i].z}, z = cross(x, y);
        const float3 p{c.veh_pos[i].x - c.cam_pos.x, c.veh_pos[i].y - c.cam_pos.y, c.veh_pos[i].z - c.cam_pos.z};
        const float m[3][4] = {{x.x, y.x, z.x, p.x}, {x.y, y.y, z.y, p.y}, {x.z, y.z, z.z, p.z}};
        std::memcpy(d.Transform, m, sizeof(m));
    }
    if (world) {
        const auto g = boxes(aabb, BRT_WORLD_SLOTS);
        as(blas_world_, bottom(&g), scratch_mesh_);
    }
    D3D12_RESOURCE_BARRIER b{};
    b.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV;   // every bottom level before the top level
    l->ResourceBarrier(1, &b);
    as(tlas_, top(inst_->GetGPUVirtualAddress() + frame_ % kRing * kInstances * sizeof(*inst), count), scratch_mesh_ + scratch_world_ + scratch_veh_ * BRT_VEHICLES);
    l->ResourceBarrier(1, &b);
}

ID3D12Resource* Renderer::record(ID3D12GraphicsCommandList* base, const FrameInputs& in, const Preset& p, int gi_step,
                                 const std::function<bool(ID3D12GraphicsCommandList4*, const DenoiseInputs&)>& denoise, bool noisy_ok, std::string& error) {
    if (!dev_ || !in.color || !in.depth || !in.motion || in.width < 64 || in.height < 64) { error = "The game's buffers are missing"; return nullptr; }
    ID3D12GraphicsCommandList4* l = nullptr;
    if (FAILED(base->QueryInterface(IID_PPV_ARGS(&l)))) { error = "This command list can't trace rays"; return nullptr; }
    struct Done { ID3D12GraphicsCommandList4* l; ~Done() { l->Release(); } } done{l};
    ++tick_;
    idle_ = 0;
    collect(false);
    // The step counts pixels of a picture 1080 lines high. More of them make the mesh no finer, only larger and slower to build.
    const int mesh_step = std::max(p.mesh_step, int(std::lround(double(p.mesh_step) * in.height / 1080)));
    if (!make_targets(in, mesh_step, error)) return nullptr;
    base_ = uint32_t(frame_ % kRing) * BRT_DESCRIPTORS;
    std::swap(tex_[BRT_T_LIGHT_NEW], tex_[BRT_T_LIGHT_OLD]);
    std::swap(tex_[BRT_T_SOFT_NEW], tex_[BRT_T_SOFT_OLD]);
    if (in.reset || in.forget || first_) light_known_ = false;

    FrameConstants& c = constants_;
    c = {};
    // The world's table is large. One part of it is gone through per frame, and with the last part its structure is built anew:
    // all of it at once made every such frame longer than its neighbours.
    const uint32_t parts = uint32_t(p.cache_refresh * (gi_step >= 3 ? 2 : 1)), part_ = uint32_t(frame_ % parts);
    const bool whole = !world_built_ || in.forget || first_, world = whole || part_ + 1 == parts;
    const bool judging = in.judge != NormalCode::none;
    const bool normals = in.normal && !judging && in.normal_code != NormalCode::none;
    c.size = {in.width, in.height, uint32_t(frame_),
              (in.hdr ? BRT_F_HDR : 0) | (p.reflections ? BRT_F_REFLECT : 0) | (p.gi ? BRT_F_GI : 0) | (p.sun_shadows && in.sun_ok ? BRT_F_SUN : 0) |
                  (p.local_shadows && p.shadow_scope > 0 ? BRT_F_LOCAL : 0) | (p.both_lobes ? BRT_F_BOTH_LOBES : 0) | (in.forget || first_ ? BRT_F_RESET : 0)};
    c.bases = {in.color_x, in.color_y, in.depth_x, in.depth_y};
    c.mv_info = {in.mv_x, in.mv_y, in.mv_width ? in.mv_width : in.width, in.mv_height ? in.mv_height : in.height};
    c.jitter = {in.jitter_x, in.jitter_y, in.mv_scale_x, in.mv_scale_y};
    c.depth_map = {in.depth_map.a, in.depth_map.b, in.sky_distance, 0};
    c.cam_pos = v4(in.cam.pos); c.cam_right = v4(in.cam.right, in.cam.tan_x); c.cam_up = v4(in.cam.up, in.cam.tan_y); c.cam_fwd = v4(in.cam.fwd);
    c.prev_pos = v4(in.prev.pos); c.prev_right = v4(in.prev.right, in.prev.tan_x); c.prev_up = v4(in.prev.up, in.prev.tan_y); c.prev_fwd = v4(in.prev.fwd);
    c.sun = v4(in.sun_dir, std::cos(p.sun_angle_deg * 0.5f * 0.01745329f));
    c.sun_color = v4(in.sun_color, in.sun_ok ? 1.f : 0.f);
    // Over budget, GI loses resolution first. The reflections stay as they are.
    const uint32_t gi_scale = uint32_t(std::min(p.gi_scale << std::min(gi_step, 2), 8));
    c.trace = {uint32_t(p.reflection_scale), gi_scale, uint32_t(p.gi_bounces), uint32_t(mesh_step)};
    c.rays = {uint32_t(p.gi_rays), uint32_t(std::max(p.gi_rays, p.gi_dark_rays)), light_known_ ? uint32_t(std::max(std::min(p.gi_history, 96 / int(gi_scale * gi_scale)), std::min(p.gi_history, 4))) : 0u,   // about a second at most, however rarely a pixel has its turn
              uint32_t(p.sun_shadow_reach * 1000)};
    light_known_ = p.gi;
    c.ranges = {p.reflection_range, p.gi_range, p.second_bounce_range, p.sun_shadow_range};
    c.strength = {p.reflection_strength, p.gi_strength, p.max_roughness, p.cache_range};
    c.material = {p.paint_roughness, p.world_roughness, p.wetness, in.normal ? 1.f : 0.f};
    c.buffers = {normals ? uint32_t(in.normal_code) : 0, in.albedo ? 1u : 0u, in.material ? uint32_t(in.roughness_channel) : 0, in.material ? uint32_t(in.metal_channel) : 0};
    const uint32_t clear = assign_vehicles(in, c);
    if (c.veh_half[0].w > 0) {
        const float3 d = in.cam.pos - float3{c.veh_pos[0].x, c.veh_pos[0].y, c.veh_pos[0].z}, x{c.veh_x[0].x, c.veh_x[0].y, c.veh_x[0].z}, y{c.veh_y[0].x, c.veh_y[0].y, c.veh_y[0].z};
        if (std::fabs(dot(d, x)) < c.veh_half[0].x && std::fabs(dot(d, y)) < c.veh_half[0].y && std::fabs(dot(d, cross(x, y))) < c.veh_half[0].z) c.size.w |= BRT_F_INSIDE;
    }
    c.counts.y = uint32_t(in.scene ? in.scene->lights : 0);
    c.counts.z = uint32_t(p.shadow_scope);
    c.counts.w = uint32_t(in.debug_view);
    for (uint32_t i = 0; i < c.counts.y; ++i) {
        const Light& s = in.scene->light[i];
        c.light_pos[i] = v4(s.pos, s.range);
        c.light_dir[i] = v4(s.dir, s.cos_cone);
        c.light_col[i] = v4(s.color, float(s.kind));
    }
    const auto upload = [&] { std::memcpy(cb_map_ + frame_ % kRing * kCbSize, &c, sizeof(c)); };
    upload();
    write_descriptors(in);

    const auto bind = [&] {
        l->SetDescriptorHeaps(1, &heap_);
        l->SetComputeRootSignature(root_);
        l->SetComputeRootConstantBufferView(0, cb_->GetGPUVirtualAddress() + frame_ % kRing * kCbSize);
        l->SetComputeRootShaderResourceView(2, tlas_->GetGPUVirtualAddress());
    };
    const uint32_t gx = (in.width + 7) / 8, gy = (in.height + 7) / 8;
    const auto uav = [&](std::initializer_list<int> s) { for (int i : s) to(tex_[i], kUav); };
    const auto srv = [&](std::initializer_list<int> s) { for (int i : s) to(tex_[i], kSrv); };
    bind();
    stamp(l, 0);
    // The sky average of the last frame is read while this frame's guides are written.
    srv({BRT_T_SKY, BRT_T_FRAY}); uav({BRT_T_LINEAR, BRT_T_NORMAL, BRT_T_DIFFUSE, BRT_T_SPECULAR, BRT_T_MASK, BRT_T_MV, BRT_B_PROBE});
    run(l, kPrepareMain, gx, gy);
    srv({BRT_T_LIGHT_OLD, BRT_T_LINEAR, BRT_T_NORMAL, BRT_T_DIFFUSE, BRT_T_SPECULAR, BRT_T_MASK, BRT_T_MV}); uav({BRT_T_SKY, BRT_T_FRAY, BRT_B_VERTEX, BRT_B_INDEX, BRT_B_KEYS, BRT_B_GEOM, BRT_B_LIGHT});
    run(l, kProbeMain, 1, 1, 0, judging ? 1 : 0);
    run(l, kSkyCollect, BRT_SKY / 8, BRT_SKY / 8);
    const uint32_t mx = in.width / step_, my = in.height / step_;
    run(l, kMeshVertices, (mx + 8) / 8, (my + 8) / 8);
    run(l, kMeshIndices, (mx + 7) / 8, (my + 7) / 8);
    run(l, kMeshFray, (gx + 7) / 8, (gy + 7) / 8);
    srv({BRT_T_FRAY});
    // A fresh buffer holds anything, so the first pass over it only clears.
    if (!first_ && !in.forget) run(l, kCacheInsert, (in.width / 4 + 7) / 8, (in.height / 4 + 7) / 8);
    uav({BRT_T_SKY, BRT_B_KEYS, BRT_B_GEOM, BRT_B_LIGHT, BRT_B_AABB});
    run(l, kSkyAverage, 1, 1);
    if (whole) run(l, kCacheMaintain, (BRT_SLOTS + 63) / 64, 1, clear);
    else {
        // These write to separate places, so they need no barrier in between.
        const uint32_t share = (BRT_WORLD_SLOTS / parts + 63) & ~63u, from = share * part_;
        run(l, kCacheMaintain, std::min(share, BRT_WORLD_SLOTS - from + 63) / 64, 1, clear, from);
        for (uint32_t i = 0; i < BRT_VEHICLES; ++i) if (vehicle_due(i, clear) || clear >> i & 1) run(l, kCacheMaintain, BRT_VEHICLE_SLOTS / 64, 1, clear, BRT_WORLD_SLOTS + i * BRT_VEHICLE_SLOTS);
    }
    build(l, world, clear);
    world_built_ = true;

    srv({BRT_T_SKY}); uav({BRT_B_GEOM, BRT_B_LIGHT, BRT_T_SHADOW, BRT_T_REFLECT, BRT_T_LIGHT_NEW});
    run(l, kTraceShadows, gx, gy);
    const auto part = [](uint32_t n, uint32_t s) { return ((n + s - 1) / s + 7) / 8; };
    srv({BRT_T_SHADOW});
    if (p.reflections) run(l, kTraceReflections, part(in.width, c.trace.x), part(in.height, c.trace.x));
    if (p.gi) {
        run(l, kTraceDiffuse, part(in.width, gi_scale), part(in.height, gi_scale));
    }
    srv({BRT_T_LIGHT_NEW, BRT_T_SOFT_OLD}); uav({BRT_T_SOFT_NEW});
    if (p.gi) run(l, kSoftenMain, (gx + 7) / 8, (gy + 7) / 8);
    srv({BRT_T_SHADOW, BRT_T_REFLECT, BRT_T_SOFT_NEW}); uav({BRT_T_NOISY, BRT_T_LIGHT_OLD, BRT_T_HITDIST});   // LIGHT_OLD: REMOVED from here on
    run(l, kCombineMain, gx, gy);
    srv({BRT_T_NOISY, BRT_T_LIGHT_OLD, BRT_T_HITDIST});
    const bool clean_up = in.debug_view != 8;   // that view shows the reflections, and the clean light would take their place
    if (clean_up) to(tex_[BRT_T_REFLECT], kUav);
    flush(l);
    stamp(l, 1);

    const DenoiseInputs d{tex_[BRT_T_NOISY].res, tex_[BRT_T_LINEAR].res, tex_[BRT_T_NORMAL].res, tex_[BRT_T_DIFFUSE].res, tex_[BRT_T_SPECULAR].res, tex_[BRT_T_MV].res, tex_[BRT_T_HITDIST].res, tex_[BRT_T_REFLECT].res, in.width, in.height};
    const bool clean = clean_up && denoise && denoise(l, d);
    stamp(l, 2);
    if (clean) { c.size.w |= BRT_F_DENOISED; upload(); }   // nothing has run yet, the list is only being recorded
    if (clean || noisy_ok || in.debug_view) {
        bind();   // Ray Reconstruction uses its own heap and root signature
        srv({BRT_T_REFLECT}); uav({BRT_T_OUTPUT});
        run(l, kCompositeMain, (out_w_ + 7) / 8, (out_h_ + 7) / 8);
        srv({BRT_T_OUTPUT});
    }
    to(tex_[BRT_B_PROBE], D3D12_RESOURCE_STATE_COPY_SOURCE);
    flush(l);
    l->CopyBufferRegion(readback_, frame_ % kRing * uint64_t(BRT_PROBES) * kProbeStride, tex_[BRT_B_PROBE].res, 0, uint64_t(BRT_PROBES) * kProbeStride);
    stamp(l, 3);
    l->ResolveQueryData(ts_, D3D12_QUERY_TYPE_TIMESTAMP, UINT(frame_ % kRing * 4), 4, ts_read_, frame_ % kRing * 32);
    stamped_ = frame_ + 1;
    first_ = false;
    ++frame_;
    return clean || noisy_ok || in.debug_view ? tex_[BRT_T_OUTPUT].res : nullptr;
}

// Reads what was written kRing - 2 frames ago: by then the GPU is done, and the place isn't reused yet.
bool Renderer::read_probe(ProbeData& out) {
    if (!readback_ || frame_ < kRing) return false;
    const uint64_t f = frame_ - (kRing - 2);
    if (f <= probe_seen_) return false;
    probe_seen_ = f;
    const SIZE_T at = SIZE_T(f % kRing * uint64_t(BRT_PROBES) * kProbeStride);
    const D3D12_RANGE r{at, at + BRT_PROBES * kProbeStride}, none{0, 0};
    uint8_t* map = nullptr;
    if (FAILED(readback_->Map(0, &r, reinterpret_cast<void**>(&map)))) return false;
    struct Raw { float u, v, depth, mx, my, nx, ny, nz, luma; f4 candidate; float pad[3]; };
    static_assert(sizeof(Raw) == kProbeStride);
    out.samples.clear();
    out.candidates.clear();
    out.depths.clear();
    out.frame = f;
    for (int i = 0; i < BRT_PROBES; ++i) {
        Raw w;
        std::memcpy(&w, map + at + size_t(i) * kProbeStride, sizeof(w));
        out.depths.push_back(w.depth);
        out.samples.push_back({w.u, w.v, w.depth, w.mx, w.my, {w.nx, w.ny, w.nz}, w.luma});
        out.candidates.push_back(w.candidate);
    }
    readback_->Unmap(0, &none);
    return true;
}

Renderer::Times Renderer::times(uint64_t hz) {
    Times t;
    if (!ts_read_ || stamped_ < kRing || !hz) return t;
    const uint64_t f = stamped_ - (kRing - 2);
    const SIZE_T at = SIZE_T(f % kRing * 32);
    const D3D12_RANGE r{at, at + 32}, none{0, 0};
    uint8_t* map = nullptr;
    if (FAILED(ts_read_->Map(0, &r, reinterpret_cast<void**>(&map)))) return t;
    uint64_t q[4];
    std::memcpy(q, map + at, sizeof(q));
    ts_read_->Unmap(0, &none);
    const auto ms = [&](int a, int b) { return q[b] > q[a] ? double(q[b] - q[a]) * 1000 / double(hz) : 0; };
    t.rt = ms(0, 1); t.denoise = ms(1, 2); t.total = ms(0, 3);
    return t;
}

}  // namespace brt
