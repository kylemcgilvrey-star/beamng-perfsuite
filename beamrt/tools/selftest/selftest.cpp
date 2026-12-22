// Runs the real ray tracing code against a small Direct3D 12 scene with known answers, without the game.
// Usage: beamrt_selftest [output folder] [--warp] [--part 1..5]. The parts don't depend on each other and can run side by side. Exit code 0 when everything holds.
#include "../../src/rt/d3d_calls.h"
#include "../../src/rt/renderer.h"
#include "scene_generated.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dxgi1_4.h>
#include <fstream>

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

static void submit() {
    HR(list->Close());
    ID3D12CommandList* l[] = {list};
    queue->ExecuteCommandLists(1, l);
    HR(queue->Signal(fence, ++fence_at));
    HR(fence->SetEventOnCompletion(fence_at, done));
    WaitForSingleObject(done, INFINITE);
    if (fence->GetCompletedValue() == UINT64_MAX) die("the device was removed", dev->GetDeviceRemovedReason());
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

static Image read(ID3D12Resource* r) {   // RGBA16F only, in kSrv
    const auto d = desc_of(r);
    const UINT pitch = (UINT(d.Width) * 8 + 255) & ~255u;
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
    for (int y = 0; y < i.h; ++y) for (int x = 0; x < i.w * 4; ++x) { uint16_t v; std::memcpy(&v, map + y * int(pitch) + x * 2, 2); i.px[size_t(y * i.w * 4 + x)] = half(v); }
    back->Unmap(0, nullptr);
    back->Release();
    return i;
}

static void save(const Image& i, const std::string& path, float exposure = 1) {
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
    bool night = false;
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
        cam.tan_x = 0.9f;
        cam.tan_y = 0.9f * float(H) / float(W);
    }
    static float halton(int i, int b) { float f = 1, r = 0; for (; i; i /= b) { f /= float(b); r += f * float(i % b); } return r; }
    void draw() {
        ++frame;
        jx = halton(frame % 32 + 1, 2) - 0.5f;
        jy = halton(frame % 32 + 1, 3) - 0.5f;
        SceneConstants c{};
        const auto v = [](float3 a, float w = 0) { return f4{a.x, a.y, a.z, w}; };
        c.size = {float(W), float(H), 0.1f, 4000}; c.jitter = {jx, jy, 0, 0};
        c.pos = v(cam.pos); c.right = v(cam.right, cam.tan_x); c.up = v(cam.up, cam.tan_y); c.fwd = v(cam.fwd);
        c.ppos = v(prev.pos); c.pright = v(prev.right, prev.tan_x); c.pup = v(prev.up, prev.tan_y); c.pfwd = v(prev.fwd);
        c.sun = v(sun); c.mode = {float(boxes.size()), sign, night ? 1.f : 0.f, 0};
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
        for (const Box& b : boxes) if (b.half_size.w > 0) {
            Vehicle& x = packet.vehicle[packet.vehicles++];
            x.id = 10 + packet.vehicles; x.centre = {b.centre.x, b.centre.y, b.centre.z}; x.half = {b.half_size.x, b.half_size.y, b.half_size.z};
        }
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

// Averages `n` frames of a slot, which stands in for a perfect denoiser. The self-test has no NVIDIA files.
static Image average(Game& g, Renderer& r, const Preset& p, int slot, int n, int view = 0) {
    Image sum;
    for (int i = 0; i < n; ++i) {
        g.draw();
        FrameInputs in = g.inputs();
        in.debug_view = view;
        std::string e;
        if (!r.record(list, in, p, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
        const Image a = read(r.texture(slot));
        g.next();
        if (sum.px.empty()) sum = a; else for (size_t k = 0; k < a.px.size(); ++k) sum.px[k] += a.px[k];
    }
    for (float& v : sum.px) v /= float(n);
    return sum;
}
static f4 mean(const Image& i, float x0, float y0, float x1, float y1) {
    f4 s{}; float n = 0;
    for (int y = int(y0 * float(i.h)); y < int(y1 * float(i.h)); ++y) for (int x = int(x0 * float(i.w)); x < int(x1 * float(i.w)); ++x) { const float* p = i.at(x, y); s.x += p[0]; s.y += p[1]; s.z += p[2]; s.w += p[3]; ++n; }
    return {s.x / n, s.y / n, s.z / n, s.w / n};
}
static void where(const Camera& c, float3 p, float& u, float& v) { float w; if (!project(c, p, u, v, w)) u = v = -1; }
static f4 near_point(const Image& i, const Camera& c, float3 p, float r = 0.02f) { float u, v; where(c, p, u, v); return mean(i, u - r, v - r, u + r, v + r); }

int main(int argc, char** argv) {
    std::string out = ".";
    bool warp = false;
    int only = 0;
    for (int i = 1; i < argc; ++i)
        if (!std::strcmp(argv[i], "--warp")) warp = true;
        else if (!std::strcmp(argv[i], "--part") && i + 1 < argc) only = std::atoi(argv[++i]);
        else out = argv[i];
    const auto part = [&](int n) { return !only || only == n; };
    IDXGIFactory4* factory = nullptr;
    IDXGIAdapter* adapter = nullptr;
    if (warp) { HR(CreateDXGIFactory1(IID_PPV_ARGS(&factory))); HR(factory->EnumWarpAdapter(IID_PPV_ARGS(&adapter))); }
    HR(D3D12CreateDevice(adapter, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&dev)));
    const D3D12_COMMAND_QUEUE_DESC qd{D3D12_COMMAND_LIST_TYPE_DIRECT, 0, D3D12_COMMAND_QUEUE_FLAG_NONE, 0};
    HR(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)));
    HR(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc)));
    HR(dev->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc, nullptr, IID_PPV_ARGS(&list)));
    HR(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));

    Renderer r;
    std::string error;
    if (!r.init(dev, error)) { std::printf("FAIL init: %s\n", error.c_str()); return 2; }
    Game g;
    Preset p;
    p.gi_scale = 1;
    if (const char* o = std::getenv("BRT_OFF")) { p.gi = !std::strchr(o, 'g'); p.reflections = !std::strchr(o, 'r'); p.sun_shadows = !std::strchr(o, 's'); }
    const auto step = [&](Renderer& rr, const Preset& pp) {
        g.draw();
        std::string e;
        if (!rr.record(list, g.inputs(), pp, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
        const auto t0 = GetTickCount64();
        submit();
        if (const char* o = std::getenv("BRT_TIMES"); o && *o) { std::printf("frame %d: %llu ms\n", g.frame, GetTickCount64() - t0); std::fflush(stdout); }
        g.next();
    };

    // --- 1. Conventions: measured from the GPU's own samples while the camera moves. The game writes flipped vectors here.
    if (part(1)) {
    g.sign = -1;
    std::vector<Camera> path;
    ProbeData probe;
    bool solved = false, depth_ok = false;
    MotionResult m;
    DepthMap fitted;
    for (int i = 0; i < 14; ++i) {
        g.look(0.05f * float(i), {0.15f * float(i), -2 + 0.1f * float(i), 1.6f + 0.03f * float(i % 4)});
        path.push_back(g.cam);
        g.draw();
        FrameInputs in = g.inputs();
        in.mv_scale_x = in.mv_scale_y = 1;   // what an unverified start uses
        std::string e;
        r.record(list, in, p, 0, nullptr, true, e);
        submit();
        g.next();
        if (r.read_probe(probe) && probe.frame >= 3) {
            std::array<Camera, 4> c;
            for (size_t k = 0; k < 4; ++k) c[k] = path[size_t(probe.frame) - k];
            m = solve_motion(probe.samples, c, 4, DepthMap::from(0.1f, 4000, true), float(Game::W), float(Game::H));
            solved = solved || m.ok;
            if (m.ok) depth_ok = fit_depth(probe.samples, c[0], c[1], m.convention, float(Game::W), float(Game::H), fitted) || depth_ok;
        }
    }
    check(solved && m.convention.sx == -1 && m.convention.sy == -1 && m.convention.camera_lag == 0, "motion convention found on the GPU's samples: error in pixels", m.error_px, 1);
    check(depth_ok && fitted.inverted() && std::fabs(1 / (fitted.a + fitted.b) - 0.1f) < 0.01f, "reversed depth and the near plane found from parallax", 1 / (fitted.a + fitted.b), 0.1);
    g.sign = 1;
    }

    // --- 2. Look at the wall behind, then turn round to the car.
    if (!part(2) && !part(3) && !part(5)) { g.look(0, {0, -2, 1.6f}); g.prev = g.cam; }
    else for (int i = 0; i <= 24; ++i) { g.look(3.14159f * (1 - float(std::max(i - 10, 0)) / 14), {0, -2, 1.6f}); step(r, p); }
    for (int i = 0; i < 6; ++i) step(r, p);
    const Image game = average(g, r, p, BRT_T_HDR, 1);
    const float3 dir = g.sun * -1.f;   // the pillar's shadow falls away from the sun
    if (part(2)) {
    const Image reflection = average(g, r, p, BRT_T_REFLECT, 24);
    save(game, out + "/1_game.bmp");
    save(reflection, out + "/2_reflections.bmp");
    // Ray by ray, because an average mixes the coat with the wide base layer, which sees road and sky as well.
    // At this height the mirror ray meets the wall 19.3 m away; lower down it would meet the road first.
    int rays = 0, wall = 0, red = 0, single = 0;
    for (int i = 0; i < 24; ++i) {
        Preset q = p;
        q.paint_roughness = 0.03f;
        q.both_lobes = i < 12;   // then the distance is always the coat's; otherwise the colour is one ray's
        const Image one = average(g, r, q, BRT_T_REFLECT, 1);
        float u, v;
        where(g.cam, {0, 5.8f, 1.3f}, u, v);
        for (int y = -1; y <= 1; ++y) for (int x = -4; x <= 4; ++x) {
            const float* c = one.at(int(u * float(one.w)) + x, int(v * float(one.h)) + y);
            const bool hit = c[3] > 19.1f && c[3] < 19.5f;   // rays start about 10 cm in front of the paint; the road before the wall is nearer
            if (i < 12) { ++rays; wall += hit; } else if (hit) { ++single; red += c[0] > 4 * c[1] && c[0] > 0.1f; }
        }
    }
    check(wall > 0.9 * rays, "the clear coat's rays reach the wall behind the camera at the right distance: share", double(wall) / rays, 0.9);
    check(single > 20 && red > 0.95 * single, "and find it red: share", double(red) / std::max(single, 1), 0.95);

    const Image gi = average(g, r, p, BRT_T_GI, 32);
    save(gi, out + "/3_gi.bmp");
    const f4 by_green = near_point(gi, g.cam, {6.3f, 12, 0}, 0.012f), open_ = near_point(gi, g.cam, {-3, 16, 0}, 0.012f);
    check(by_green.y / by_green.z > 1.15 * open_.y / open_.z, "the green wall colours the ground next to it: green over blue, compared with open ground", double(by_green.y / by_green.z) / double(open_.y / open_.z), 1.15);

    const Image shadow_view = average(g, r, p, BRT_T_OUTPUT, 16, 10);
    save(shadow_view, out + "/4_sun_visibility.bmp");
    // The shadow of the pillar's near left edge, 2.5 m up. Most of the rest is hidden behind the pillar itself.
    const float3 in_shadow = float3{-5.3f + 0.17f, 6.7f, 0} + float3{dir.x, dir.y, 0} * (2.5f / -dir.z);
    check(near_point(shadow_view, g.cam, in_shadow, 0.004f).x < 0.3f, "the pillar shadows the ground", near_point(shadow_view, g.cam, in_shadow, 0.004f).x, 0.3);
    check(near_point(shadow_view, g.cam, {-2.5f, 3, 0}, 0.01f).x > 0.97f, "open ground is lit", near_point(shadow_view, g.cam, {-2.5f, 3, 0}, 0.01f).x, 0.97);

    const Image result = average(g, r, p, BRT_T_OUTPUT, 48);
    save(result, out + "/5_result.bmp");
    {
        const f4 a = near_point(game, g.cam, {-2.5f, 5, 0}, 0.01f), b = near_point(result, g.cam, {-2.5f, 5, 0}, 0.01f);
        check(std::fabs(b.y / a.y - 1) < 0.15f, "open ground keeps its brightness: ratio", b.y / a.y, 1);
        const f4 c = near_point(game, g.cam, in_shadow, 0.004f), d = near_point(result, g.cam, in_shadow, 0.004f);
        check(d.y < 0.6f * c.y, "the shadow reaches the picture: ratio", d.y / c.y, 0.6);
        float worst = 0; bool finite = true;
        for (int y = 0; y < 40; ++y) for (int x = 0; x < result.w; ++x) for (int k = 0; k < 3; ++k) if (game.at(x, y)[3] > 0.5f) worst = std::max(worst, std::fabs(result.at(x, y)[k] - game.at(x, y)[k]));
        for (float v : result.px) finite = finite && std::isfinite(v) && v < 1e6f;
        check(worst < 0.02f, "the sky stays as it was", worst, 0.02);
        check(finite, "no NaN and no infinity anywhere");
    }

    }

    // --- 3. The car drives off: nothing of it may stay behind, and it must not be tagged as scenery.
    if (part(3)) {
    for (int i = 0; i < 20; ++i) { g.boxes[0].centre.y += 0.6f; g.boxes[0].moved = {0, 0.6f, 0, 0}; step(r, p); }
    for (int i = 0; i < 4; ++i) step(r, p);
    const Image gone = average(g, r, p, BRT_T_OUTPUT, 16, 10);
    save(gone, out + "/6_car_gone.bmp");
    const float3 old = float3{0, 8, 0} + float3{dir.x, dir.y, 0} * (0.7f / -dir.z);
    check(near_point(gone, g.cam, old, 0.008f).x > 0.95f, "no ghost shadow where the car was", near_point(gone, g.cam, old, 0.008f).x, 0.95);
    g.day();
    }

    // --- 4. Night: a lamp behind the camera lights the ground through GI only.
    if (part(4)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        g.night = true;
        g.boxes = {{{0, 8, 0.8f, 0}, {1, 2.2f, 0.6f, 1}, {0.4f, 0.4f, 0.4f, 0}, {}}, {{0, 5.2f, 0.7f, 0}, {0.5f, 0.05f, 0.1f, 1}, {30, 0.5f, 0.3f, 0}, {}}};   // a brake light in front of a bumper
        for (int i = 0; i < 12; ++i) step(n, p);
        const Image lit = average(g, n, p, BRT_T_OUTPUT, 64);
        save(lit, out + "/7_night.bmp", 4);
        const f4 near_ = near_point(lit, g.cam, {0, 4.6f, 0}, 0.015f), far_ = near_point(lit, g.cam, {-6, 6, 0}, 0.015f);
        check(near_.x > 4 * std::max(far_.x, 1e-3f) && near_.x > 3 * near_.y, "a brake light bleeds red onto the road: near over far", double(near_.x / std::max(far_.x, 1e-3f)), 4);
        n.release();
        g.night = false;
        g.day();
    }

    // --- 5. Every preset, half and quarter rate included, a resize of the mesh, and the display-referred path.
    if (part(5)) for (const int i : {0, 1, 2, 3}) {
        Preset q;
        const char* names[] = {"Cinematic", "Quality", "Balanced", "Performance"};
        q.both_lobes = i == 0; q.reflection_scale = i < 2 ? 1 : 2; q.gi_scale = i == 0 ? 1 : i == 3 ? 4 : 2; q.gi_bounces = i == 3 ? 1 : 2; q.mesh_step = i == 0 ? 3 : 4; q.shadow_scope = i == 3 ? 0 : 2;
        for (int k = 0; k < 4; ++k) step(r, q);
        const Image im = average(g, r, q, BRT_T_OUTPUT, 24);
        const f4 a = near_point(game, g.cam, {-2.5f, 5, 0}, 0.01f), b = near_point(im, g.cam, {-2.5f, 5, 0}, 0.01f);
        check(std::fabs(b.y / a.y - 1) < 0.15f, (std::string(names[i]) + ": open ground keeps its brightness").c_str(), b.y / a.y, 1);
    }

    // --- 6. Failing open: without a denoiser and without permission to show noise, the game keeps its own picture.
    if (part(5)) {
        g.draw();
        const bool none = r.record(list, g.inputs(), p, 0, nullptr, false, error) == nullptr;
        submit();
        g.next();
        check(none, "without Ray Reconstruction the game's own picture is used");
        FrameInputs empty;
        check(r.record(list, empty, p, 0, nullptr, true, error) == nullptr && !error.empty(), "missing buffers are refused with a reason");
        bool called = false;
        g.draw();
        ID3D12Resource* got = r.record(list, g.inputs(), p, 0, [&](ID3D12GraphicsCommandList4* l, const DenoiseInputs& d) {
            called = d.width == Game::W && d.height == Game::H && d.noisy && d.output;
            // A plain copy, to test the hand-over.
            D3D12_RESOURCE_BARRIER b[2]{};
            b[0].Transition = {d.noisy, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, kSrv, D3D12_RESOURCE_STATE_COPY_SOURCE};
            b[1].Transition = {d.output, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COPY_DEST};
            l->ResourceBarrier(2, b);
            l->CopyResource(d.output, d.noisy);
            for (auto& x : b) std::swap(x.Transition.StateBefore, x.Transition.StateAfter);
            l->ResourceBarrier(2, b);
            return true;
        }, false, error);
        const Image im = got ? read(got) : Image{};
        g.next();
        check(called && got, "the denoiser sits between tracing and compositing");
        check(got && mean(im, 0.4f, 0.8f, 0.6f, 0.95f).y > 0.05f, "and its result reaches the picture", got ? mean(im, 0.4f, 0.8f, 0.6f, 0.95f).y : 0, 0.05);
    }
    UINT64 hz = 0;
    queue->GetTimestampFrequency(&hz);
    const auto t = r.times(hz);
    std::printf("software timing, says nothing about an RTX card: trace %.1f ms, total %.1f ms; buffers %.0f MB\n", t.rt, t.total, double(r.memory()) / 1048576);
    check(SUCCEEDED(dev->GetDeviceRemovedReason()), "the device is still alive");
    r.release();
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
