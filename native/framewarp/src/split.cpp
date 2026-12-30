#include "split.h"
#include "../../../beamrt/src/rt/d3d_calls.h"

#include <d3dcompiler.h>
#include <sl.h>
#include <sl_consts.h>
#include <sl_dlss_g.h>
#include <sl_reflex.h>

#include <atomic>
#include <cstdarg>
#include <mutex>
#include <vector>

namespace r2w::split {
namespace {

using brt::desc_of;
constexpr int kViews = pfs::SplitPacket::kViews;
constexpr uint32_t kFirstViewport = 0x5F10;   // far from any number a game would pick
constexpr uint32_t kWholeViewport = kFirstViewport + uint32_t(kViews);   // see Whole
constexpr UINT kCells = 16, kPictureBytes = kCells * kCells * 4;
constexpr UINT kHeapSize = 2048, kSetSize = 8;
constexpr D3D12_RESOURCE_STATES kRead = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

const char kShader[] = R"(
cbuffer C : register(b0) { uint2 size; uint2 depthAt; uint2 motionAt; uint2 motionSize; uint2 colorAt; uint2 colorSize; };
Texture2D<float> Depth : register(t0);
Texture2D<float2> Motion : register(t1);
Texture2D<float4> Color : register(t2);
RWTexture2D<float> OutDepth : register(u0);
RWTexture2D<float2> OutMotion : register(u1);
RWByteAddressBuffer Picture : register(u2);
[numthreads(8, 8, 1)] void copy(uint3 p : SV_DispatchThreadID) {
    if (any(p.xy >= size)) return;
    OutDepth[p.xy] = Depth[depthAt + p.xy];
    OutMotion[p.xy] = Motion[motionAt + min(uint2((p.xy + 0.5) * motionSize / size), motionSize - 1)];
}
// One view's depth and motion into its place in the whole window's. The motion becomes a share of the window.
[numthreads(8, 8, 1)] void whole(uint3 p : SV_DispatchThreadID) {
    if (any(p.xy >= size)) return;
    const uint2 from = min(uint2((p.xy + 0.5) * motionSize / size), motionSize - 1);
    OutDepth[depthAt + p.xy] = Depth[from];
    OutMotion[depthAt + p.xy] = Motion[from] * asfloat(colorAt);
}
[numthreads(8, 8, 1)] void picture(uint3 p : SV_DispatchThreadID) {
    float sum = 0;
    for (uint y = 0; y < 8; ++y) for (uint x = 0; x < 8; ++x) {
        const uint2 at = colorAt + uint2((p.xy * 8 + uint2(x, y) + 0.5) * colorSize / 128.0);
        const float l = dot(max(Color[at].rgb, 0), float3(0.25, 0.65, 0.1));
        sum += log2(0.02 + min(l, 1e4));   // the pattern survives exposure and tone mapping
    }
    Picture.Store((p.y * 16 + p.x) * 4, asuint(sum / 64));
}
)";

struct Slot {
    const void* handle = nullptr;
    int nth = 0;                       // one handle can serve several views in turn
    ID3D12Resource *depth = nullptr, *motion = nullptr, *picture = nullptr;
    unsigned width = 0, height = 0, out_width = 0, out_height = 0;
    float scale_x = 1, scale_y = 1, jitter_x = 0, jitter_y = 0;
    bool inverted = true, jittered = false, reset = false;
    uint64_t order = 0, frame = 0;     // of the newest capture
    int64_t at = 0;
    pfs::SplitPacket cameras;
    int round = 0;                     // its picture was taken in this round
};

std::mutex g_mutex;
Api g_api;
std::atomic<bool> g_have_api{false};
pfs::SplitPacket g_packet;
std::atomic<int64_t> g_packet_at{0};
std::atomic<bool> g_on{false};
thread_local bool t_own = false;
struct Own { const bool was = t_own; Own() { t_own = true; } ~Own() { t_own = was; } };

ID3D12Device* g_device = nullptr;
ID3D12RootSignature* g_root = nullptr;
ID3D12PipelineState *g_copy = nullptr, *g_picture = nullptr, *g_join = nullptr;
ID3D12DescriptorHeap* g_heap = nullptr;
ID3D12Resource *g_readback = nullptr, *g_screen = nullptr, *g_screen_pictures = nullptr;
ID3D12CommandAllocator* g_allocator = nullptr;
ID3D12GraphicsCommandList* g_list = nullptr;
UINT g_step = 0, g_next_set = 0;
bool g_broken = false;

Slot g_slots[kViews];
uint64_t g_order = 0, g_frame = 1, g_presents = 0;
UINT g_screen_width = 0, g_screen_height = 0;
struct Grave { IUnknown* what; uint64_t present; int64_t at; };
std::vector<Grave> g_graves;

// One round of telling the views apart: every slot and every place in the window leave a small picture, read 16 presents later.
struct Round {
    int number = 0;
    bool open = false, screen_done = false;
    uint64_t present = 0;
    int64_t at = 0, next = 0;
    pfs::SplitPacket layout;
} g_round;
float g_score[kViews][kViews] = {};    // [view][slot]
int g_rounds = 0;
const void* g_known_handle[kViews] = {};
int g_known_nth[kViews] = {};
bool g_known = false;
int64_t g_unknown_since = 0;           // waiting for the views to be told apart
std::string g_layout_key;

// The second way, for when one viewport per player doesn't work: the depth and motion of all views put together like the window,
// and frame generation for the window as one picture. That is what it does without a split screen.
struct Whole {
    ID3D12Resource *depth = nullptr, *motion = nullptr;
    UINT w = 0, h = 0;
    uint64_t frame[kViews] = {};       // when each view was last put in
} g_whole;
bool g_joined = false;                 // the way in use
bool g_tried_both = false, g_proven = false;   // proven: this way has shown generated pictures

struct Fed { pfs::SplitView camera; bool valid = false; } g_last[kViews];
bool g_feeding = false;
uint32_t g_fed_first = kFirstViewport;
int g_fed_views = 0, g_told = -1, g_fail = 0;
int64_t g_quiet_until = 0, g_fed_at = 0, g_state_at = 0;
Status g_status;

// The viewport of the mod itself. seen: its number is known, known: its options as well.
struct Theirs { bool seen = false, known = false; uint32_t viewport = 0; sl::DLSSGOptions options; } g_theirs;
std::atomic<uint32_t> g_their_viewport{~0u};
int64_t g_marker_at = 0;
sl::FrameToken* g_own_token = nullptr;   // the frame we announced ourselves and that isn't finished yet
uint64_t g_own_frames = 0;
int64_t g_poor_since = 0;

// What happened lately, for the report the player can copy (F3, DLSS).
std::mutex g_lines_mutex;
std::vector<std::string> g_lines;
void note(Log level, const char* format, ...) {
    char b[512];
    va_list args;
    va_start(args, format);
    std::vsnprintf(b, sizeof(b), format, args);
    va_end(args);
    logf(level, "%s", b);
    std::lock_guard<std::mutex> lock(g_lines_mutex);
    if (g_lines.size() >= 24) g_lines.erase(g_lines.begin());
    g_lines.push_back(b);
}

// How often each thing the frame generation needs has happened since the split screen began.
std::atomic<uint32_t> g_counts[int(Seen::count)];
std::atomic<int64_t> g_since{0};
struct Refused { unsigned size = 0, buffers = 0, width = 0, height = 0; } g_refused;

void say(const std::string& s) {
    if (g_status.state == s) return;
    g_status.state = s;
    note(Log::info, "split screen: %s", s.empty() ? "over" : s.c_str());
}

template <class T> void drop(T*& p) { if (p) p->Release(); p = nullptr; }
void bury(ID3D12Resource*& r) {
    if (r) g_graves.push_back({r, g_presents, qpc_now()});
    r = nullptr;
}
void bury(Slot& s) {
    bury(s.depth); bury(s.motion); bury(s.picture);
    s = {};
}

bool compile(ID3D12Device* dev, const char* entry, ID3D12PipelineState** out) {
    static const auto fn = [] {
        const HMODULE m = LoadLibraryExW(L"d3dcompiler_47.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        return m ? reinterpret_cast<pD3DCompile>(reinterpret_cast<void*>(GetProcAddress(m, "D3DCompile"))) : nullptr;
    }();
    if (!fn) return false;
    ID3DBlob *code = nullptr, *errors = nullptr;
    const HRESULT hr = fn(kShader, sizeof(kShader) - 1, "split", nullptr, nullptr, entry, "cs_5_1", D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &code, &errors);
    if (FAILED(hr)) note(Log::error, "split screen: shader %s: %s", entry, errors ? static_cast<const char*>(errors->GetBufferPointer()) : "no compiler");
    if (errors) errors->Release();
    if (FAILED(hr)) return false;
    D3D12_COMPUTE_PIPELINE_STATE_DESC d{};
    d.pRootSignature = g_root;
    d.CS = {code->GetBufferPointer(), code->GetBufferSize()};
    const bool ok = SUCCEEDED(dev->CreateComputePipelineState(&d, IID_PPV_ARGS(out)));
    code->Release();
    return ok;
}

ID3D12Resource* buffer(UINT64 bytes, D3D12_HEAP_TYPE type) {
    D3D12_HEAP_PROPERTIES h{type};
    D3D12_RESOURCE_DESC d{};
    d.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
    d.Width = bytes; d.Height = 1; d.DepthOrArraySize = 1; d.MipLevels = 1; d.SampleDesc.Count = 1; d.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
    d.Flags = type == D3D12_HEAP_TYPE_DEFAULT ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS : D3D12_RESOURCE_FLAG_NONE;
    ID3D12Resource* r = nullptr;
    g_device->CreateCommittedResource(&h, D3D12_HEAP_FLAG_NONE, &d, type == D3D12_HEAP_TYPE_DEFAULT ? D3D12_RESOURCE_STATE_COMMON : D3D12_RESOURCE_STATE_COPY_DEST, nullptr, IID_PPV_ARGS(&r));
    return r;
}
ID3D12Resource* texture(UINT w, UINT h, DXGI_FORMAT f, D3D12_RESOURCE_STATES state, bool uav) {
    D3D12_HEAP_PROPERTIES heap{D3D12_HEAP_TYPE_DEFAULT};
    D3D12_RESOURCE_DESC d{};
    d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    d.Width = w; d.Height = h; d.DepthOrArraySize = 1; d.MipLevels = 1; d.Format = f; d.SampleDesc.Count = 1;
    d.Flags = uav ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS : D3D12_RESOURCE_FLAG_NONE;
    ID3D12Resource* r = nullptr;
    g_device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &d, state, nullptr, IID_PPV_ARGS(&r));
    return r;
}

void release_all() {
    for (Slot& s : g_slots) { drop(s.depth); drop(s.motion); drop(s.picture); s = {}; }
    for (Grave& g : g_graves) g.what->Release();
    g_graves.clear();
    drop(g_whole.depth); drop(g_whole.motion); g_whole = {};
    drop(g_list); drop(g_allocator); drop(g_readback); drop(g_screen); drop(g_screen_pictures);
    drop(g_copy); drop(g_picture); drop(g_join); drop(g_heap); drop(g_root); drop(g_device);
    g_round = {};
    g_known = false;
    g_broken = false;
}

bool prepare(ID3D12Device* dev) {
    if (dev == g_device) return !g_broken;
    release_all();
    g_device = dev;
    dev->AddRef();
    g_broken = true;
    using Serialize = HRESULT(WINAPI*)(const D3D12_ROOT_SIGNATURE_DESC*, D3D_ROOT_SIGNATURE_VERSION, ID3DBlob**, ID3DBlob**);
    const HMODULE m = GetModuleHandleW(L"d3d12.dll");
    const auto serialize = m ? reinterpret_cast<Serialize>(reinterpret_cast<void*>(GetProcAddress(m, "D3D12SerializeRootSignature"))) : nullptr;
    if (!serialize) return false;
    D3D12_DESCRIPTOR_RANGE srv{D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 3, 0, 0, 0}, uav{D3D12_DESCRIPTOR_RANGE_TYPE_UAV, 3, 0, 0, 0};
    D3D12_ROOT_PARAMETER p[3]{};
    p[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
    p[0].Constants = {0, 0, 12};
    p[1].ParameterType = p[2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
    p[1].DescriptorTable = {1, &srv};
    p[2].DescriptorTable = {1, &uav};
    const D3D12_ROOT_SIGNATURE_DESC d{3, p, 0, nullptr, D3D12_ROOT_SIGNATURE_FLAG_NONE};
    ID3DBlob *blob = nullptr, *errors = nullptr;
    const HRESULT hr = serialize(&d, D3D_ROOT_SIGNATURE_VERSION_1, &blob, &errors);
    if (errors) errors->Release();
    if (FAILED(hr)) return false;
    const bool ok = SUCCEEDED(dev->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&g_root)));
    blob->Release();
    const D3D12_DESCRIPTOR_HEAP_DESC h{D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, kHeapSize, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0};
    if (!ok || !compile(dev, "copy", &g_copy) || !compile(dev, "picture", &g_picture) || !compile(dev, "whole", &g_join) || FAILED(dev->CreateDescriptorHeap(&h, IID_PPV_ARGS(&g_heap)))) return false;
    g_step = dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
    g_readback = buffer(UINT64(kPictureBytes) * kViews * 2, D3D12_HEAP_TYPE_READBACK);
    g_screen_pictures = buffer(UINT64(kPictureBytes) * kViews, D3D12_HEAP_TYPE_DEFAULT);
    g_broken = !g_readback || !g_screen_pictures;
    return !g_broken;
}

DXGI_FORMAT readable(DXGI_FORMAT f) {
    switch (f) {
        case DXGI_FORMAT_D32_FLOAT: case DXGI_FORMAT_R32_TYPELESS: return DXGI_FORMAT_R32_FLOAT;
        case DXGI_FORMAT_D32_FLOAT_S8X24_UINT: case DXGI_FORMAT_R32G8X24_TYPELESS: return DXGI_FORMAT_R32_FLOAT_X8X24_TYPELESS;
        case DXGI_FORMAT_D24_UNORM_S8_UINT: case DXGI_FORMAT_R24G8_TYPELESS: return DXGI_FORMAT_R24_UNORM_X8_TYPELESS;
        case DXGI_FORMAT_D16_UNORM: case DXGI_FORMAT_R16_TYPELESS: return DXGI_FORMAT_R16_UNORM;
        case DXGI_FORMAT_R16G16_TYPELESS: return DXGI_FORMAT_R16G16_FLOAT;
        case DXGI_FORMAT_R32G32_TYPELESS: return DXGI_FORMAT_R32G32_FLOAT;
        case DXGI_FORMAT_R16G16B16A16_TYPELESS: return DXGI_FORMAT_R16G16B16A16_FLOAT;
        case DXGI_FORMAT_R8G8B8A8_TYPELESS: case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return DXGI_FORMAT_R8G8B8A8_UNORM;
        case DXGI_FORMAT_B8G8R8A8_TYPELESS: case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB: return DXGI_FORMAT_B8G8R8A8_UNORM;
        case DXGI_FORMAT_R10G10B10A2_TYPELESS: return DXGI_FORMAT_R10G10B10A2_UNORM;
        default: return f;
    }
}
bool usable(ID3D12Resource* r, UINT x, UINT y, UINT w, UINT h) {
    if (!r || !w || !h) return false;
    const auto d = desc_of(r);
    return d.Dimension == D3D12_RESOURCE_DIMENSION_TEXTURE2D && d.SampleDesc.Count == 1 && d.DepthOrArraySize == 1 && !(d.Flags & D3D12_RESOURCE_FLAG_DENY_SHADER_RESOURCE) &&
           UINT64(x) + w <= d.Width && y + h <= d.Height;
}

struct Constants { UINT w, h, dx, dy, mx, my, mw, mh, cx, cy, cw, ch; };
// Descriptor sets go round: 256 of them outlast every frame still on its way through the GPU.
UINT write_set(ID3D12Resource* depth, ID3D12Resource* motion, ID3D12Resource* color, ID3D12Resource* out_depth, ID3D12Resource* out_motion, ID3D12Resource* picture, UINT first) {
    const UINT set = (g_next_set++ % (kHeapSize / kSetSize)) * kSetSize;
    D3D12_CPU_DESCRIPTOR_HANDLE c = brt::cpu_start(g_heap);
    c.ptr += SIZE_T(set) * g_step;
    const auto next = [&] { const auto h = c; c.ptr += g_step; return h; };
    for (ID3D12Resource* r : {depth, motion, color}) {
        D3D12_SHADER_RESOURCE_VIEW_DESC v{};
        v.Format = r ? readable(desc_of(r).Format) : DXGI_FORMAT_R8G8B8A8_UNORM;
        v.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
        v.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        v.Texture2D.MipLevels = 1;
        g_device->CreateShaderResourceView(r, &v, next());
    }
    for (const auto& [r, f] : {std::pair{out_depth, DXGI_FORMAT_R32_FLOAT}, std::pair{out_motion, DXGI_FORMAT_R16G16_FLOAT}}) {
        D3D12_UNORDERED_ACCESS_VIEW_DESC v{};
        v.Format = f;
        v.ViewDimension = D3D12_UAV_DIMENSION_TEXTURE2D;
        g_device->CreateUnorderedAccessView(r, nullptr, &v, next());
    }
    D3D12_UNORDERED_ACCESS_VIEW_DESC v{};
    v.Format = DXGI_FORMAT_R32_TYPELESS;
    v.ViewDimension = D3D12_UAV_DIMENSION_BUFFER;
    v.Buffer.FirstElement = first;
    v.Buffer.NumElements = kPictureBytes / 4;
    v.Buffer.Flags = D3D12_BUFFER_UAV_FLAG_RAW;
    g_device->CreateUnorderedAccessView(picture, nullptr, &v, next());
    return set;
}
void run(ID3D12GraphicsCommandList* list, ID3D12PipelineState* pso, UINT set, const Constants& c, UINT x, UINT y) {
    D3D12_GPU_DESCRIPTOR_HANDLE g;
#if defined(__MINGW32__)
    g_heap->GetGPUDescriptorHandleForHeapStart(&g);
#else
    g = g_heap->GetGPUDescriptorHandleForHeapStart();
#endif
    g.ptr += UINT64(set) * g_step;
    list->SetDescriptorHeaps(1, &g_heap);
    list->SetComputeRootSignature(g_root);
    list->SetPipelineState(pso);
    list->SetComputeRoot32BitConstants(0, sizeof(c) / 4, &c, 0);
    list->SetComputeRootDescriptorTable(1, g);
    g.ptr += UINT64(3) * g_step;
    list->SetComputeRootDescriptorTable(2, g);
    list->Dispatch(x, y, 1);
}
D3D12_RESOURCE_BARRIER change(ID3D12Resource* r, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to) {
    D3D12_RESOURCE_BARRIER b{};
    b.Transition = {r, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, from, to};
    return b;
}

bool shown(const pfs::SplitView& v) { return v.w >= 64 && v.h >= 64 && v.x >= 0 && v.y >= 0; }
bool same_size(const pfs::SplitView& v, unsigned w, unsigned h) { return std::abs(v.w - int(w)) <= 2 && std::abs(v.h - int(h)) <= 2; }
// Windows can scale the window, and the game counts in the other pixels then: a view of the same shape will do when no size fits.
bool same_shape(const pfs::SplitView& v, unsigned w, unsigned h) {
    const double x = double(w) / v.w, y = double(h) / v.h;
    return x > 0.3 && x < 4 && std::abs(x / y - 1) < 0.02;
}
bool fits(const pfs::SplitPacket& p, int view, unsigned w, unsigned h) {
    if (!shown(p.view[view])) return false;
    if (same_size(p.view[view], w, h)) return true;
    for (int i = 0; i < p.count; ++i) if (shown(p.view[i]) && same_size(p.view[i], w, h)) return false;
    return same_shape(p.view[view], w, h);
}
std::string layout_of(const pfs::SplitPacket& p) {
    std::string s = std::to_string(p.width) + "x" + std::to_string(p.height);
    for (int i = 0; i < p.count; ++i) s += " " + std::to_string(p.view[i].x) + "," + std::to_string(p.view[i].y) + "," + std::to_string(p.view[i].w) + "," + std::to_string(p.view[i].h);
    return s;
}
bool fresh(const pfs::SplitPacket& p) { return p.on && p.count > 0 && ms_since(g_packet_at.load()) < 500; }

// The slots captured lately, in the order the game drew them.
int live(Slot* out[kViews]) {
    int n = 0;
    for (Slot& s : g_slots) if (s.handle && s.frame + 8 >= g_frame && ms_since(s.at) < 500) out[n++] = &s;
    std::sort(out, out + n, [](const Slot* a, const Slot* b) { return a->order < b->order; });
    return n;
}
Slot* slot_of(int view, Slot* const* slots, int n) {
    for (int i = 0; i < n; ++i) if (g_known && slots[i]->handle == g_known_handle[view] && slots[i]->nth == g_known_nth[view]) return slots[i];
    return nullptr;
}

void forget() {
    g_known = false;
    g_unknown_since = 0;
    bury(g_whole.depth); bury(g_whole.motion); g_whole = {};
    g_rounds = 0;
    std::memset(g_score, 0, sizeof(g_score));
    g_round.open = false;
    g_round.next = 0;
    for (Fed& f : g_last) f = {};
}

// Reads a finished round and decides which slot draws which view.
void judge() {
    Slot* slots[kViews];
    const int n = live(slots);
    const pfs::SplitPacket& p = g_round.layout;
    float pictures[2 * kViews][kCells * kCells];
    void* at = nullptr;
    const D3D12_RANGE all{0, SIZE_T(kPictureBytes) * kViews * 2}, none{0, 0};
    if (FAILED(g_readback->Map(0, &all, &at))) return;
    std::memcpy(pictures, at, sizeof(pictures));
    g_readback->Unmap(0, &none);
    // Hidden views (one player alone in the full window) draw almost nothing and need no partner.
    int views[kViews], count = 0;
    for (int i = 0; i < p.count; ++i) if (shown(p.view[i])) views[count++] = i;
    bool ok[8][8] = {};
    float score[8][8] = {};
    ++g_rounds;
    for (int v = 0; v < count; ++v)
        for (int s = 0; s < n; ++s) {
            ok[v][s] = fits(p, views[v], slots[s]->out_width, slots[s]->out_height) && slots[s]->round == g_round.number;
            float& sum = g_score[views[v]][slots[s] - g_slots];
            if (ok[v][s]) sum += pfs::likeness(pictures[slots[s] - g_slots], pictures[kViews + views[v]], kCells * kCells);
            score[v][s] = sum / float(g_rounds);
        }
    int pick[8] = {};
    float margin = 0;
    const int ways = pfs::assign_views(count, n, ok, score, pick, margin);
    if (!ways) return;
    // Two players side by side can look at nearly the same picture: after a while the best guess has to do.
    if (ways > 1 && margin < 0.15f && (g_rounds < 6 || g_known)) return;
    bool same = g_known;
    for (int v = 0; v < count; ++v) same = same && g_known_handle[views[v]] == slots[pick[v]]->handle && g_known_nth[views[v]] == slots[pick[v]]->nth;
    if (same) return;
    std::string text;
    for (int v = 0; v < count; ++v) {
        g_known_handle[views[v]] = slots[pick[v]]->handle;
        g_known_nth[views[v]] = slots[pick[v]]->nth;
        char b[96];
        std::snprintf(b, sizeof(b), "%s view %d is upscaler %d (%ux%u, likeness %.2f)", v ? "," : "", views[v] + 1, pick[v] + 1, slots[pick[v]]->out_width, slots[pick[v]]->out_height, double(score[v][pick[v]]));
        text += b;
    }
    g_known = true;
    for (Fed& f : g_last) f.valid = false;
    note(Log::info, "split screen:%s; %s", text.c_str(), ways == 1 ? "only one way fits the sizes" : margin < 0.15f ? "the views look alike, this is the best guess" : "found by comparing the pictures");
}

// The pictures can't be compared (a format that can't be read, say): the game draws its views in their order.
bool by_order(const pfs::SplitPacket& p, const int* views, int count, Slot* const* slots, int n) {
    bool used[kViews] = {};
    int pick[kViews];
    for (int v = 0; v < count; ++v) {
        pick[v] = -1;
        for (int s = 0; s < n && pick[v] < 0; ++s) if (!used[s] && fits(p, views[v], slots[s]->out_width, slots[s]->out_height)) pick[v] = s;
        if (pick[v] < 0) return false;
        used[pick[v]] = true;
    }
    for (int v = 0; v < count; ++v) { g_known_handle[views[v]] = slots[pick[v]]->handle; g_known_nth[views[v]] = slots[pick[v]]->nth; }
    for (Fed& f : g_last) f.valid = false;
    note(Log::warning, "split screen: the pictures of the views can't be told apart; taking them in the order they are drawn");
    return g_known = true;
}

sl::DLSSGOptions wanted(int pictures) {
    sl::DLSSGOptions o{};
    o.mode = sl::DLSSGMode::eOn;
    o.numFramesToGenerate = uint32_t(std::max(1, pictures));
    // What the mod asked for its own viewport, where it is known: the same for every view.
    if (g_theirs.known && g_theirs.options.mode != sl::DLSSGMode::eOff) {
        if (!g_joined) o.mode = g_theirs.options.mode;   // the second way is the plain one: a fixed number of pictures
        o.numFramesToGenerate = std::max(1u, g_theirs.options.numFramesToGenerate);
        o.queueParallelismMode = g_theirs.options.queueParallelismMode;
        o.dynamicTargetFrameRate = g_theirs.options.dynamicTargetFrameRate;
        o.structVersion = std::min<size_t>(o.structVersion, g_theirs.options.structVersion);
    }
    return o;
}

void stop() {
    if (!g_feeding) return;
    const Own own;
    for (int i = 0; i < g_fed_views; ++i) {
        sl::DLSSGOptions off{};
        g_api.options(sl::ViewportHandle(g_fed_first + uint32_t(i)), off);
    }
    if (g_theirs.seen) {
        sl::DLSSGOptions back = g_theirs.options;
        if (!g_theirs.known) { back.mode = g_packet.pictures ? sl::DLSSGMode::eOn : sl::DLSSGMode::eOff; back.numFramesToGenerate = uint32_t(std::max(1, g_packet.pictures)); }
        g_api.options(sl::ViewportHandle(g_theirs.viewport), back);
    }
    if (g_fed_views) note(Log::info, "split screen: frame generation for %s ended", g_fed_first == kWholeViewport ? "the whole window" : (std::to_string(g_fed_views) + " views").c_str());
    g_feeding = false;
    g_fed_views = 0;
    g_told = -1;
    g_status.feeding = g_status.works = false;
    g_status.shown = 0;
    g_poor_since = 0;
    for (Fed& f : g_last) f = {};
}

int64_t seconds(double s) { return int64_t(s * patience * double(qpc_freq())); }

// This way didn't work: the other one, once. False when both were tried.
bool other_way(const char* why) {
    if (g_tried_both || g_proven) return false;
    stop();
    g_tried_both = true;
    g_joined = !g_joined;
    g_quiet_until = qpc_now() + seconds(1);
    note(Log::warning, "split screen: %s; trying it %s", why, g_joined ? "with the whole window as one picture" : "with one viewport for each player");
    say("trying another way");
    return true;
}
void both_ways_again() {
    g_tried_both = false;
    if (!g_proven) g_joined = false;
}

void set(sl::float4x4& to, const pfs::Mat& m) {
    for (int i = 0; i < 4; ++i) to.row[i] = {float(m.m[i][0]), float(m.m[i][1]), float(m.m[i][2]), float(m.m[i][3])};
}

bool is_cut(int view, const Slot& s) {
    const pfs::SplitView& cam = s.cameras.view[view];
    const Fed& last = g_last[view];
    if (s.reset || !last.valid) return true;
    double d = 0;
    for (int k = 0; k < 3; ++k) { const double x = double(cam.pos[k]) - last.camera.pos[k]; d += x * x; }
    return d > 400;   // a jump to another place, not a drive
}

sl::Constants constants_of(const pfs::SplitView& cam, const pfs::SplitView& before, const Slot& s, bool reset) {
    const pfs::Lens l = pfs::lens_of(cam, s.cameras.near_plane, s.inverted), lb = pfs::lens_of(before, s.cameras.near_plane, s.inverted);
    sl::Constants c{};
    set(c.cameraViewToClip, pfs::view_to_clip(l));
    set(c.clipToCameraView, pfs::clip_to_view(l));
    pfs::Mat one;
    for (int i = 0; i < 4; ++i) one.m[i][i] = 1;
    set(c.clipToLensClip, one);
    set(c.clipToPrevClip, pfs::clip_to_clip(cam, l, before, lb));
    set(c.prevClipToClip, pfs::clip_to_clip(before, lb, cam, l));
    c.jitterOffset = {s.jitter_x, s.jitter_y};
    c.mvecScale = {s.scale_x, s.scale_y};
    c.cameraPinholeOffset = {0, 0};
    c.cameraPos = {cam.pos[0], cam.pos[1], cam.pos[2]};
    c.cameraUp = {cam.up[0], cam.up[1], cam.up[2]};
    c.cameraRight = {cam.right[0], cam.right[1], cam.right[2]};
    c.cameraFwd = {cam.fwd[0], cam.fwd[1], cam.fwd[2]};
    c.cameraNear = s.cameras.near_plane;
    c.cameraFar = 20000;
    c.cameraFOV = cam.fov;
    c.cameraAspectRatio = float(cam.w) / float(cam.h);
    c.motionVectorsInvalidValue = 0;
    c.depthInverted = s.inverted ? sl::eTrue : sl::eFalse;
    c.cameraMotionIncluded = sl::eTrue;
    c.motionVectors3D = sl::eFalse;
    c.reset = reset ? sl::eTrue : sl::eFalse;
    c.motionVectorsJittered = s.jittered ? sl::eTrue : sl::eFalse;
    return c;
}

int hand_over(sl::FrameToken& token, uint32_t number, const sl::ResourceTag* tags, uint32_t count, const sl::Constants& c) {
    const sl::ViewportHandle viewport(number);
    int r = g_api.tag_for_frame ? g_api.tag_for_frame(token, viewport, tags, count, nullptr) : -1;
    if (r && g_api.tag) r = g_api.tag(viewport, tags, count, nullptr);   // Streamline was started without tags per frame
    if (r) return 1000 + r;
    r = g_api.constants(c, token, viewport);
    return r ? 2000 + r : 0;
}

// The window as one picture. No single camera fits it, so the motion alone tells what moves, that of the cameras included.
int feed_whole(sl::FrameToken& token, const pfs::SplitPacket& now, const int* views, const Slot* const* pick, int count) {
    bool reset = false;
    for (int i = 0; i < count; ++i) reset = is_cut(views[i], *pick[i]) || reset;
    pfs::SplitView cam = pick[0]->cameras.view[views[0]];
    cam.w = now.width; cam.h = now.height;
    sl::Constants c = constants_of(cam, cam, *pick[0], reset);
    c.mvecScale = {1, 1};
    const sl::Extent all{0, 0, g_whole.w, g_whole.h};
    sl::Resource depth(sl::ResourceType::eTex2d, g_whole.depth, uint32_t(kRead)), motion(sl::ResourceType::eTex2d, g_whole.motion, uint32_t(kRead));
    const sl::ResourceTag tags[] = {
        {&depth, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &all},
        {&motion, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &all},
    };
    if (const int r = hand_over(token, kWholeViewport, tags, 2, c)) return r;
    for (int i = 0; i < count; ++i) g_last[views[i]] = {pick[i]->cameras.view[views[i]], true};
    return 0;
}

int feed_view(int number, sl::FrameToken& token, const pfs::SplitPacket& now, int view, const Slot& s) {
    const pfs::SplitView &place = now.view[view], &cam = s.cameras.view[view];
    Fed& last = g_last[view];
    const bool reset = is_cut(view, s);
    const sl::Constants c = constants_of(cam, reset ? cam : last.camera, s, reset);

    const double fx = double(g_screen_width) / now.width, fy = double(g_screen_height) / now.height;   // 1, unless Windows scales the window
    sl::Extent where{};
    where.left = uint32_t(std::lround(place.x * fx)); where.top = uint32_t(std::lround(place.y * fy));
    where.width = std::min(uint32_t(std::lround(place.w * fx)), g_screen_width - std::min(where.left, g_screen_width));
    where.height = std::min(uint32_t(std::lround(place.h * fy)), g_screen_height - std::min(where.top, g_screen_height));
    const sl::Extent drawn{0, 0, s.width, s.height};
    sl::Resource depth(sl::ResourceType::eTex2d, s.depth, uint32_t(kRead)), motion(sl::ResourceType::eTex2d, s.motion, uint32_t(kRead));
    const sl::ResourceTag tags[] = {
        {&depth, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &drawn},
        {&motion, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &drawn},
        {nullptr, sl::kBufferTypeBackbuffer, sl::ResourceLifecycle::eValidUntilPresent, &where},
    };
    if (const int r = hand_over(token, kFirstViewport + uint32_t(number), tags, 3, c)) return r;
    last = {cam, true};
    return 0;
}

const char* trouble(uint32_t status) {
    if (status & 1) return "DLSS says the views are too small for frame generation";
    if (status & 2) return "DLSS says Reflex isn't running; turn it on in the mod's menu";
    if (status & 4) return "DLSS says the picture format isn't supported";
    if (status & 8) return "DLSS says the camera values are invalid";
    return "DLSS reports a problem";
}

void feed(sl::FrameToken* token, uint32_t index) {   // token: null when only the frame's number is known
    const pfs::SplitPacket p = g_packet;
    const bool here = fresh(p);
    g_status.on = here;
    g_status.views = here ? p.count : 0;
    g_status.pictures = here ? p.pictures : 0;
    if (!here) { stop(); say(""); return; }
    if (!p.pictures) { stop(); say("frame generation is off"); return; }
    if (!g_have_api) { say("frame generation isn't loaded; it needs Zip's DLSS mod, DirectX 12 and frame generation on when the game starts"); return; }
    const std::string key = layout_of(p);
    if (key != g_layout_key || p.hold) {   // the views or the window are being rebuilt
        if (key != g_layout_key) { note(Log::info, "split screen: %d views in %s", p.count, key.c_str()); forget(); }
        g_layout_key = key;
        g_quiet_until = qpc_now() + qpc_freq();
        both_ways_again();
        stop();
    }
    if (qpc_now() < g_quiet_until) { say("waiting for the views to settle"); return; }
    if (!g_screen_width || !p.width || !p.height) { say("waiting for the first picture"); return; }

    int views[kViews], count = 0;
    for (int i = 0; i < p.count; ++i) if (shown(p.view[i])) views[count++] = i;
    if (!count) { stop(); say("no view is large enough"); return; }
    if (!g_joined && g_api.max_viewports && unsigned(count) > g_api.max_viewports) {
        stop();
        g_joined = g_tried_both = true;
        note(Log::info, "split screen: this DLSS takes %u views, the split screen has %d: the whole window is handed over as one picture", g_api.max_viewports, count);
    }
    Slot* slots[kViews];
    const int n = live(slots);
    if (n < count) {
        if (ms_since(g_fed_at) > 500) stop();
        const std::string size = std::to_string(g_refused.width) + "x" + std::to_string(g_refused.height);
        say(n ? "DLSS runs in " + std::to_string(n) + " of " + std::to_string(count) + " views" : g_refused.buffers ? "DLSS runs, but its depth or motion can't be read" :
            g_refused.size ? "DLSS runs at " + size + ", which is no view's size" : "no view runs DLSS; pick DLSS or DLAA as the upscaler");
        return;
    }
    if (!g_known) {
        if (!g_unknown_since) g_unknown_since = qpc_now();
        if (qpc_now() - g_unknown_since < seconds(8) || !by_order(p, views, count, slots, n)) { say("finding out which picture belongs to which player"); return; }
    }
    g_unknown_since = 0;
    const Slot* pick[kViews];
    for (int i = 0; i < count; ++i) {
        pick[i] = slot_of(views[i], slots, n);
        if (!pick[i] || !pick[i]->depth || views[i] >= pick[i]->cameras.count) { forget(); stop(); say("finding out which picture belongs to which player"); return; }
        // This frame drew nothing new (the game skipped the view): Streamline then shows the real picture only.
        if (pick[i]->frame + 1 < g_frame) { for (Fed& f : g_last) f.valid = false; return; }
        if (g_joined && (!g_whole.depth || g_whole.frame[views[i]] + 1 < g_frame)) return;   // put together from the next frame on
    }
    if (const uint32_t id = g_their_viewport; !g_theirs.seen && id != ~0u) { g_theirs.seen = true; g_theirs.viewport = id; }
    const Own own;
    if (int r = token ? 0 : g_api.new_token(token, &index); r || !token) { say("Streamline gives no frame number (" + std::to_string(r) + ")"); return; }
    const sl::DLSSGOptions o = wanted(p.pictures);
    const int ports = g_joined ? 1 : count;
    if (!g_feeding || g_fed_views != ports || g_told != int(o.mode) * 100 + int(o.numFramesToGenerate)) {
        if (g_feeding && g_fed_views != ports) stop();
        g_fed_first = g_joined ? kWholeViewport : kFirstViewport;
        if (g_theirs.seen) { sl::DLSSGOptions off{}; g_api.options(sl::ViewportHandle(g_theirs.viewport), off); }
        for (int i = 0; i < ports; ++i)
            if (const int r = g_api.options(sl::ViewportHandle(g_fed_first + uint32_t(i)), o)) {
                const std::string text = "Streamline refused frame generation for " + (g_joined ? "the window" : "view " + std::to_string(views[i] + 1)) + " (" + std::to_string(r) + ")";
                g_feeding = true; g_fed_views = i;
                if (other_way(text.c_str())) return;
                stop();
                g_quiet_until = qpc_now() + seconds(5);
                g_proven = false;
                both_ways_again();
                say(text);
                return;
            }
        g_feeding = true;
        g_fed_views = ports;
        g_told = int(o.mode) * 100 + int(o.numFramesToGenerate);
        note(Log::info, "split screen: frame generation for %d views%s, mode %d, %u pictures between two", count, g_joined ? " as one picture" : "", int(o.mode), o.numFramesToGenerate);
    }
    int bad = g_joined ? feed_whole(*token, p, views, pick, count) : 0;
    for (int i = 0; !g_joined && i < count && !bad; ++i) bad = feed_view(i, *token, p, views[i], *pick[i]);
    if (bad) {
        if (++g_fail == 1 || g_fail == 100) note(Log::warning, "split screen: Streamline refused %s of a view (%d), %d times", bad < 2000 ? "the buffers" : "the camera", bad % 1000, g_fail);
        if (g_fail > 100) { if (!other_way("the views were refused")) { stop(); g_quiet_until = qpc_now() + seconds(10); } g_fail = 0; }
        return;
    }
    g_fail = 0;
    g_fed_at = qpc_now();
    g_status.feeding = true;
    if (ms_since(g_state_at) < 1000) { if (g_status.state.empty()) say("starting"); return; }
    g_state_at = qpc_now();
    uint32_t wrong = 0;
    int most = 0;
    for (int i = 0; g_api.state && i < ports; ++i) {
        sl::DLSSGState st{};
        if (g_api.state(sl::ViewportHandle(g_fed_first + uint32_t(i)), st, nullptr)) continue;
        wrong |= uint32_t(st.status);
        most = std::max(most, int(st.numFramesActuallyPresented));
    }
    g_status.shown = most;
    if (most > 1 || wrong || !g_api.state) g_poor_since = 0; else if (!g_poor_since) g_poor_since = qpc_now();
    const bool poor = g_poor_since && qpc_now() - g_poor_since > seconds(5);   // the first pictures take a moment
    g_status.works = !wrong && !poor;
    if (most > 1 && !wrong) g_proven = true;
    // Reflex and the picture's format are the same either way.
    if (poor && !(wrong & 6) && other_way(wrong ? trouble(wrong) : "DLSS shows no generated pictures")) return;
    say(wrong ? trouble(wrong) : poor ? "DLSS gets every view, but shows no generated pictures" : "frame generation runs in every view");
}

// Puts one view's depth and motion into the window's.
void join(ID3D12GraphicsCommandList* list, int view, const Slot& s) {
    const pfs::SplitView& v = g_packet.view[view];
    if (g_packet.width < v.w || g_packet.height < v.h) return;
    if (!g_whole.depth) {
        const double scale = std::min(1.0, double(s.width) / v.w);   // the window at the views' resolution
        g_whole.w = std::max(1u, UINT(std::lround(g_packet.width * scale)));
        g_whole.h = std::max(1u, UINT(std::lround(g_packet.height * scale)));
        g_whole.depth = texture(g_whole.w, g_whole.h, DXGI_FORMAT_R32_FLOAT, kRead, true);
        g_whole.motion = texture(g_whole.w, g_whole.h, DXGI_FORMAT_R16G16_FLOAT, kRead, true);
        if (!g_whole.depth || !g_whole.motion) { bury(g_whole.depth); bury(g_whole.motion); g_whole = {}; return; }
    }
    const double fx = double(g_whole.w) / g_packet.width, fy = double(g_whole.h) / g_packet.height;
    const UINT x = UINT(std::lround(v.x * fx)), y = UINT(std::lround(v.y * fy));
    const UINT right = std::min(UINT(std::lround((v.x + v.w) * fx)), g_whole.w), bottom = std::min(UINT(std::lround((v.y + v.h) * fy)), g_whole.h);
    if (x >= right || y >= bottom) return;
    const float share[2] = {s.scale_x * float(v.w) / float(g_packet.width), s.scale_y * float(v.h) / float(g_packet.height)};
    Constants c{right - x, bottom - y, x, y, 0, 0, s.width, s.height, 0, 0, 0, 0};
    std::memcpy(&c.cx, share, sizeof(share));
    D3D12_RESOURCE_BARRIER b[2] = {change(g_whole.depth, kRead, D3D12_RESOURCE_STATE_UNORDERED_ACCESS), change(g_whole.motion, kRead, D3D12_RESOURCE_STATE_UNORDERED_ACCESS)};
    list->ResourceBarrier(2, b);
    run(list, g_join, write_set(s.depth, s.motion, nullptr, g_whole.depth, g_whole.motion, nullptr, 0), c, (c.w + 7) / 8, (c.h + 7) / 8);
    for (auto& t : b) std::swap(t.Transition.StateBefore, t.Transition.StateAfter);
    list->ResourceBarrier(2, b);
    g_whole.frame[view] = g_frame;
}

// The mod announces its frames to Streamline from the main view, which isn't drawn in split screen. Without announced frames
// Streamline generates nothing. When none came for a while, this announces them: right after the last view of a frame was upscaled.
bool alone() { return g_have_api && g_api.marker && ms_since(std::max(g_marker_at, g_since.load())) > 1500; }
void own_end() {
    if (g_own_token) { const Own own; g_api.marker(5, *g_own_token); }   // ePresentEnd
    g_own_token = nullptr;
}
void own_frame() {
    int want = 0, have = 0;
    for (int i = 0; i < g_packet.count; ++i) want += shown(g_packet.view[i]);
    for (const Slot& s : g_slots) have += s.handle && s.frame == g_frame;
    if (!want || have < want) return;
    const Own own;
    own_end();
    if (!g_own_frames++) {
        note(Log::info, "split screen: nobody announces frames to Streamline, so the add-on does");
        if (g_api.reflex) {   // frame generation needs it on
            sl::ReflexOptions o{};
            o.mode = sl::ReflexMode::eLowLatency;
            if (const int r = g_api.reflex(o)) note(Log::warning, "split screen: Reflex can't be switched on (%d)", r);
        }
    }
    sl::FrameToken* token = nullptr;
    if (const int r = g_api.new_token(token, nullptr); r || !token) { ++g_frame; say("Streamline gives no frame number (" + std::to_string(r) + ")"); return; }
    if (g_api.sleep) g_api.sleep(*token);
    for (uint32_t m = 0; m < 3; ++m) g_api.marker(m, *token);   // simulation start and end, render start
    feed(token, 0);
    ++g_frame;
    g_api.marker(3, *token);   // render end
    g_api.marker(4, *token);   // present start
    g_own_token = token;
}

}  // namespace

