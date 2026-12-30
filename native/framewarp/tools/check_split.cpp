// Split screen without the game: two or more views are "drawn" and upscaled on a real Direct3D 12 device, and a stand-in for
// Streamline looks at everything split.cpp hands over. Usage: check_split [--warp]. Exit code 0 when everything holds.
#include "../src/split.h"
#include "../../../beamrt/src/rt/d3d_calls.h"
#include <dxgi1_4.h>
#include <sl.h>
#include <sl_consts.h>
#include <sl_dlss_g.h>
#include <sl_reflex.h>
#include <cstdarg>
#include <cstdio>
#include <map>
#include <vector>

namespace r2w {
std::string g_log;
void logf(Log, const char* fmt, ...) {
    char b[1024];
    va_list a;
    va_start(a, fmt);
    std::vsnprintf(b, sizeof(b), fmt, a);
    va_end(a);
    std::printf("      log: %s\n", b);
    g_log += std::string(b) + "\n";
}
HMODULE self_module() { return GetModuleHandleW(nullptr); }
}  // namespace r2w

using namespace r2w;
static int failed = 0, passed = 0;
static void check(bool ok, const char* what) { std::printf("%s  %s\n", ok ? "ok  " : "FAIL", what); std::fflush(stdout); ok ? ++passed : ++failed; }
#define HR(x) do { const HRESULT h_ = (x); if (FAILED(h_)) { std::printf("FAIL %s: 0x%08lx\n", #x, static_cast<unsigned long>(h_)); std::exit(2); } } while (0)

