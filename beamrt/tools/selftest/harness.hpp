#pragma once
// The small Direct3D 12 scene that stands in for the game, shared by the self-tests.
#include "../../src/rt/d3d_calls.h"
#include "../../src/rt/renderer.h"
#include "scene_generated.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dxgi1_4.h>
#include <fstream>

#ifdef __MINGW32__   // its headers know these two without their numbers
__CRT_UUID_DECL(ID3D12InfoQueue, 0x0742a90b, 0xc387, 0x483f, 0xb9, 0x46, 0x30, 0xa7, 0xe4, 0xe6, 0x14, 0x58)
__CRT_UUID_DECL(ID3D12Debug1, 0xaffaa4ca, 0x63fe, 0x4d8e, 0xb8, 0xad, 0x15, 0x90, 0x00, 0xaf, 0x43, 0x04)
#endif

using namespace brt;

static int failed = 0, passed = 0;
static void check(bool ok, const char* what, double got = 0, double want = 0) {
    std::printf("%s  %s  (%.4g, limit %.4g)\n", ok ? "ok  " : "FAIL", what, got, want);
    std::fflush(stdout);
    ok ? ++passed : ++failed;
}
static void die(const char* what, HRESULT h) { std::printf("FAIL %s: 0x%08lx\n", what, static_cast<unsigned long>(h)); std::exit(2); }
#define HR(x) do { const HRESULT h_ = (x); if (FAILED(h_)) die(#x, h_); } while (0)

static ID3D12Device* dev;
static ID3D12CommandQueue* queue;
static ID3D12CommandAllocator* alloc;
static ID3D12GraphicsCommandList* list;
static ID3D12Fence* fence;
static UINT64 fence_at = 0;
static HANDLE done = CreateEventW(nullptr, FALSE, FALSE, nullptr);

// What Microsoft's debug layer has to say, when it is on (BRT_DEBUG=1).
static void complaints() {
    ID3D12InfoQueue* q = nullptr;
    if (!dev || FAILED(dev->QueryInterface(IID_PPV_ARGS(&q)))) return;
    static int said = 0;
    for (UINT64 i = 0; i < q->GetNumStoredMessages(); ++i) {
        SIZE_T n = 0;
        q->GetMessage(i, nullptr, &n);
        std::vector<char> m(n);
        auto* t = reinterpret_cast<D3D12_MESSAGE*>(m.data());
        if (SUCCEEDED(q->GetMessage(i, t, &n)) && t->Severity <= D3D12_MESSAGE_SEVERITY_WARNING && ++said <= 40) std::printf("D3D12 %d: %.600s\n", int(t->ID), t->pDescription);
    }
    q->ClearStoredMessages();
    q->Release();
    std::fflush(stdout);
}
static void submit() {
    HR(list->Close());
    ID3D12CommandList* l[] = {list};
    queue->ExecuteCommandLists(1, l);
    HR(queue->Signal(fence, ++fence_at));
    HR(fence->SetEventOnCompletion(fence_at, done));
    WaitForSingleObject(done, INFINITE);
    complaints();
    if (FAILED(dev->GetDeviceRemovedReason())) die("the device was removed", dev->GetDeviceRemovedReason());
    HR(alloc->Reset());
    HR(list->Reset(alloc, nullptr));
}

struct Image { int w = 0, h = 0; std::vector<float> px; const float* at(int x, int y) const { return &px[size_t(y * w + x) * 4]; } };

static float half(uint16_t v) {
    const int e = v >> 10 & 31, m = v & 1023;
    const float f = e == 0 ? std::ldexp(float(m), -24) : e == 31 ? 1e9f : std::ldexp(float(m + 1024), e - 25);
    return v & 0x8000 ? -f : f;
}