double patience = 1;

void set_api(const Api& api) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_api = api;
    g_own_token = nullptr;
    g_proven = false;
    both_ways_again();
    g_have_api = api.new_token && (api.tag_for_frame || api.tag) && api.constants && api.options;
    if (g_have_api) note(Log::info, "split screen: Streamline's frame generation found, up to %u views (0: it doesn't say)", api.max_viewports);
}
bool has_api() { return g_have_api; }
bool own_call() { return t_own; }
void seen(Seen what) { if (!t_own && g_on) ++g_counts[int(what)]; }
void note_viewport(uint32_t id) { if (!t_own) g_their_viewport = id; }
bool active() { return g_on.load() && ms_since(g_packet_at.load()) < 500; }

void on_packet(const pfs::SplitPacket& packet) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_packet = packet;
    g_packet_at = qpc_now();
    const bool on = packet.on && packet.count > 0;
    if (on && !g_on) { both_ways_again(); for (auto& c : g_counts) c = 0; g_since = qpc_now(); g_refused = {}; g_own_frames = 0; }
    if (!on && g_own_token) { own_end(); stop(); say(""); }   // nobody else would
    g_on = on;
}

void on_upscaled(ID3D12GraphicsCommandList* list, const Upscaled& u) {
    if (!active() || !list || !u.handle) return;
    seen(Seen::upscaled);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_packet.pictures || !g_have_api) return;
    const auto type = list->GetType();
    if (type != D3D12_COMMAND_LIST_TYPE_DIRECT && type != D3D12_COMMAND_LIST_TYPE_COMPUTE) return;
    bool any = false;
    for (int i = 0; i < g_packet.count; ++i) any = any || fits(g_packet, i, u.out_width, u.out_height);
    if (!any) { ++g_refused.size; g_refused.width = u.out_width; g_refused.height = u.out_height; return; }
    if (!usable(u.depth, u.depth_x, u.depth_y, u.width, u.height) || !usable(u.motion, u.motion_x, u.motion_y, u.motion_width, u.motion_height)) {
        if (!g_refused.buffers++) {
            const auto d = desc_of(u.depth), m = desc_of(u.motion);
            note(Log::warning, "split screen: can't read the upscaler's buffers: depth %llux%u format %d flags 0x%x samples %u, motion %llux%u format %d flags 0x%x, drawn %ux%u", static_cast<unsigned long long>(d.Width), d.Height,
                 int(d.Format), unsigned(d.Flags), d.SampleDesc.Count, static_cast<unsigned long long>(m.Width), m.Height, int(m.Format), unsigned(m.Flags), u.width, u.height);
        }
        return;
    }
    ID3D12Device* dev = nullptr;
    if (FAILED(list->GetDevice(IID_PPV_ARGS(&dev)))) return;
    dev->Release();   // the list keeps it alive
    if (!prepare(dev)) return;

    // One handle called again is another view only while there are fewer handles than views; otherwise it is the next frame already.
    int nth = 0, others = 0, seen = 0;
    for (const Slot& s : g_slots) {
        if (!s.handle || s.frame + 8 < g_frame) continue;
        if (s.handle != u.handle) ++others; else if (s.frame == g_frame) ++seen;
    }
    if (others + seen < std::max(1, g_packet.count)) nth = seen;
    Slot* s = nullptr;
    for (Slot& o : g_slots) if (o.handle == u.handle && o.nth == nth) s = &o;
    if (!s) for (Slot& o : g_slots) if (!o.handle || o.frame + 60 < g_frame) { bury(o); s = &o; break; }
    if (!s) return;
    if (!s->depth || s->width != u.width || s->height != u.height) {
        bury(*s);
        s->depth = texture(u.width, u.height, DXGI_FORMAT_R32_FLOAT, kRead, true);
        s->motion = texture(u.width, u.height, DXGI_FORMAT_R16G16_FLOAT, kRead, true);
        s->picture = buffer(kPictureBytes, D3D12_HEAP_TYPE_DEFAULT);
        if (!s->depth || !s->motion || !s->picture) { bury(*s); return; }
        for (auto& v : g_score) v[s - g_slots] = 0;
    }
    s->handle = u.handle; s->nth = nth;
    s->width = u.width; s->height = u.height; s->out_width = u.out_width; s->out_height = u.out_height;
    // DLSS counts pixels of the motion buffer's resolution, Streamline shares of the whole view.
    s->scale_x = u.scale_x / float(u.motion_width); s->scale_y = u.scale_y / float(u.motion_height);
    s->jitter_x = u.jitter_x; s->jitter_y = u.jitter_y;
    s->inverted = u.inverted; s->jittered = u.jittered; s->reset = u.reset;
    s->order = ++g_order; s->frame = g_frame; s->at = qpc_now();
    s->cameras = g_packet;

    const bool look = g_round.open && !g_round.screen_done && s->round != g_round.number && usable(u.color, u.color_x, u.color_y, u.width, u.height);
    const UINT set = write_set(u.depth, u.motion, look ? u.color : nullptr, s->depth, s->motion, s->picture, 0);
    const Constants c{u.width, u.height, u.depth_x, u.depth_y, u.motion_x, u.motion_y, u.motion_width, u.motion_height, u.color_x, u.color_y, u.width, u.height};
    D3D12_RESOURCE_BARRIER b[2] = {change(s->depth, kRead, D3D12_RESOURCE_STATE_UNORDERED_ACCESS), change(s->motion, kRead, D3D12_RESOURCE_STATE_UNORDERED_ACCESS)};
    list->ResourceBarrier(2, b);
    run(list, g_copy, set, c, (u.width + 7) / 8, (u.height + 7) / 8);
    for (auto& x : b) std::swap(x.Transition.StateBefore, x.Transition.StateAfter);
    list->ResourceBarrier(2, b);
    if (look) {
        s->round = g_round.number;
        auto p = change(s->picture, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        list->ResourceBarrier(1, &p);
        run(list, g_picture, set, c, 2, 2);
        p = change(s->picture, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COPY_SOURCE);
        list->ResourceBarrier(1, &p);
        list->CopyBufferRegion(g_readback, UINT64(s - g_slots) * kPictureBytes, s->picture, 0, kPictureBytes);
        p = change(s->picture, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_COMMON);
        list->ResourceBarrier(1, &p);
    }
    if (g_joined && g_known)
        for (int i = 0; i < g_packet.count; ++i)
            if (shown(g_packet.view[i]) && g_known_handle[i] == s->handle && g_known_nth[i] == s->nth) { join(list, i, *s); break; }
    if (alone()) own_frame();
}