static ID3D12Device* dev;
static ID3D12CommandQueue* queue;
static ID3D12CommandAllocator* alloc;
static ID3D12GraphicsCommandList* list;
static ID3D12Fence* fence;
static UINT64 fence_at = 0;
static void submit() {
    HR(list->Close());
    ID3D12CommandList* l[] = {list};
    queue->ExecuteCommandLists(1, l);
    HR(queue->Signal(fence, ++fence_at));
    while (fence->GetCompletedValue() < fence_at) Sleep(0);
    if (fence->GetCompletedValue() == UINT64_MAX) { std::printf("FAIL the device was removed\n"); std::exit(2); }
    HR(alloc->Reset());
    HR(list->Reset(alloc, nullptr));
}
static ID3D12Resource* make(D3D12_HEAP_TYPE type, UINT w, UINT h, DXGI_FORMAT f, D3D12_RESOURCE_STATES s) {
    D3D12_HEAP_PROPERTIES hp{type};
    D3D12_RESOURCE_DESC d{};
    d.Dimension = f == DXGI_FORMAT_UNKNOWN ? D3D12_RESOURCE_DIMENSION_BUFFER : D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    d.Width = w; d.Height = h; d.DepthOrArraySize = d.MipLevels = 1; d.Format = f; d.SampleDesc.Count = 1;
    d.Layout = f == DXGI_FORMAT_UNKNOWN ? D3D12_TEXTURE_LAYOUT_ROW_MAJOR : D3D12_TEXTURE_LAYOUT_UNKNOWN;
    ID3D12Resource* r = nullptr;
    HR(dev->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, s, nullptr, IID_PPV_ARGS(&r)));
    return r;
}
static void barrier(ID3D12Resource* r, D3D12_RESOURCE_STATES a, D3D12_RESOURCE_STATES b) {
    D3D12_RESOURCE_BARRIER x{};
    x.Transition = {r, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, a, b};
    list->ResourceBarrier(1, &x);
}
// 32-bit pixels in, whatever they mean.
template <class F> static ID3D12Resource* image(UINT w, UINT h, DXGI_FORMAT f, D3D12_RESOURCE_STATES state, const F& pixel) {
    ID3D12Resource* t = make(D3D12_HEAP_TYPE_DEFAULT, w, h, f, D3D12_RESOURCE_STATE_COPY_DEST);
    const UINT pitch = (w * 4 + 255) & ~255u;
    ID3D12Resource* up = make(D3D12_HEAP_TYPE_UPLOAD, pitch * h, 1, DXGI_FORMAT_UNKNOWN, D3D12_RESOURCE_STATE_GENERIC_READ);
    uint8_t* p = nullptr;
    HR(up->Map(0, nullptr, reinterpret_cast<void**>(&p)));
    for (UINT y = 0; y < h; ++y) for (UINT x = 0; x < w; ++x) { const uint32_t v = pixel(x, y); std::memcpy(p + y * pitch + x * 4, &v, 4); }
    up->Unmap(0, nullptr);
    D3D12_TEXTURE_COPY_LOCATION to{}, from{};
    to.pResource = t; to.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    from.pResource = up; from.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    from.PlacedFootprint.Footprint = {f, w, h, 1, pitch};
    list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
    barrier(t, D3D12_RESOURCE_STATE_COPY_DEST, state);
    submit();
    up->Release();
    return t;
}
static uint32_t read(ID3D12Resource* t, UINT w, UINT h, UINT x, UINT y, DXGI_FORMAT f) {
    const UINT pitch = (w * 4 + 255) & ~255u;
    ID3D12Resource* back = make(D3D12_HEAP_TYPE_READBACK, pitch * h, 1, DXGI_FORMAT_UNKNOWN, D3D12_RESOURCE_STATE_COPY_DEST);
    D3D12_TEXTURE_COPY_LOCATION to{}, from{};
    from.pResource = t; from.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    to.pResource = back; to.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    to.PlacedFootprint.Footprint = {f, w, h, 1, pitch};
    barrier(t, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_COPY_SOURCE);   // the state its tag names
    list->CopyTextureRegion(&to, 0, 0, 0, &from, nullptr);
    barrier(t, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    submit();
    uint8_t* p = nullptr;
    uint32_t v = 0;
    HR(back->Map(0, nullptr, reinterpret_cast<void**>(&p)));
    std::memcpy(&v, p + y * pitch + x * 4, 4);
    back->Release();
    return v;
}
static uint32_t bits(float f) { uint32_t u; std::memcpy(&u, &f, 4); return u; }

// ---------------------------------------------------------------- the stand-in for Streamline

struct Viewport { ID3D12Resource *depth = nullptr, *motion = nullptr; sl::Extent drawn{}, where{}; uint32_t state = 0; sl::Constants constants{}; uint32_t tagged = 0, set = 0; sl::DLSSGOptions options{}; int calls = 0; };
static std::map<uint32_t, Viewport> seen;
static uint32_t token_number = 0;
static int refuse = 0;
static uint32_t trouble = 0;
static int shown_now = 2, shown_whole = 2, refuse_each = 0;
constexpr uint32_t kWhole = 0x5F18;
static int fake_token(sl::FrameToken*& t, const uint32_t* index) { token_number = index ? *index : token_number + 1; t = reinterpret_cast<sl::FrameToken*>(&token_number); return 0; }
static int fake_tag(const sl::FrameToken&, const sl::ViewportHandle& v, const sl::ResourceTag* tags, uint32_t n, void*) {
    Viewport& o = seen[v];
    for (uint32_t i = 0; i < n; ++i) {
        if (tags[i].type == sl::kBufferTypeDepth) { o.depth = static_cast<ID3D12Resource*>(tags[i].resource->native); o.drawn = tags[i].extent; o.state = tags[i].resource->state; }
        if (tags[i].type == sl::kBufferTypeMotionVectors) o.motion = static_cast<ID3D12Resource*>(tags[i].resource->native);
        if (tags[i].type == sl::kBufferTypeBackbuffer) o.where = tags[i].extent;
    }
    o.tagged = token_number;
    return 0;
}
static int fake_constants(const sl::Constants& c, const sl::FrameToken&, const sl::ViewportHandle& v) { seen[v].constants = c; seen[v].set = token_number; return 0; }
static int fake_options(const sl::ViewportHandle& v, const sl::DLSSGOptions& o) { if (o.mode != sl::DLSSGMode::eOff && uint32_t(v) >= 0x5F10) if (const int r = uint32_t(v) == kWhole ? refuse : std::max(refuse, refuse_each)) return r; seen[v].options = o; ++seen[v].calls; return 0; }
static int fake_state(const sl::ViewportHandle& v, sl::DLSSGState& s, const sl::DLSSGOptions*) { s.status = sl::DLSSGStatus(trouble); s.numFramesActuallyPresented = uint32_t(uint32_t(v) == kWhole ? shown_whole : shown_now); return 0; }
static std::vector<std::pair<uint32_t, uint32_t>> marks;   // marker, frame
static int sleeps = 0, reflex_on = 0;
static int fake_marker(uint32_t m, const sl::FrameToken&) { marks.push_back({m, token_number}); return 0; }
static int fake_sleep(const sl::FrameToken&) { ++sleeps; return 0; }
static int fake_reflex(const sl::ReflexOptions& o) { reflex_on += o.mode == sl::ReflexMode::eLowLatency; return 0; }
static bool runs(uint32_t v) { return seen.count(v) && seen[v].options.mode == sl::DLSSGMode::eOn; }

// ---------------------------------------------------------------- the stand-in for the game

constexpr UINT W = 640, H = 360, RW = 160, RH = 180;
static float half_of(int view, UINT x, UINT y) {   // two different landscapes
    const float u = float(x) / RW, v = float(y) / RH;
    return view == 0 ? (v < 0.4f ? 6.f : 0.3f + u) : (u > 0.5f ? 4.f : 0.1f) + (v > 0.7f ? 2.f : 0.f);
}
static uint32_t tone(float c) { const uint32_t b = uint32_t(255 * std::sqrt(c / (1 + c))); return b | b << 8 | b << 16 | 0xFF000000u; }
static pfs::SplitPacket packet(int n, int pictures) {
    pfs::SplitPacket p;
    p.n = unsigned(n); p.on = 1; p.pictures = pictures; p.width = W; p.height = H; p.count = 2;
    for (int i = 0; i < 2; ++i) {
        pfs::SplitView& v = p.view[i];
        v.x = i * int(W / 2); v.w = W / 2; v.h = H;
        v.right[0] = v.fwd[1] = v.up[2] = 1;
        v.pos[0] = i ? 500.f : 10.f; v.pos[1] = (i ? 0.5f : 0.2f) * float(n);   // both drive ahead, at different speeds
        v.fov = 1;
    }
    return p;
}

int main(int argc, char** argv) {
    const bool warp = argc > 1 && !std::strcmp(argv[1], "--warp");
    if (warp || FAILED(D3D12CreateDevice(nullptr, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&dev)))) {
        IDXGIFactory4* factory = nullptr;
        IDXGIAdapter* adapter = nullptr;
        HR(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
        HR(factory->EnumWarpAdapter(IID_PPV_ARGS(&adapter)));
        HR(D3D12CreateDevice(adapter, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&dev)));
    }
    D3D12_COMMAND_QUEUE_DESC qd{};
    HR(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)));
    HR(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc)));
    HR(dev->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc, nullptr, IID_PPV_ARGS(&list)));
    HR(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));

    constexpr auto read_state = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
    ID3D12Resource *color[2], *depth[2], *motion[2];
    for (int i = 0; i < 2; ++i) {
        color[i] = image(RW, RH, DXGI_FORMAT_R32_FLOAT, read_state, [&](UINT x, UINT y) { return bits(half_of(i, x, y)); });
        depth[i] = image(RW, RH, DXGI_FORMAT_R32_FLOAT, read_state, [&](UINT x, UINT) { return bits(0.1f + 0.2f * float(i) + float(x) / 1000); });
        motion[i] = image(RW, RH, DXGI_FORMAT_R16G16_FLOAT, read_state, [&](UINT, UINT) { return i ? 0x3C000000u : 0x00003C00u; });   // one pixel down, one pixel right
    }
    ID3D12Resource* back = image(W, H, DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_STATE_PRESENT,
                                 [](UINT x, UINT y) { return tone(half_of(x >= W / 2, (x % (W / 2)) / 2, y / 2)); });

    split::patience = 0.2;   // the waits are the same, only shorter
    static int handles[4];
    int n = 0;
    bool announce = true;   // the mod's own markers
    // The game draws the right view first: only the pictures tell whose is whose.
    const auto upscale = [&](int view, const void* handle) {
        split::Upscaled u;
        u.handle = handle; u.color = color[view]; u.depth = depth[view]; u.motion = motion[view];
        u.width = u.motion_width = RW; u.height = u.motion_height = RH; u.out_width = W / 2; u.out_height = H;
        u.scale_x = u.scale_y = 1; u.jitter_x = 0.25f; u.jitter_y = -0.125f;
        split::on_upscaled(list, u);
    };
    const auto frame = [&](pfs::SplitPacket p, bool swapped = true, bool one_handle = false, int only = -1) {
        split::on_packet(p);
        for (int k = 0; k < 2; ++k) {
            const int view = swapped ? 1 - k : k;
            if (only < 0 || only == view) upscale(view, &handles[one_handle ? 0 : k]);
        }
        submit();
        if (announce) split::on_present_start(uint32_t(1000 + n));
        split::on_present(queue, back);
    };
    const auto play = [&](int frames, int pictures, auto... rest) { for (int i = 0; i < frames; ++i) { ++n; frame(packet(n, pictures), rest...); Sleep(12); } };
    const uint32_t A = 0x5F10, B = 0x5F11, theirs = 7;

    play(5, 1);
    check(seen.empty() && split::status().state.find("isn't loaded") != std::string::npos, "without Streamline nothing happens, and the reason is told");

    split::Api api;
    api.new_token = fake_token; api.tag_for_frame = fake_tag; api.constants = fake_constants; api.options = fake_options; api.state = fake_state; api.max_viewports = 4;
    split::set_api(api);
    sl::DLSSGOptions mod{}, instead{};
    mod.mode = sl::DLSSGMode::eOn; mod.numFramesToGenerate = 3;
    check(!split::on_options(sl::ViewportHandle(theirs), mod, instead), "outside the split screen the mod's own options pass");
    seen[theirs].options = mod;

    for (int i = 0; i < 300 && !runs(A); ++i) play(1, 3);
    check(runs(A) && runs(B), "each view gets its own frame generation");
    if (failed) return 1;
    check(seen[A].options.numFramesToGenerate == 3 && seen[B].options.numFramesToGenerate == 3, "with the number of pictures the mod asked for");
    check(seen[theirs].options.mode == sl::DLSSGMode::eOff, "the mod's own viewport rests, so nothing is generated twice");
    check(g_log.find("view 1 is upscaler 2") != std::string::npos && g_log.find("view 2 is upscaler 1") != std::string::npos, "the views were told apart by their pictures, not by their order");
    play(3, 3);
    const sl::Extent left{0, 0, W / 2, H}, right{0, W / 2, W / 2, H}, drawn{0, 0, RW, RH};
    check(seen[A].where == left && seen[B].where == right, "each view has its own place in the window");
    check(seen[A].drawn == drawn && seen[B].drawn == drawn && seen[A].state == uint32_t(read_state), "with the size it was drawn at");
    check(seen[A].tagged == uint32_t(1000 + n) && seen[A].set == seen[A].tagged && seen[B].tagged == seen[A].tagged && seen[B].set == seen[A].tagged, "everything belongs to the frame that is presented");
    for (int i = 0; i < 2; ++i) {
        const Viewport& v = seen[i ? B : A];
        float d;
        const uint32_t raw = read(v.depth, RW, RH, 50, 90, DXGI_FORMAT_R32_FLOAT);
        std::memcpy(&d, &raw, 4);
        check(std::fabs(d - (0.15f + 0.2f * float(i))) < 1e-5f, i ? "right view: its own depth" : "left view: its own depth");
        check(read(v.motion, RW, RH, 50, 90, DXGI_FORMAT_R16G16_FLOAT) == (i ? 0x3C000000u : 0x00003C00u), i ? "right view: its own motion" : "left view: its own motion");
        const auto& c = v.constants;
        check(std::fabs(c.mvecScale.x * RW - 1) < 1e-5f && std::fabs(c.mvecScale.y * RH - 1) < 1e-5f && c.jitterOffset.x == 0.25f, "motion vectors are scaled to the view");
        check(c.reset == sl::eFalse && c.depthInverted == sl::eTrue && c.cameraMotionIncluded == sl::eTrue, "steady driving is no cut");
        // A point 10 m ahead, 1 m to the right: where was it a frame ago?
        const float t = std::tan(0.5f), step = i ? 0.5f : 0.2f, aspect = float(W / 2) / H;
        const float now[4] = {1 / (10 * t * aspect), 0, 0.1f / 10, 1};
        float was[4] = {};
        for (int r = 0; r < 4; ++r) { was[0] += now[r] * c.clipToPrevClip.row[r].x; was[1] += now[r] * c.clipToPrevClip.row[r].y; was[2] += now[r] * c.clipToPrevClip.row[r].z; was[3] += now[r] * c.clipToPrevClip.row[r].w; }
        check(std::fabs(was[0] / was[3] - 1 / ((10 + step) * t * aspect)) < 1e-4f && std::fabs(was[2] / was[3] - 0.1f / (10 + step)) < 1e-5f, i ? "right view: its own camera's movement" : "left view: its own camera's movement");
    }
    check(split::on_options(sl::ViewportHandle(theirs), mod, instead) && instead.mode == sl::DLSSGMode::eOff && instead.numFramesToGenerate == 3, "the mod can't switch its own viewport back on meanwhile");
    seen[theirs].options = instead;
    for (int i = 0; i < 120; ++i) play(1, 3);
    check(split::status().feeding && split::status().state == "frame generation runs in every view" && split::status().shown == 2, "the state says so");

    {   // One player jumps to another place on the map.
        pfs::SplitPacket p = packet(++n, 3);
        p.view[1].pos[0] = -3000;
        frame(p);
        check(seen[B].constants.reset == sl::eTrue && seen[A].constants.reset == sl::eFalse, "a jump of one player is a cut in that view only");
    }
    play(1, 3, true, false, 0);
    play(1, 3, true, false, 0);
    const uint32_t last = seen[A].tagged;
    play(1, 3, true, false, 0);
    check(seen[A].tagged == last, "a view that isn't drawn stops the feed instead of repeating old buffers");
    play(3, 3);
    check(seen[A].tagged == uint32_t(1000 + n), "and it goes on when the view is back");

    trouble = 2;
    for (int i = 0; i < 120; ++i) play(1, 3);
    check(split::status().state.find("Reflex") != std::string::npos, "what DLSS complains about is told");
    trouble = 0;

    {   // The menu changes something: everything rests, then starts again.
        pfs::SplitPacket p = packet(++n, 3);
        p.hold = 1;
        frame(p);
        check(!runs(A) && !runs(B) && seen[theirs].options.mode == sl::DLSSGMode::eOn && seen[theirs].options.numFramesToGenerate == 3, "while something is switched everything is off, and the mod has its options back");
        for (int i = 0; i < 300 && !runs(A); ++i) play(1, 3);
        check(runs(A) && runs(B), "and starts again");
    }
    play(2, 0);
    check(!runs(A) && split::status().state == "frame generation is off", "the menu's switch turns it off");
    for (int i = 0; i < 300 && !runs(A); ++i) play(1, 1, true, true);
    play(2, 1, true, true);
    check(runs(A) && seen[A].tagged == uint32_t(1000 + n), "one upscaler for both views works as well");
    {
        float d;
        const uint32_t raw = read(seen[B].depth, RW, RH, 50, 90, DXGI_FORMAT_R32_FLOAT);
        std::memcpy(&d, &raw, 4);
        check(std::fabs(d - 0.35f) < 1e-5f, "and the views keep their own depth");
    }
    {   // The split screen ends.
        pfs::SplitPacket p;
        p.n = unsigned(++n);
        split::on_packet(p);
        split::on_present_start(uint32_t(1000 + n));
        split::on_present(queue, back);
        check(!runs(A) && !runs(B) && seen[theirs].options.mode == sl::DLSSGMode::eOn && !split::active(), "afterwards the mod has its frame generation back");
        const std::string facts = split::facts();
        check(facts.find("functions found") != std::string::npos && facts.find("DLSS 0.0") == std::string::npos && facts.find("split screen: frame generation for 2 views") != std::string::npos, "the report holds the counts and the log");
        std::printf("%s\n", facts.substr(0, facts.find('\n')).c_str());
        check(!split::on_options(sl::ViewportHandle(theirs), mod, instead), "and its options pass again");
    }
    {   // The mod stops announcing frames in split screen: the add-on does it.
        announce = false;
        play(100, 3);
        check(!runs(A) && marks.empty() && split::status().state.find("announces no frames") != std::string::npos, "without announced frames and without the means nothing is made up");
        api.marker = fake_marker; api.sleep = fake_sleep; api.reflex = fake_reflex;
        split::set_api(api);
        for (int i = 0; i < 400 && !runs(A); ++i) play(1, 3);
        play(5, 3);
        check(runs(A) && runs(B) && reflex_on == 1 && sleeps > 5, "the add-on announces the frames itself, with Reflex on");
        check(seen[A].tagged == token_number && seen[B].set == token_number, "the views belong to the announced frame");
        bool order = marks.size() >= 12 && marks.size() % 6 == 5;   // the last one is still on its way
        for (size_t i = 0; i < marks.size(); ++i) order = order && marks[i].first == i % 6;
        check(order, "every frame has its marks once and in order");
        const uint32_t f = token_number;
        play(3, 3, true, false, 0);
        check(token_number == f, "a frame with a missing view isn't announced");
        shown_now = shown_whole = 1;
        for (int i = 0; i < 160; ++i) play(1, 3);
        check(split::status().state.find("no generated pictures") != std::string::npos && split::status().feeding && !split::status().works, "no generated pictures is told");
        shown_now = shown_whole = 2;
        play(100, 3);
        check(split::status().works, "and forgotten when they come");
        announce = true;
        play(3, 3);
        const size_t m = marks.size();
        play(3, 3);
        check(runs(A) && marks.size() == m && marks.back().first == 5 && seen[A].tagged == uint32_t(1000 + n), "when the mod announces frames again, only it does");
        announce = false;
        for (int i = 0; i < 200 && marks.size() == m; ++i) play(1, 3);
        pfs::SplitPacket p;
        p.n = unsigned(++n);
        split::on_packet(p);
        check(marks.back().first == 5 && !runs(A) && seen[theirs].options.mode == sl::DLSSGMode::eOn, "the end of the split screen ends the last frame and gives the mod its options back");
        announce = true;
        api.marker = nullptr; api.sleep = nullptr; api.reflex = nullptr;
        split::set_api(api);
    }
    refuse = 5;
    for (int i = 0; i < 200 && split::status().state.find("refused") == std::string::npos; ++i) play(1, 1);
    check(split::status().state.find("refused") != std::string::npos && !split::status().feeding && seen[theirs].options.mode == sl::DLSSGMode::eOn, "a refusal ends cleanly");
    refuse = 0;
    api.max_viewports = 1;
    split::set_api(api);
    Sleep(1100);
    const auto until = [&](uint32_t v) { for (int i = 0; i < 400 && !runs(v); ++i) play(1, 3); play(3, 3); return runs(v); };
    check(until(kWhole) && !runs(A) && !runs(B) && seen[theirs].options.mode == sl::DLSSGMode::eOff, "a DLSS that takes one view gets the whole window as one picture");
    {
        const Viewport& v = seen[kWhole];
        const sl::Extent all{0, 0, W / 2, H / 2};
        check(v.drawn == all && v.tagged == uint32_t(1000 + n) && v.set == v.tagged && v.where.width == 0, "at the views' resolution, for the frame that is presented");
        bool good = true;
        for (int i = 0; i < 2; ++i) {
            const UINT x = UINT(i) * W / 4 + 50;
            float d;
            const uint32_t raw = read(v.depth, W / 2, H / 2, x, 90, DXGI_FORMAT_R32_FLOAT), m = read(v.motion, W / 2, H / 2, x, 90, DXGI_FORMAT_R16G16_FLOAT);
            std::memcpy(&d, &raw, 4);
            std::printf("      view %d: depth %g, motion %08x\n", i + 1, double(d), m);
            good = good && std::fabs(d - (0.15f + 0.2f * float(i))) < 2e-3f;
            // One pixel of a view: 1/320 of the window across, 1/180 down, as half floats.
            const uint32_t half = i ? m >> 16 : m & 0xFFFF, other = i ? m & 0xFFFF : m >> 16;
            const float value = std::ldexp(1.f + float(half & 0x3FF) / 1024, int(half >> 10) - 15);
            good = good && !other && std::fabs(value * (i ? H / 2.f : W / 2.f) - 1) < 2e-3f;
        }
        check(good, "with every player's depth and motion in their place");
        check(v.constants.mvecScale.x == 1 && v.constants.reset == sl::eFalse && v.constants.clipToPrevClip.row[0].x == 1 && std::fabs(v.constants.cameraAspectRatio - float(W) / H) < 1e-5f, "and no camera of one of them for all");
    }
    for (int i = 0; i < 90; ++i) play(1, 3);
    check(split::status().works && split::facts().find("way whole window (works)") != std::string::npos, "it counts as working, and the report names the way");
    const auto over = [&] { pfs::SplitPacket p; p.n = unsigned(++n); split::on_packet(p); split::on_present_start(uint32_t(1000 + n)); split::on_present(queue, back); };
    over();
    check(!runs(kWhole) && seen[theirs].options.mode == sl::DLSSGMode::eOn, "and ends with the split screen");

    api.max_viewports = 0;
    split::set_api(api);
    refuse_each = 5;
    check(until(kWhole) && g_log.find("(5); trying it with the whole window") != std::string::npos, "refused views lead to the whole window too");
    over();
    refuse_each = 0;
    split::set_api(api);
    shown_now = 1;
    check(until(A), "a new start begins with one viewport per player");
    check(until(kWhole) && !runs(A), "no generated pictures lead to the whole window too");
    for (int i = 0; i < 90; ++i) play(1, 3);
    over();
    check(until(kWhole) && !runs(A), "and the way that worked is remembered");
    over();
    shown_now = 2;
    split::set_api(api);

    // The window is scaled by Windows: the game counts 1.5 times fewer pixels than the views have. And no picture can be compared.
    for (auto& c : color) c = nullptr;
    for (int i = 0; i < 500 && !runs(A); ++i) {
        ++n;
        pfs::SplitPacket p = packet(n, 1);
        p.width = W * 2 / 3; p.height = H * 2 / 3;
        for (int k = 0; k < 2; ++k) { p.view[k].x = k * p.width / 2; p.view[k].w = p.width / 2; p.view[k].h = p.height; }
        frame(p, false);
        Sleep(12);
    }
    check(runs(A) && runs(B) && seen[B].where.left == W / 2 && seen[B].where.width == W / 2, "a scaled window works, and views that can't be compared are taken in order");
    split::reset();
    HR(dev->GetDeviceRemovedReason());
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