static ID3D12Resource* make(D3D12_HEAP_TYPE type, D3D12_RESOURCE_DESC d, D3D12_RESOURCE_STATES s) {
    D3D12_HEAP_PROPERTIES hp{};
    hp.Type = type;
    ID3D12Resource* r = nullptr;
    HR(dev->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, s, nullptr, IID_PPV_ARGS(&r)));
    return r;
}
static D3D12_RESOURCE_DESC buffer_desc(UINT64 n) {
    D3D12_RESOURCE_DESC d{};
    d.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER; d.Width = n; d.Height = d.DepthOrArraySize = d.MipLevels = 1; d.SampleDesc.Count = 1; d.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
    return d;
}
static ID3D12Resource* target(UINT w, UINT h, DXGI_FORMAT f) {
    D3D12_RESOURCE_DESC d{};
    d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D; d.Width = w; d.Height = h; d.DepthOrArraySize = d.MipLevels = 1; d.Format = f; d.SampleDesc.Count = 1; d.Flags = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
    return make(D3D12_HEAP_TYPE_DEFAULT, d, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
}
static void barrier(ID3D12Resource* r, D3D12_RESOURCE_STATES a, D3D12_RESOURCE_STATES b) {
    D3D12_RESOURCE_BARRIER x{};
    x.Transition = {r, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, a, b};
    list->ResourceBarrier(1, &x);
}
static constexpr auto kSrv = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

static Image read(ID3D12Resource* r) {   // RGBA16F or RGB10A2, in kSrv
    const auto d = desc_of(r);
    const bool packed = d.Format == DXGI_FORMAT_R10G10B10A2_UNORM;
    const UINT pitch = (UINT(d.Width) * (packed ? 4 : 8) + 255) & ~255u;
    ID3D12Resource* back = make(D3D12_HEAP_TYPE_READBACK, buffer_desc(UINT64(pitch) * d.Height), D3D12_RESOURCE_STATE_COPY_DEST);
    barrier(r, kSrv, D3D12_RESOURCE_STATE_COPY_SOURCE);
    D3D12_TEXTURE_COPY_LOCATION to{}, from{};
    to.pResource = back; to.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT; to.PlacedFootprint.Footprint = {d.Format, UINT(d.Width), d.Height, 1, pitch};
    from.pResource = r; from.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
    barrier(r, D3D12_RESOURCE_STATE_COPY_SOURCE, kSrv);
    submit();
    uint8_t* map = nullptr;
    HR(back->Map(0, nullptr, reinterpret_cast<void**>(&map)));
    Image i;
    i.w = int(d.Width); i.h = int(d.Height);
    i.px.resize(size_t(i.w) * size_t(i.h) * 4);
    if (packed) for (int y = 0; y < i.h; ++y) for (int x = 0; x < i.w; ++x) {
        uint32_t v; std::memcpy(&v, map + y * int(pitch) + x * 4, 4);
        for (int c = 0; c < 4; ++c) i.px[size_t((y * i.w + x) * 4 + c)] = c < 3 ? float(v >> (10 * c) & 1023) / 1023 : float(v >> 30) / 3;
    }
    else for (int y = 0; y < i.h; ++y) for (int x = 0; x < i.w * 4; ++x) { uint16_t v; std::memcpy(&v, map + y * int(pitch) + x * 2, 2); i.px[size_t(y * i.w * 4 + x)] = half(v); }
    back->Unmap(0, nullptr);
    back->Release();
    return i;
}

[[maybe_unused]] static void save(const Image& i, const std::string& path, float exposure = 1) {
    std::ofstream o(path, std::ios::binary);
    const uint32_t row = uint32_t(i.w * 3 + 3) & ~3u, size = 54 + row * uint32_t(i.h);
    uint8_t h[54] = {'B', 'M'};
    const uint32_t f[] = {size, 0, 54, 40, uint32_t(i.w), uint32_t(i.h), 1 | 24 << 16};
    std::memcpy(h + 2, f, sizeof(f));
    o.write(reinterpret_cast<char*>(h), 54);
    std::vector<uint8_t> line(row);
    for (int y = i.h - 1; y >= 0; --y) {
        for (int x = 0; x < i.w; ++x) for (int c = 0; c < 3; ++c) {
            const float v = i.at(x, y)[c] * exposure;
            line[size_t(x * 3 + 2 - c)] = uint8_t(std::clamp(std::pow(std::max(v, 0.f) / (1 + std::max(v, 0.f) * 0.4f), 1 / 2.2f), 0.f, 1.f) * 255);
        }
        o.write(reinterpret_cast<char*>(line.data()), row);
    }
}

// ---------------------------------------------------------------- the stand-in game

struct Box { f4 centre, half_size, colour, moved; };
struct SceneConstants { f4 size, jitter, pos, right, up, fwd, ppos, pright, pup, pfwd, sun, mode; Box box[8]; };

struct Game {
    static constexpr UINT W = 384, H = 216;
    ID3D12Resource *colour, *depth, *motion, *cb;
    uint8_t* cb_map;
    ID3D12RootSignature* root;
    ID3D12PipelineState* pso;
    ID3D12DescriptorHeap* heap;
    std::vector<Box> boxes;
    Camera cam, prev;
    ScenePacket packet;
    float3 sun = SunSolver::direction(2.5f, 0.7f, 0);
    float sign = 1;
    bool night = false, mountain = false, plants = false, forest = false, rough = false, glow = false, cabin = false, cloth = false, still = false;
    int wheels = 0;
    float zoom = 1;   // above 1: as many pixels per degree as on a real screen
    Vehicle open;   // with a size: a car whose box isn't one of the drawn ones, open between its wheels
    int frame = 0;
    float jx = 0, jy = 0;

    Game() {
        colour = target(W, H, DXGI_FORMAT_R16G16B16A16_FLOAT);
        depth = target(W, H, DXGI_FORMAT_R32_FLOAT);
        motion = target(W, H, DXGI_FORMAT_R16G16_FLOAT);
        cb = make(D3D12_HEAP_TYPE_UPLOAD, buffer_desc(1024), D3D12_RESOURCE_STATE_GENERIC_READ);
        HR(cb->Map(0, nullptr, reinterpret_cast<void**>(&cb_map)));
        D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_UAV, 3, 0, 0, 0};
        D3D12_ROOT_PARAMETER p[2]{};
        p[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_CBV;
        p[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        p[1].DescriptorTable = {1, &range};
        const D3D12_ROOT_SIGNATURE_DESC rd{2, p, 0, nullptr, D3D12_ROOT_SIGNATURE_FLAG_NONE};
        ID3DBlob *b = nullptr, *e = nullptr;
        HR(D3D12SerializeRootSignature(&rd, D3D_ROOT_SIGNATURE_VERSION_1, &b, &e));
        HR(dev->CreateRootSignature(0, b->GetBufferPointer(), b->GetBufferSize(), IID_PPV_ARGS(&root)));
        b->Release();
        D3D12_COMPUTE_PIPELINE_STATE_DESC cd{};
        cd.pRootSignature = root;
        cd.CS = {kScene, sizeof(kScene)};
        HR(dev->CreateComputePipelineState(&cd, IID_PPV_ARGS(&pso)));
        const D3D12_DESCRIPTOR_HEAP_DESC hd{D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 3, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0};
        HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap)));
        auto at = cpu_start(heap);
        for (auto* r : {colour, depth, motion}) { dev->CreateUnorderedAccessView(r, nullptr, nullptr, at); at.ptr += dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV); }
        look(0, {0, -2, 1.6f});
        prev = cam;
        day();
    }
    void day() {
        boxes = {{{0, 8, 0.8f, 0}, {1, 2.2f, 0.6f, 1}, {0.1f, 0.2f, 0.6f, 0}, {}},         // the car
                 {{0, -14, 4, 0}, {12, 0.5f, 4, 0}, {0.8f, 0.05f, 0.03f, 0}, {}},          // a red wall behind the camera
                 {{-5, 7, 2, 0}, {0.3f, 0.3f, 2, 0}, {0.5f, 0.5f, 0.5f, 0}, {}},           // a pillar
                 {{7, 12, 1.5f, 0}, {0.2f, 6, 1.5f, 0}, {0.1f, 0.7f, 0.1f, 0}, {}}};       // a green wall
    }
    void look(float yaw, float3 pos, float pitch = 0) {
        cam.pos = pos;
        cam.fwd = {std::sin(yaw) * std::cos(pitch), std::cos(yaw) * std::cos(pitch), std::sin(pitch)};
        cam.right = {std::cos(yaw), -std::sin(yaw), 0};
        cam.up = cross(cam.right, cam.fwd);
        cam.tan_x = 0.9f / zoom;
        cam.tan_y = 0.9f / zoom * float(H) / float(W);
    }
    static float halton(int i, int b) { float f = 1, r = 0; for (; i; i /= b) { f /= float(b); r += f * float(i % b); } return r; }
    void draw() {
        ++frame;
        jx = halton(frame % 32 + 1, 2) - 0.5f;
        jy = halton(frame % 32 + 1, 3) - 0.5f;
        if (still) jx = jy = 0;
        SceneConstants c{};
        const auto v = [](float3 a, float w = 0) { return f4{a.x, a.y, a.z, w}; };
        c.size = {float(W), float(H), 0.1f, 4000}; c.jitter = {jx, jy, still ? 0.f : float(frame), 0};
        c.pos = v(cam.pos); c.right = v(cam.right, cam.tan_x); c.up = v(cam.up, cam.tan_y); c.fwd = v(cam.fwd);
        c.ppos = v(prev.pos); c.pright = v(prev.right, prev.tan_x); c.pup = v(prev.up, prev.tan_y); c.pfwd = v(prev.fwd);
        c.sun = v(sun); c.mode = {float(boxes.size()), sign, night ? 1.f : 0.f, forest ? 7.f : mountain ? 1.f : plants ? 2.f : rough ? 3.f : cabin ? (cloth ? 6.f : 5.f) : glow ? 4.f : 0.f};
        std::copy(boxes.begin(), boxes.end(), c.box);
        std::memcpy(cb_map, &c, sizeof(c));
        list->SetDescriptorHeaps(1, &heap);
        list->SetComputeRootSignature(root);
        list->SetPipelineState(pso);
        list->SetComputeRootConstantBufferView(0, cb->GetGPUVirtualAddress());
        D3D12_GPU_DESCRIPTOR_HANDLE g;
#if defined(_MSC_VER)
        g = heap->GetGPUDescriptorHandleForHeapStart();
#else
        heap->GetGPUDescriptorHandleForHeapStart(&g);
#endif
        list->SetComputeRootDescriptorTable(1, g);
        list->Dispatch((W + 7) / 8, (H + 7) / 8, 1);
        packet.vehicles = 0;
        packet.wheels = wheels;
        for (const Box& b : boxes) if (b.half_size.w > 0) {
            Vehicle& x = packet.vehicle[packet.vehicles++];
            x.id = 10 + packet.vehicles; x.centre = {b.centre.x, b.centre.y, b.centre.z}; x.half = {b.half_size.x, b.half_size.y, b.half_size.z};
            x.centre.z -= b.centre.w * 0.5f; x.half.z += b.centre.w * 0.5f;   // centre.w: how far the wheels reach below the body
        }
        if (open.half.x > 0) packet.vehicle[packet.vehicles++] = open;
        for (auto* r : {colour, depth, motion}) barrier(r, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, kSrv);
    }
    void next() {
        for (auto* r : {colour, depth, motion}) barrier(r, kSrv, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        prev = cam;
        for (Box& b : boxes) b.moved = {};
    }
    FrameInputs inputs() const {
        FrameInputs in;
        in.color = colour; in.depth = depth; in.motion = motion; in.width = W; in.height = H;
        in.jitter_x = jx; in.jitter_y = jy; in.mv_scale_x = in.mv_scale_y = sign;
        in.depth_map = DepthMap::from(0.1f, 4000, true); in.sky_distance = 3900;
        in.cam = cam; in.prev = prev; in.sun_dir = sun; in.sun_ok = !night; in.sun_color = {3, 3, 3}; in.scene = &packet;
        return in;
    }
};