void on_present_start(uint32_t index) {
    if (t_own) return;
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_feeding && !fresh(g_packet)) { if (g_status.on) { g_status = {}; } return; }
    g_marker_at = qpc_now();
    own_end();   // the mod is back
    feed(nullptr, index);
    ++g_frame;
}

bool on_options(const sl::ViewportHandle& viewport, const sl::DLSSGOptions& options, sl::DLSSGOptions& instead) {
    if (t_own) return false;
    seen(Seen::options);
    std::lock_guard<std::mutex> lock(g_mutex);
    // Only the fields its version has; the rest keeps our defaults.
    sl::DLSSGOptions o{};
    o.structVersion = std::min(options.structVersion, o.structVersion);
    o.mode = options.mode; o.numFramesToGenerate = options.numFramesToGenerate; o.flags = options.flags;
    o.dynamicResWidth = options.dynamicResWidth; o.dynamicResHeight = options.dynamicResHeight; o.numBackBuffers = options.numBackBuffers;
    o.mvecDepthWidth = options.mvecDepthWidth; o.mvecDepthHeight = options.mvecDepthHeight; o.colorWidth = options.colorWidth; o.colorHeight = options.colorHeight;
    o.colorBufferFormat = options.colorBufferFormat; o.mvecBufferFormat = options.mvecBufferFormat; o.depthBufferFormat = options.depthBufferFormat;
    o.hudLessBufferFormat = options.hudLessBufferFormat; o.uiBufferFormat = options.uiBufferFormat; o.onErrorCallback = options.onErrorCallback;
    if (options.structVersion >= 3) o.queueParallelismMode = options.queueParallelismMode;
    if (options.structVersion >= 4) o.enableUserInterfaceRecomposition = options.enableUserInterfaceRecomposition;
    if (options.structVersion >= 5) o.dynamicTargetFrameRate = options.dynamicTargetFrameRate;
    const uint32_t id = viewport;
    if (!g_theirs.known || g_theirs.viewport != id || g_theirs.options.mode != o.mode || g_theirs.options.numFramesToGenerate != o.numFramesToGenerate)
        note(Log::info, "Streamline: frame generation of viewport %u is set to mode %d, %u pictures between two", id, int(o.mode), o.numFramesToGenerate);
    g_theirs = {true, true, id, o};
    if (!g_feeding) return false;
    instead = o;
    instead.mode = sl::DLSSGMode::eOff;   // its inputs are of a view nobody sees now
    return true;
}

void on_present(ID3D12CommandQueue* queue, ID3D12Resource* back) {
    seen(Seen::present);
    if (!g_on.load() && !g_device) return;
    // Streamline can present on a thread of its own while feed() is inside Streamline: never wait for it here.
    const std::unique_lock<std::mutex> lock(g_mutex, std::try_to_lock);
    if (!lock.owns_lock()) return;
    ++g_presents;
    for (size_t i = 0; i < g_graves.size();)
        if (g_presents - g_graves[i].present > 60 && ms_since(g_graves[i].at) > 2000) { g_graves[i].what->Release(); g_graves[i] = g_graves.back(); g_graves.pop_back(); }
        else ++i;
    if (!back || !queue) return;
    const auto d = desc_of(back);
    g_screen_width = UINT(d.Width); g_screen_height = d.Height;
    if (!fresh(g_packet)) {
        // The memory goes back to the game some time after the split screen ended.
        if (ms_since(g_packet_at.load()) > 3000 || !g_packet.on) { bury(g_whole.depth); bury(g_whole.motion); g_whole = {}; }
        if (ms_since(g_packet_at.load()) > 3000 || !g_packet.on) for (Slot& s : g_slots) if (s.handle) bury(s);
        g_round.open = false;
        return;
    }
    if (g_own_token && ms_since(g_marker_at) > 1000 && ms_since(g_fed_at) > 1000) stop();   // the views aren't drawn any more
    if (ms_since(g_marker_at) > 1000 && !alone()) {   // nobody announces frames, so feed() doesn't run
        ++g_frame;
        g_status.on = true;
        g_status.views = g_packet.count;
        g_status.pictures = g_packet.pictures;
        g_status.feeding = false;
        say(!g_packet.pictures ? "frame generation is off" : !g_have_api ? "frame generation isn't loaded; it needs Zip's DLSS mod, DirectX 12 and frame generation on when the game starts"
                                                                         : "the DLSS mod announces no frames in split screen, so frame generation can't start");
    }
    if (!g_device || g_broken || !g_packet.pictures) return;
    if (g_round.open && g_round.screen_done) {
        if (g_presents - g_round.present < 16 || ms_since(g_round.at) < 100) return;
        g_round.open = false;
        if (layout_of(g_round.layout) == layout_of(g_packet)) judge();
        g_round.next = qpc_now() + (g_known ? 5 : 0) * qpc_freq();
        return;
    }
    if (!g_round.open) {
        if (qpc_now() < g_round.next) return;
        ++g_round.number;
        g_round.open = true; g_round.screen_done = false;
        g_round.at = qpc_now();
        return;
    }
    // Every visible view has left its picture: now the window's.
    Slot* slots[kViews];
    const int n = live(slots);
    int taken = 0, count = 0;
    for (int i = 0; i < n; ++i) taken += slots[i]->round == g_round.number;
    for (int i = 0; i < g_packet.count; ++i) count += shown(g_packet.view[i]);
    if (!taken || taken < count) return;
    if (!g_list) {
        if (FAILED(g_device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&g_allocator))) ||
            FAILED(g_device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, g_allocator, nullptr, IID_PPV_ARGS(&g_list)))) { g_broken = true; return; }
        g_list->Close();
    }
    if (g_screen) { const auto s = desc_of(g_screen); if (s.Width != d.Width || s.Height != d.Height || s.Format != d.Format) bury(g_screen); }
    if (!g_screen) g_screen = texture(UINT(d.Width), d.Height, d.Format, D3D12_RESOURCE_STATE_COPY_DEST, false);
    if (!g_screen || FAILED(g_allocator->Reset()) || FAILED(g_list->Reset(g_allocator, nullptr))) return;
    auto b = change(back, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_COPY_SOURCE);
    g_list->ResourceBarrier(1, &b);
    g_list->CopyResource(g_screen, back);
    D3D12_RESOURCE_BARRIER two[2] = {change(back, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_PRESENT), change(g_screen, D3D12_RESOURCE_STATE_COPY_DEST, kRead)};
    g_list->ResourceBarrier(2, two);
    b = change(g_screen_pictures, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    g_list->ResourceBarrier(1, &b);
    const double fx = double(d.Width) / std::max(1, g_packet.width), fy = double(d.Height) / std::max(1, g_packet.height);
    for (int i = 0; i < g_packet.count; ++i) {
        const auto& v = g_packet.view[i];
        if (!shown(v)) continue;
        const UINT x = UINT(v.x * fx), y = UINT(v.y * fy), w = UINT(v.w * fx), h = UINT(v.h * fy);
        if (UINT64(x) + w > d.Width || y + h > d.Height) continue;
        run(g_list, g_picture, write_set(nullptr, nullptr, g_screen, nullptr, nullptr, g_screen_pictures, UINT(i) * kPictureBytes / 4), {0, 0, 0, 0, 0, 0, 0, 0, x, y, w, h}, 2, 2);
    }
    b = change(g_screen_pictures, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COPY_SOURCE);
    g_list->ResourceBarrier(1, &b);
    g_list->CopyBufferRegion(g_readback, UINT64(kViews) * kPictureBytes, g_screen_pictures, 0, UINT64(kViews) * kPictureBytes);
    two[0] = change(g_screen_pictures, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_COMMON);
    two[1] = change(g_screen, kRead, D3D12_RESOURCE_STATE_COPY_DEST);
    g_list->ResourceBarrier(2, two);
    if (FAILED(g_list->Close())) return;
    ID3D12CommandList* lists[] = {g_list};
    queue->ExecuteCommandLists(1, lists);
    g_round.layout = g_packet;
    g_round.screen_done = true;
    g_round.present = g_presents;
    g_round.at = qpc_now();
}