static constexpr int kGame = -1;   // in place of a slot: the game's own picture, w: 1 where there is sky
// Averages `n` frames of a slot, which stands in for a perfect denoiser. The self-test has no NVIDIA files.
[[maybe_unused]] static Image average(Game& g, Renderer& r, const Preset& p, int slot, int n, int view = 0) {
    Image sum;
    for (int i = 0; i < n; ++i) {
        g.draw();
        FrameInputs in = g.inputs();
        in.debug_view = view;
        std::string e;
        if (!r.record(list, in, p, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
        const Image a = read(slot == kGame ? g.colour : r.texture(slot));
        g.next();
        if (sum.px.empty()) { sum = a; std::fill(sum.px.begin(), sum.px.end(), 0.f); }
        for (size_t k = 0; k < sum.px.size(); ++k) sum.px[k] += a.px[k];
    }
    for (float& v : sum.px) v /= float(n);
    return sum;
}
[[maybe_unused]] static f4 mean(const Image& i, float x0, float y0, float x1, float y1) {
    f4 s{}; float n = 0;
    for (int y = std::max(int(y0 * float(i.h)), 0); y < std::min(int(y1 * float(i.h)), i.h); ++y) for (int x = std::max(int(x0 * float(i.w)), 0); x < std::min(int(x1 * float(i.w)), i.w); ++x) { const float* p = i.at(x, y); s.x += p[0]; s.y += p[1]; s.z += p[2]; s.w += p[3]; ++n; }
    return {s.x / n, s.y / n, s.z / n, s.w / n};
}
static void where(const Camera& c, float3 p, float& u, float& v) { float w; if (!project(c, p, u, v, w)) u = v = -1; }
[[maybe_unused]] static f4 near_point(const Image& i, const Camera& c, float3 p, float r = 0.02f) { float u, v; where(c, p, u, v); return mean(i, u - r, v - r, u + r, v + r); }

extern const unsigned char* brt_trial_peek;
// Says where a crash happened: a software renderer runs shaders on this process's own threads.
static LONG WINAPI crashed(EXCEPTION_POINTERS* e) {
    HMODULE m = nullptr;
    char name[MAX_PATH] = "?";
    const auto* at = static_cast<const char*>(e->ExceptionRecord->ExceptionAddress);
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, at, &m)) GetModuleFileNameA(m, name, MAX_PATH);
    std::printf("FAIL crash 0x%08lx in %s + 0x%llx\n", static_cast<unsigned long>(e->ExceptionRecord->ExceptionCode), name, static_cast<unsigned long long>(m ? at - reinterpret_cast<const char*>(m) : 0));
    if (e->ExceptionRecord->NumberParameters > 1) std::printf("PEEK crash: %s %p\n", e->ExceptionRecord->ExceptionInformation[0] ? "writing" : "reading", reinterpret_cast<void*>(e->ExceptionRecord->ExceptionInformation[1]));
    if (brt_trial_peek) { std::printf("PEEK crash, index words"); for (int i = 0; i < 10; ++i) { unsigned w; std::memcpy(&w, brt_trial_peek + 0x18 + 36 * i + 12, 4); std::printf(" %08x", w); } std::printf("\n"); }
    std::fflush(stdout);
    return EXCEPTION_EXECUTE_HANDLER;
}
static void open_device(bool warp) {
    SetUnhandledExceptionFilter(crashed);
    if (std::getenv("BRT_DEBUG")) {
        ID3D12Debug1* d = nullptr;
        if (SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(&d)))) { d->EnableDebugLayer(); if (std::getenv("BRT_DEBUG")[0] == '2') d->SetEnableGPUBasedValidation(TRUE); std::printf("debug layer on\n"); }
        else std::printf("no debug layer here\n");
    }
    IDXGIFactory4* factory = nullptr;
    IDXGIAdapter* adapter = nullptr;
    if (warp) { HR(CreateDXGIFactory1(IID_PPV_ARGS(&factory))); HR(factory->EnumWarpAdapter(IID_PPV_ARGS(&adapter))); }
    HR(D3D12CreateDevice(adapter, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&dev)));
    const D3D12_COMMAND_QUEUE_DESC qd{D3D12_COMMAND_LIST_TYPE_DIRECT, 0, D3D12_COMMAND_QUEUE_FLAG_NONE, 0};
    HR(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)));
    HR(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc)));
    HR(dev->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc, nullptr, IID_PPV_ARGS(&list)));
    HR(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
}