void reset() {
    std::lock_guard<std::mutex> lock(g_mutex);
    release_all();
    g_own_token = nullptr;
    g_feeding = false;
    g_fed_views = 0;
    g_proven = g_joined = g_tried_both = false;
    g_screen_width = g_screen_height = 0;
}

Status status() {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!fresh(g_packet) && !g_feeding) g_status = {};
    return g_status;
}

std::string facts() {
    std::string text;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        const double s = g_since ? std::max(ms_since(g_since.load()) / 1000.0, 1.0) : 1;
        const auto per = [&](Seen k) { return double(g_counts[int(k)].load()) / s; };
        char b[768];
        std::snprintf(b, sizeof(b), "%.0f s; a second: DLSS %.1f, presents %.1f, markers %.1f, present markers %.1f, tags %.1f, cameras %.1f, options %.1f; refused: size %u (%ux%u), buffers %u; "
                      "way %s%s, other NVIDIA passes %.1f, own frames %llu, functions %s, views allowed %u, mod's viewport %s, mode %d, pictures %u; screen %ux%u; layout %s", s, per(Seen::upscaled), per(Seen::present), per(Seen::marker), per(Seen::present_marker), per(Seen::tag),
                      per(Seen::constants), per(Seen::options), g_refused.size, g_refused.width, g_refused.height, g_refused.buffers, g_joined ? "whole window" : "each view", g_proven ? " (works)" : "", per(Seen::other), static_cast<unsigned long long>(g_own_frames), g_have_api ? (g_api.marker ? "found" : "found, no markers") : "missing", g_api.max_viewports, g_theirs.known ? "known" : g_theirs.seen ? "seen" : "unknown",
                      g_theirs.known ? int(g_theirs.options.mode) : -1, g_theirs.known ? g_theirs.options.numFramesToGenerate : 0, g_screen_width, g_screen_height, layout_of(g_packet).c_str());
        text = b;
    }
    std::lock_guard<std::mutex> lock(g_lines_mutex);
    for (const auto& l : g_lines) text += "\n" + l;
    return text;
}

}  // namespace r2w::split
