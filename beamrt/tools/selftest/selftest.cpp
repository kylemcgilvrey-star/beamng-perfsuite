// Runs the real ray tracing code against a small Direct3D 12 scene with known answers, without the game.
// Usage: beamrt_selftest [output folder] [--warp] [--part 1..18]. The parts don't depend on each other and can run side by side. Exit code 0 when everything holds.
#include "harness.hpp"
#include "blur_generated.h"
#include "../../src/core/budget.hpp"
#include <sstream>

// A denoiser that blurs everything, in place of NVIDIA's.
struct Blur {
    ID3D12RootSignature* root;
    ID3D12PipelineState* pso = nullptr;
    ID3D12DescriptorHeap* heap = nullptr;
    explicit Blur(const Game& g) : root(g.root) {
        D3D12_COMPUTE_PIPELINE_STATE_DESC cd{};
        cd.pRootSignature = root;
        cd.CS = {kBlur, sizeof(kBlur)};
        HR(dev->CreateComputePipelineState(&cd, IID_PPV_ARGS(&pso)));
        const D3D12_DESCRIPTOR_HEAP_DESC hd{D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 3, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0};
        HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap)));
    }
    void run(ID3D12GraphicsCommandList* l, const DenoiseInputs& d) {
        auto at = cpu_start(heap);
        for (auto* r : {d.noisy, d.output, d.output}) { dev->CreateUnorderedAccessView(r, nullptr, nullptr, at); at.ptr += dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV); }
        barrier(d.noisy, kSrv, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        l->SetDescriptorHeaps(1, &heap);
        l->SetComputeRootSignature(root);
        l->SetPipelineState(pso);
        D3D12_GPU_DESCRIPTOR_HANDLE g;
#if defined(_MSC_VER)
        g = heap->GetGPUDescriptorHandleForHeapStart();
#else
        heap->GetGPUDescriptorHandleForHeapStart(&g);
#endif
        l->SetComputeRootDescriptorTable(1, g);
        l->Dispatch((d.width + 7) / 8, (d.height + 7) / 8, 1);
        barrier(d.noisy, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, kSrv);
    }
    void release() { pso->Release(); heap->Release(); }
};

int main(int argc, char** argv) {
    std::string out = ".";
    bool warp = false;
    int only = 0;
    for (int i = 1; i < argc; ++i)
        if (!std::strcmp(argv[i], "--warp")) warp = true;
        else if (!std::strcmp(argv[i], "--part") && i + 1 < argc) only = std::atoi(argv[++i]);
        else out = argv[i];
    const auto part = [&](int n) { return !only || only == n; };
    open_device(warp);

    Renderer r;
    std::string error;
    if (!r.init(dev, error)) { std::printf("FAIL init: %s\n", error.c_str()); return 2; }
    Game g;
    Preset p;
    p.gi_scale = 1;
    p.sun_shadow_reach = 100;   // the rays themselves are tested against shadows the scene doesn't have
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
    const Image game = average(g, r, p, kGame, 1);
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

    const Image gi = average(g, r, p, BRT_T_OUTPUT, 64, 7);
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
        // Blocks of 8 x 8 pixels on plain open road, against the middle of their row. Anything that floats above it shows here.
        float patch = 0;
        for (int y = 170; y + 8 <= result.h; y += 8) {
            std::vector<float> row;
            for (int x = 0; x + 8 <= result.w; x += 8) row.push_back(mean(result, (float(x) + 0.5f) / float(result.w), (float(y) + 0.5f) / float(result.h), (float(x) + 8.5f) / float(result.w), (float(y) + 8.5f) / float(result.h)).y);
            std::vector<float> sorted = row;
            std::sort(sorted.begin(), sorted.end());
            for (float v : row) patch = std::max(patch, 1 - v / sorted[sorted.size() / 2]);
        }
        check(patch < 0.03f, "no dark patches on open road: darkest block below the others", patch, 0.03);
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
        q.both_lobes = i == 0; q.reflection_scale = i < 2 ? 1 : 2; q.gi_scale = i < 2 ? 1 : i == 3 ? 4 : 2; q.gi_rays = i == 0 ? 2 : 1; q.gi_dark_rays = i == 0 ? 8 : i == 3 ? 2 : 4; q.gi_bounces = i == 3 ? 1 : 2; q.mesh_step = i == 0 ? 2 : i == 1 ? 3 : 4; q.shadow_scope = i == 3 ? 0 : 2;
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

    // --- 7. Under a car: the body stands 25 cm above the road, and its underside is never seen.
    if (part(6)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        g.boxes = {{{0, 5, 0.8f, 0.25f}, {1, 2.2f, 0.55f, 1}, {0.7f, 0.7f, 0.7f, 0}, {}}};
        Preset q;
        const std::ifstream file("presets/Quality.json");
        if (file) { std::stringstream t; t << file.rdbuf(); q.load(t.str()); }
        // Once along the car from above, so roof and side are remembered, then down to the road beside it.
        for (int i = 0; i < 10; ++i) { g.look(-0.5f, {3, 0.3f * float(i), 2.4f}, -0.4f); if (!i) g.prev = g.cam; step(n, q); }
        g.look(-1.25f, {3.6f, 4, 0.55f}, -0.12f);
        for (int i = 0; i < 6; ++i) step(n, q);
        const auto spot = [&](const Image& i, float3 at) { float u, v; where(g.cam, at, u, v); return i.at(int(u * float(i.w)), int(v * float(i.h)))[1]; };
        const float3 under{0.5f, 5, 0}, open_{2.6f, 5, 0};
        Preset one = q;
        one.gi_scale = 1;
        const Image gi = average(g, n, one, BRT_T_OUTPUT, 24, 7);
        save(gi, out + "/8_under_car_gi.bmp");
        float a = 0, b = 0;
        for (int i = -2; i <= 2; ++i) { a += spot(gi, under + float3{0, 0.2f * float(i), 0}) / 5; b += spot(gi, open_ + float3{0, 0.2f * float(i), 0}) / 5; }
        // By hand: 0.5 m from the edge under a slab 0.25 m up, about a tenth of the sky is left, plus a little from the road.
        check(a < 0.2f * b, "it is dark under a car whose underside was never seen: light compared with the open road", a / b, 0.2);
        // Grain in the light handed to the denoiser: the spread of one pixel over time against its mean, under the car.
        const auto grain = [&](Preset pp) {
            pp.gi_scale = 1;   // ray against ray: the traced light itself, before anything else is added
            double spread = 0, level = 0;
            std::vector<Image> frames;
            for (int i = 0; i < 14; ++i) frames.push_back(average(g, n, pp, BRT_T_OUTPUT, 1, 7));
            for (int i = -6; i <= 6; ++i) for (int k = 0; k < 2; ++k) {
                const float3 at = under + float3{0.2f + 0.2f * float(k), 0.12f * float(i), 0};
                double m = 0, v = 0;
                for (const Image& f : frames) m += spot(f, at) / 14.0;
                for (const Image& f : frames) v += (spot(f, at) - m) * (spot(f, at) - m) / 13.0;
                spread += v / 26; level += m / 26;   // variances are pooled: rare bright hits would fool a mean of deviations
            }
            return std::sqrt(spread) / level;
        };
        Preset few = q;
        few.gi_dark_rays = 1;
        const double with1 = grain(few), with4 = grain(q);
        // The same light with six bounces really traced, as the reference.
        Preset full = q;
        full.gi_bounces = 6; full.gi_rays = full.gi_dark_rays = 8;
        const Image ref = average(g, n, full, BRT_T_OUTPUT, 8, 7);
        float ra = 0, rb = 0;
        for (int i = -2; i <= 2; ++i) { ra += spot(ref, under + float3{0, 0.2f * float(i), 0}) / 5; rb += spot(ref, open_ + float3{0, 0.2f * float(i), 0}) / 5; }
        std::printf("      reference with six bounces: under the car %.4f, open road %.4f\n", double(ra), double(rb));
        check(std::abs(a / ra - 1) < 0.25f, "remembered light gives what six traced bounces give, under the car: ratio off by", std::abs(a / ra - 1), 0.25);
        check(std::abs(b / rb - 1) < 0.1f, "and on the open road: ratio off by", std::abs(b / rb - 1), 0.1);
        std::printf("      grain under the car: one ray %.3f, Quality %.3f; light %.4f, open road %.4f\n", with1, with4, double(a), double(b));
        check(with4 < 0.15, "the light under the car holds still from frame to frame: spread of a pixel", with4, 0.15);
        const Image seen = average(g, n, q, BRT_T_OUTPUT, 12, 10);   // shadows alone
        // The body's long side faces the sun or not as a whole: no panel of the car may shade parts of it.
        float lo = 1, hi = 0;
        for (int i = -8; i <= 8; ++i) for (int k = 0; k < 6; ++k) { const float x = spot(seen, {1, 5 + 0.2f * float(i), 0.4f + 0.17f * float(k)}); lo = std::min(lo, x); hi = std::max(hi, x); }
        check(hi - lo < 0.1f, "the car's own panels leave no marks on its side", hi - lo, 0.1);
        save(average(g, n, q, BRT_T_OUTPUT, 12), out + "/9_under_car.bmp");
        n.release();
        g.day();
    }
    const auto quality = [] {
        Preset q;
        const std::ifstream file("presets/Quality.json");
        if (file) { std::stringstream t; t << file.rdbuf(); q.load(t.str()); }
        return q;
    };
    // --- 8. A mountainside, driven towards: with the sun on it, and in its own shade as the game has already drawn it.
    // Neither may turn dark in places, near or far.
    for (const bool sunny : {true, false}) if (part(sunny ? 7 : 9)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.boxes.clear(); g.mountain = true;
        g.sun.y = std::fabs(g.sun.y) * (sunny ? -1.f : 1.f);
        const Preset q = quality();
        for (int i = 0; i < 30; ++i) { g.look(0.25f - 0.01f * float(i), {0, -250 + 10.f * float(i), 1.6f}, 0.2f); if (!i) g.prev = g.cam; step(n, q); }
        const Image before = average(g, n, q, kGame, 1), after = average(g, n, q, BRT_T_OUTPUT, 20);
        const std::string tag = sunny ? "sunny" : "shade", what = sunny ? "a sunlit mountain" : "a mountain in shade";
        save(before, out + "/A_" + tag + "_game.bmp"); save(after, out + "/B_" + tag + ".bmp");
        { save(average(g, n, q, BRT_T_OUTPUT, 12, 10), out + "/C_" + tag + "_shadows.bmp"); save(average(g, n, q, BRT_T_OUTPUT, 12, 7), out + "/C_" + tag + "_gi.bmp"); }
        double sum = 0; int blocks = 0, dark = 0; float worst = 1;
        for (int y = 0; y + 6 <= before.h * 2 / 3; y += 6) for (int x = 0; x + 6 <= before.w; x += 6) {
            double a = 0, b = 0; bool sky = false;
            for (int j = 0; j < 6; ++j) for (int i = 0; i < 6; ++i) { sky = sky || before.at(x + i, y + j)[3] > 0.5f; a += before.at(x + i, y + j)[1]; b += after.at(x + i, y + j)[1]; }
            if (sky) continue;
            const float ratio = float(b / a);
            ++blocks; sum += ratio; dark += ratio < (sunny ? 0.8f : 0.65f); worst = std::min(worst, ratio);
        }
        check(blocks > 300 && std::fabs(sum / blocks - 1) < 0.12, (what + " keeps its brightness: ratio").c_str(), sum / std::max(blocks, 1), 1);
        check(dark < 0.02 * blocks, ("no dark patches on " + what + ": share of blocks").c_str(), double(dark) / std::max(blocks, 1), 0.02);
        std::printf("      darkest block: %.2f of the game's\n", worst);
        n.release();
        g.sun = noon; g.mountain = false; g.day();
    }

    // --- 9. Tyres: black rubber stays black, and doesn't shine like the paint above it.
    if (part(8)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        g.boxes = {{{0, 5, 0.8f, 0.25f}, {1, 2.2f, 0.55f, 1}, {0.5f, 0.05f, 0.05f, 0}, {}},
                   {{0.95f, 3.6f, 0.34f, 0}, {0.12f, 0.33f, 0.33f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}, {{0.95f, 6.4f, 0.34f, 0}, {0.12f, 0.33f, 0.33f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}};
        for (int i = 0; i < 2; ++i) g.packet.wheel[i] = {0, {0.95f, i ? 1.4f : -1.4f, -0.335f}, {1, 0, 0}, 0.34f, 0.12f};
        g.wheels = 2;
        const Preset q = quality();
        g.look(-1.25f, {4.2f, 3.6f, 0.9f}, -0.12f); g.prev = g.cam;
        for (int i = 0; i < 6; ++i) step(n, q);
        const Image before = average(g, n, q, kGame, 1), after = average(g, n, q, BRT_T_OUTPUT, 32), spec = average(g, n, q, BRT_T_SPECULAR, 1);
        save(before, out + "/D_tyres_game.bmp"); save(after, out + "/E_tyres.bmp");
        const auto spot = [&](const Image& i, float3 at) { float u, v; where(g.cam, at, u, v); return mean(i, u - 0.01f, v - 0.015f, u + 0.01f, v + 0.015f).y; };
        for (const float z : {0.2f, 0.34f, 0.55f}) {
            const float a = spot(before, {1.07f, 3.6f, z}), b = spot(after, {1.07f, 3.6f, z});
            // By hand: half of what a tyre faces is sunlit road, so it gets about 1.5 times the game's flat light. Not three times.
            check(b > 0.5f * a && b < 1.7f * a, ("a tyre keeps its black, height " + std::to_string(z).substr(0, 4) + " m: ratio").c_str(), b / a, 1);
        }
        const float roof = spot(spec, {1, 4.6f, 1.1f}), rubber = spot(spec, {1.07f, 3.6f, 0.55f});
        check(rubber < 0.75f * roof, "rubber has no clear coat: reflectivity against the paint", rubber / roof, 0.75);
        n.release();
        g.wheels = 0;
        g.day();
    }
    // --- 10. Slats beside the car, seen a moment ago and now behind the camera. The game has them in its own shadow map;
    // the round pieces they are remembered as must not be stamped on the car's paint.
    if (part(10)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.sun = {0.85f, -0.2f, 0.4873f};
        g.boxes = {{{0, 5, 0.8f, 0}, {1, 2.2f, 0.7f, 1}, {0.6f, 0.6f, 0.6f, 0}, {}}};
        for (int i = 0; i < 6; ++i) g.boxes.push_back({{3.6f, 1.2f + 0.8f * float(i), 1.6f, 0}, {0.05f, 0.12f, 1.6f, 0}, {0.3f, 0.2f, 0.1f, 0}, {}});
        const Preset q = quality();
        // From the car's side first, so the faces towards it are remembered, then between slats and car.
        for (int i = 0; i < 16; ++i) { g.look(1.57f, {1.3f, 1 + 0.3f * float(i), 1.9f}); if (!i) g.prev = g.cam; step(n, q); }
        g.look(-1.57f, {3.2f, 5, 1.2f});
        for (int i = 0; i < 3; ++i) step(n, q);
        const Image seen = average(g, n, q, BRT_T_OUTPUT, 12, 10);
        save(seen, out + "/F_slats.bmp");
        int marks = 0, all = 0;
        for (int i = -12; i <= 12; ++i) for (int k = 0; k < 8; ++k) { float u, v; where(g.cam, {1, 5 + 0.1f * float(i), 0.4f + 0.13f * float(k)}, u, v); ++all; marks += seen.at(int(u * float(seen.w)), int(v * float(seen.h)))[1] < 0.8f; }
        check(marks == 0, "no round marks on the paint from things out of view: share of points", double(marks) / all, 0);
        n.release();
        g.sun = noon;
        g.day();
    }
    // --- 11. Matte black on the upper body, like a spare tyre, flares or a roll cage: no sky may appear on it that the game
    // didn't show. Black gloss paint next to it does show the sky, and keeps its clear coat.
    if (part(11)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        g.boxes = {{{0, 5, 0.8f, 0}, {1, 2.2f, 0.6f, 1}, {0.5f, 0.05f, 0.05f, 0}, {}},
                   {{0.5f, 5, 1.44f, 0}, {0.5f, 1.8f, 0.04f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}, {{-0.5f, 5, 1.44f, 0}, {0.45f, 1.8f, 0.04f, 0}, {0.03f, 0.03f, 0.03f, 1}, {}},
                   {{0, 2.76f, 0.9f, 0}, {0.9f, 0.04f, 0.3f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}};
        const Preset q = quality();
        const float3 noon = g.sun;
        g.sun = {0, 0.5f, -0.8660254f};   // dusk: only the sky's light
        for (const bool low : {false, true}) {
            g.look(0, {0, 0.2f, low ? 1.9f : 3.2f}, low ? -0.12f : -0.4f); g.prev = g.cam;
            for (int i = 0; i < 8; ++i) step(n, q);
            const Image before = average(g, n, q, kGame, 1), after = average(g, n, q, BRT_T_OUTPUT, 24), spec = average(g, n, q, BRT_T_SPECULAR, 1);
            const std::string tag = low ? "low" : "high";
            save(before, out + "/G_matte_" + tag + "_game.bmp"); save(after, out + "/H_matte_" + tag + ".bmp");
            const auto spot = [&](const Image& i, float3 at) { float u, v; where(g.cam, at, u, v); return mean(i, u - 0.008f, v - 0.006f, u + 0.008f, v + 0.006f).y; };
            const float3 top{0.5f, 5, 1.48f}, back{0.4f, 2.72f, 0.95f}, paint{-0.5f, 5, 1.48f};
            check(spot(after, top) < 1.35f * spot(before, top), ("matte black gets no whitish layer, seen from " + tag + ": ratio").c_str(), spot(after, top) / spot(before, top), 1);
            check(spot(after, back) < 1.7f * spot(before, back), ("nor at the back: ratio"), spot(after, back) / spot(before, back), 1);
            const float kept = spot(after, paint) / spot(before, paint);
            check(kept > 0.7f && kept < 1.35f, "gloss paint keeps its brightness: ratio", kept, 1);
            check(spot(spec, paint) > 1.5f * spot(spec, top), "and its clear coat: reflectivity against the matte part", spot(spec, paint) / spot(spec, top), 1.5);
        }
        n.release();
        g.sun = noon;
        g.day();
    }
    // --- 12. Trees and grass in the wind. Their real shadows are in the game's shadow maps; the screen mesh catches other leaves
    // every frame, and what it adds must not flicker. Blocks of 8 x 8 pixels over 4 frames are about what a denoiser averages.
    if (part(12)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        g.boxes = {{{-3, 3.6f, 0.8f, 0}, {0.3f, 0.3f, 0.8f, 0}, {0.5f, 0.5f, 0.5f, 0}, {}}};   // a post on open ground keeps its shadow
        g.plants = true; g.still = std::getenv("BRT_STILL") != nullptr;
        const float3 noon = g.sun;
        g.sun = {0.6f, -0.35f, 0.72f};
        const Preset q = quality();
        g.look(0, {0, -2, 1.7f}); g.prev = g.cam;
        for (int i = 0; i < 12; ++i) step(n, q);
        save(average(g, n, q, kGame, 1), out + "/I_plants_game.bmp");
        save(average(g, n, q, BRT_T_OUTPUT, 1, 10), out + "/I_plants_shadows.bmp");
        // How much the picture's brightness against the game's own of the same frame changes from one group of frames to the next.
        const auto flicker = [&](int view, const Preset& pp) {
            std::vector<std::vector<double>> t;
            for (int i = 0; i < 8; ++i) {
                std::vector<double> ours, theirs;
                for (int k = 0; k < 4; ++k) {
                    g.draw();
                    FrameInputs in = g.inputs();
                    in.debug_view = view;
                    std::string e;
                    if (!n.record(list, in, pp, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
                    const Image a = read(n.texture(BRT_T_OUTPUT)), b = read(g.colour);
                    g.next();
                    size_t at = 0;
                    for (int y = 0; y + 8 <= a.h * 3 / 4; y += 8) for (int x = 0; x + 8 <= a.w; x += 8, ++at) {
                        if (ours.size() <= at) { ours.push_back(0); theirs.push_back(0); }
                        for (int v = 0; v < 64; ++v) { ours[at] += a.at(x + v % 8, y + v / 8)[1]; theirs[at] += view ? 1 : b.at(x + v % 8, y + v / 8)[1]; }
                    }
                }
                for (size_t k = 0; k < ours.size(); ++k) ours[k] /= theirs[k];
                t.push_back(ours);
            }
            double sum = 0;
            for (size_t k = 0; k < t[0].size(); ++k) {
                double a = 0, b = 0;
                for (const auto& i : t) { a += i[k]; b += i[k] * i[k]; }
                a /= double(t.size());
                sum += std::sqrt(std::max(b / double(t.size()) - a * a, 0.));
            }
            return sum / double(t[0].size());
        };
        const double sun = flicker(10, q), all = flicker(0, q);
        check(sun < 0.005, "shadows on plants in the wind hold still: change of their brightness", sun, 0.005);
        check(all < 0.016, "and so does the picture against the game's own", all, 0.016);
        // At its usual length the shadow is a bit lighter here: the post's side facing this spot is out of view, and its far side is 1.5 m off.
        for (const float reach : {100.f, q.sun_shadow_reach}) {
            Preset l = q;
            l.sun_shadow_reach = reach;
            const f4 post = near_point(average(g, n, l, BRT_T_OUTPUT, 8, 10), g.cam, {-3.6f, 3.6f, 0}, 0.006f);
            const float limit = reach > 50 ? 0.3f : 0.45f;
            check(post.x < limit, reach > 50 ? "a post on open ground keeps its shadow" : "also with the usual length of traced shadows", post.x, limit);
        }
        n.release();
        g.sun = noon; g.plants = false;
        g.day();
    }
    // --- 13. Low sun over rough ground, driving past posts, a wall and a car. The game's own shadows are complete here, so whatever
    // gets darker than its picture is a false shadow, and whatever changes from one group of frames to the next is flicker.
    if (part(13)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.boxes = {{{-1.5f, 9, 0.8f, 0}, {0.9f, 2.1f, 0.55f, 1}, {0.5f, 0.5f, 0.5f, 0}, {}}, {{12, 45, 2, 0}, {8, 0.2f, 2, 0}, {0.5f, 0.45f, 0.4f, 0}, {}}};
        for (int i = 0; i < 6; ++i) g.boxes.push_back({{i % 2 ? 4.f : -5.f, 6 + 7 * float(i), 1.2f, 0}, {0.08f, 0.08f, 1.2f, 0}, {0.4f, 0.3f, 0.2f, 0}, {}});
        g.rough = true;
        Preset q = quality();
        q.gi = q.reflections = false;   // the sun alone
        for (const bool low : {false, true}) {
            g.sun = low ? float3{0.79f, 0.56f, 0.25f} : float3{0.55f, 0.48f, 0.683f};
            const std::string tag = low ? "low sun" : "high sun";
            float at = 0;
            const auto drive = [&] { g.look(0, {0, at, 1.6f}, -0.08f); at += 0.12f; };
            drive(); g.prev = g.cam;
            for (int i = 0; i < 6; ++i) { step(n, q); drive(); }
            save(average(g, n, q, BRT_T_OUTPUT, 8, 10), out + "/K_rough_" + (low ? "low" : "high") + "_sun.bmp");
            std::vector<std::vector<double>> t;
            double darker = 0, places = 0;
            for (int i = 0; i < 8; ++i) {
                std::vector<double> ours, theirs;
                for (int k = 0; k < 4; ++k) {
                    g.draw();
                    std::string e;
                    if (!n.record(list, g.inputs(), q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
                    const Image a = read(n.texture(BRT_T_OUTPUT)), b = read(g.colour);
                    if (!i && !k) { save(b, out + "/K_rough_" + (low ? "low" : "high") + "_game.bmp"); save(a, out + "/K_rough_" + (low ? "low" : "high") + "_result.bmp"); }
                    g.next(); drive();
                    size_t cell = 0;
                    for (int y = 0; y + 4 <= a.h; y += 4) for (int x = 0; x + 4 <= a.w; x += 4, ++cell) {
                        if (ours.size() <= cell) { ours.push_back(0); theirs.push_back(0); }
                        for (int v = 0; v < 16; ++v) { ours[cell] += a.at(x + v % 4, y + v / 4)[1]; theirs[cell] += b.at(x + v % 4, y + v / 4)[1]; }
                    }
                }
                for (size_t k = 0; k < ours.size(); ++k) { ours[k] /= std::max(theirs[k], 1e-6); darker += ours[k] < 0.8; ++places; }
                t.push_back(ours);
            }
            double moves = 0;
            for (size_t k = 0; k < t[0].size(); ++k) for (size_t i = 1; i < t.size(); ++i) moves += std::fabs(t[i][k] - t[i - 1][k]);
            moves /= double(t[0].size() * (t.size() - 1));
            check(darker / places < 0.002, (tag + ": no shadows the game doesn't have: share of the picture").c_str(), darker / places, 0.002);
            check(moves < 0.01, (tag + ": and the light holds still while driving: change").c_str(), moves, 0.003);
            save(average(g, n, quality(), BRT_T_OUTPUT, 24), out + "/K_rough_" + (low ? "low" : "high") + "_all.bmp");
        }
        n.release();
        g.sun = noon; g.rough = false;
        g.day();
    }
    // --- 14. A kart: a narrow frame between four wheels, open in between, driving with the camera behind it. The ground seen through
    // the gaps lies inside the car's box; no dark rectangle of that box's shape may show on it.
    if (part(14)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.rough = true;
        const Preset q = quality();
        for (const bool low : {false, true}) {
            g.sun = low ? float3{0.86f, 0.3f, 0.41f} : float3{0.3f, 0.25f, 0.92f};
            const std::string tag = low ? "low" : "high";
            float at = 0;
            const auto place = [&](float moved) {
                g.look(0, {0, at - 3.2f, 2.3f}, -0.6f);
                const f4 m{0, moved, 0, 0};
                g.boxes = {{{0, at, 0.2f, 0}, {0.18f, 0.75f, 0.05f, 0}, {0.1f, 0.1f, 0.1f, 0}, m}, {{0, at - 0.2f, 0.45f, 0}, {0.18f, 0.15f, 0.2f, 0}, {0.3f, 0.1f, 0.1f, 0}, m}};
                for (int i = 0; i < 4; ++i) g.boxes.push_back({{i & 1 ? 0.7f : -0.7f, at + (i & 2 ? 0.75f : -0.75f), 0.18f, 0}, {0.09f, 0.18f, 0.18f, 0}, {0.03f, 0.03f, 0.03f, 0}, m});
                g.open.id = 30; g.open.centre = {0, at, 0.4f}; g.open.half = {0.8f, 1, 0.45f};
                g.wheels = 4;
                for (int i = 0; i < 4; ++i) { Wheel w; w.pos = {i & 1 ? 0.7f : -0.7f, i & 2 ? 0.75f : -0.75f, -0.22f}; w.radius = 0.18f; w.half_width = 0.09f; g.packet.wheel[i] = w; }
            };
            place(0); g.prev = g.cam;
            Image ours, theirs;
            for (int i = 0; i < 44; ++i) {
                g.draw();
                std::string e;
                if (!n.record(list, g.inputs(), q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); return 2; }
                if (i < 20) submit();
                else {
                    const Image a = read(n.texture(BRT_T_OUTPUT)), b = read(g.colour);
                    if (ours.px.empty()) { ours = a; theirs = b; } else for (size_t k = 0; k < a.px.size(); ++k) { ours.px[k] += a.px[k]; theirs.px[k] += b.px[k]; }
                }
                g.next(); at += 0.1f; place(0.1f);
            }
            for (Image* i : {&ours, &theirs}) for (float& v : i->px) v /= 24;
            save(theirs, out + "/L_kart_" + tag + "_game.bmp"); save(ours, out + "/L_kart_" + tag + "_result.bmp");
            const auto ratio = [&](float x, float y) { const f4 a = near_point(ours, g.cam, {x, at + y, 0}, 0.012f), b = near_point(theirs, g.cam, {x, at + y, 0}, 0.012f); return a.y / b.y; };
            const float gap = std::min(std::min(ratio(-0.45f, 0), ratio(0.45f, 0)), std::min(ratio(-0.45f, -0.3f), ratio(0.45f, -0.3f))), beside = std::min(ratio(-1.3f, 0), ratio(1.3f, 0));
            check(gap > 0.7f, (tag + " sun: the ground in a kart's gaps keeps its light: ratio").c_str(), gap, 0.7);
            check(beside > 0.88f, (tag + " sun: and the ground beside it: ratio").c_str(), beside, 0.88);
        }
        n.release();
        g.sun = noon; g.rough = false; g.wheels = 0; g.open = {};
        g.day();
    }
    // --- 15. The same block at six distances, with as many pixels per degree as a screen of 1080 lines. The light at its foot is the
    // same everywhere, so what BeamRT adds must not fade in while one drives up to it.
    if (part(15)) {
        const float3 noon = g.sun;
        g.zoom = 5;
        const float far_[6] = {15, 30, 50, 80, 120, 180};
        g.boxes.clear();
        for (int i = 0; i < 6; ++i) g.boxes.push_back({{0, 0, 0.6f, 0}, {1.2f, 0.6f, 0.6f, 0}, {0.4f, 0.4f, 0.4f, 0}, {}});
        for (const bool sun : {false, true}) {
            Preset q = quality();
            q.reflections = false;
            (sun ? q.gi : q.sun_shadows) = false;
            g.sun = sun ? float3{0.3f, 0.62f, 0.725f} : float3{0, 0.5f, -0.8660254f};   // from behind the blocks: their shadows fall towards the camera. Below the horizon for the sky's light
            float effect[6];
            for (int i = 0; i < 6; ++i) {   // one at a time: they would stand in each other's light
                Renderer n;
                if (!n.init(dev, error)) return 2;
                g.boxes = {{{0, far_[i], 0.6f, 0}, {1.2f, 0.6f, 0.6f, 0}, {0.4f, 0.4f, 0.4f, 0}, {}}};
                g.zoom = 1;   // a look at the sky all round: its light is learned from what was seen of it
                for (int k = 0; k < 6; ++k) { g.look(1.05f * float(k), {0, 0, 0.25f * far_[i]}, 0.5f); g.prev = g.cam; step(n, q); }
                g.zoom = 5;
                g.look(0, {0, 0, 0.25f * far_[i]}, -std::atan(0.25f)); g.prev = g.cam;
                for (int k = 0; k < 3; ++k) step(n, q);
                const Image a = average(g, n, q, BRT_T_OUTPUT, 24), b = average(g, n, q, kGame, 16);
                const float3 foot{0, far_[i] - 0.6f - 0.4f, 0};
                float u, v;
                where(g.cam, foot, u, v);
                const float w = 0.5f / far_[i] / (2 * g.cam.tan_x);   // half a metre to both sides, one or two lines high
                effect[i] = 1 - mean(a, u - w, v - 0.006f, u + w, v + 0.006f).y / mean(b, u - w, v - 0.006f, u + w, v + 0.006f).y;
                if (i == 3) save(a, out + (sun ? "/M_far_sun.bmp" : "/M_far_gi.bmp"));
                n.release();
            }
            for (float& e : effect) e = std::max(e, 0.f);
            std::printf("      %s taken away at the foot, 15 to 180 m:", sun ? "sunlight" : "sky light");
            for (float e : effect) std::printf(" %.3f", e);
            std::printf("\n");
            check(effect[3] > 0.6f * effect[0], sun ? "contact shadows at 80 m are like those at 15 m: share" : "traced sky light at 80 m is like that at 15 m: share", effect[3] / effect[0], 0.6);
            check(effect[4] > 0.4f * effect[0], "and most of it is there at 120 m: share", effect[4] / effect[0], 0.4);
        }
        g.zoom = 1; g.sun = noon;
        g.day();
    }
    // --- 16. The brightness of the whole picture against the game's, frame by frame. Nothing about a drive may make it jump: not a restart
    // of the picture (a stutter, another camera), not where the camera has looked so far, not a change of the ray time limit's step.
    if (part(16)) {
        const float3 noon = g.sun;
        g.day(); g.glow = true; g.sun = normalize({0.45f, 0.63f, 0.63f});
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const Preset full = quality();
        const auto shot = [&](const Preset& q, bool restart) {
            g.draw();
            FrameInputs in = g.inputs();
            in.reset = restart;
            std::string e;
            if (!n.record(list, in, q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
            const Image a = read(n.texture(BRT_T_OUTPUT)), b = read(g.colour);
            g.next();
            // Places in shade in the lower half: no sky in it, and sunlight would hide what the rest does.
            const float bright = mean(b, 0, 0.55f, 1, 1).y;
            float x = 0, y = 1e-6f;
            for (int v = b.h * 55 / 100; v < b.h; ++v) for (int u = 0; u < b.w; ++u) if (const float l = b.at(u, v)[1]; l < 0.6f * bright) { x += a.at(u, v)[1]; y += l; }
            return x / y;
        };
        for (int k = 0; k < 72; ++k) { g.look(0.262f * float(k), {0, -2, 1.6f}, 0.15f); if (k == 0) g.prev = g.cam; step(n, full); }
        const auto drive = [&](int k) { g.look(0.5f, {0, -2 + 0.05f * float(k), 1.6f}); };
        drive(0); g.prev = g.cam;
        float before = 0, worst = 0;
        std::printf("      restart:");
        for (int k = 0; k < 24; ++k) {
            drive(k);
            const float v = shot(full, k == 12);
            if (k >= 6 && k < 12) before += v / 6;
            if (k >= 12) worst = std::max(worst, std::fabs(v / before - 1));
            if (k >= 6) std::printf(" %.3f", v);
        }
        std::printf("\n");
        check(worst < 0.02f, "a restart of the picture keeps its brightness: change", worst, 0.02);
        std::printf("      steps:");
        SpeedGovernor s;
        float level[5];
        for (s.step = 0; s.step < 5; ++s.step) {
            Preset q = full;
            s.ease(q);
            float sum = 0;
            for (int k = 0; k < 10; ++k) { drive(24); const float v = shot(q, false); if (k >= 2) sum += v / 8; }
            level[s.step] = sum;
            std::printf(" %.3f", sum);
        }
        std::printf("\n");
        check(*std::max_element(level, level + 5) / *std::min_element(level, level + 5) - 1 < 0.02f, "and so do the steps of the ray time limit: change", *std::max_element(level, level + 5) / *std::min_element(level, level + 5) - 1, 0.02);
        n.release();
        // A fresh start that has seen one side of the sky only, then turns: what is learned on the way must come in slowly.
        if (!n.init(dev, error)) return 2;
        std::printf("      turning:");
        float last = 0, jump = 0;
        for (int k = 0; k < 40; ++k) {   // 9 degrees a frame would be a different picture: the same view returns every second frame
            const bool away = k % 2 == 1;
            g.look(0.5f + (away ? 0.157f * float(k) : 0), {0, -2, 1.6f}, away ? 0.4f : 0);
            g.prev = g.cam;
            const float v = shot(full, false);
            if (away) continue;
            if (k >= 6) jump = std::max(jump, std::fabs(v / last - 1));
            last = v;
            std::printf(" %.3f", v);
        }
        std::printf("\n");
        check(jump < 0.02f, "learning the sky never makes the picture jump: change from look to look", jump, 0.02);
        n.release();
        g.sun = noon; g.glow = false;
    }
    // --- 17. Behind the wheel. Light only comes in through the windows, so most rays find the dark cabin and a few the bright sky.
    if (part(17)) {
        const float3 noon = g.sun;
        g.cabin = true; g.sun = normalize({0.45f, 0.63f, 0.63f});
        const f4 grey{0.12f, 0.12f, 0.13f, 0};
        g.boxes = {{{0, 0, 1.38f, 0}, {0.75f, 0.9f, 0.03f, 0}, grey, {}},            // roof
                   {{-0.8f, 0.4f, 0.6f, 0}, {0.05f, 1.3f, 0.35f, 0}, grey, {}},      // doors, open above
                   {{0.8f, 0.4f, 0.6f, 0}, {0.05f, 1.3f, 0.35f, 0}, grey, {}},
                   {{0, 0.95f, 0.65f, 0}, {0.75f, 0.2f, 0.25f, 0}, grey, {}},        // dashboard
                   {{0, 1.7f, 0.75f, 0}, {0.8f, 0.5f, 0.08f, 0}, {0.5f, 0.08f, 0.05f, 1}, {}},   // bonnet, painted
                   {{0, -0.95f, 0.8f, 0}, {0.75f, 0.05f, 0.55f, 0}, grey, {}},       // the back
                   {{0, 0.2f, 0.28f, 0}, {0.8f, 1.9f, 0.04f, 0}, grey, {}},          // floor
                   {{0.36f, 0.62f, 0.92f, 0}, {0.16f, 0.02f, 0.02f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}};   // the wheel's rim
        g.open = {}; g.open.id = 77; g.open.centre = {0, 0.2f, 0.75f}; g.open.half = {0.95f, 2.1f, 0.75f};
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const Preset full = quality();
        for (int k = 0; k < 26; ++k) {   // once round the car from outside, then inside
            const float a = 0.262f * float(k);
            g.look(a, {-4.5f * std::sin(a), -4.5f * std::cos(a), 2.2f}, -0.25f); g.prev = g.cam; step(n, full);
        }
        for (int k = 0; k < 30; ++k) { g.look(0.209f * float(k), {-0.36f, -0.1f, 1.12f}, -0.2f + 0.3f * float(k % 3 - 1)); g.prev = g.cam; step(n, full); }
        g.look(0.12f, {-0.36f, -0.1f, 1.12f}, -0.22f); g.prev = g.cam;
        // How grainy one frame of the cabin is, against its neighbours on the same flat surface. Ray Reconstruction starts from this.
        const auto grain = [&](const char* tag, const Preset& q) {
            double off = 0, all = 0, was = 0;
            for (int k = 0; k < 18; ++k) {
                g.look(0.12f + 0.002f * std::sin(float(k)), {-0.36f, -0.1f, 1.12f + 0.002f * std::sin(float(k) * 1.7f)}, -0.22f + 0.002f * std::sin(float(k) * 1.3f));   // the car shakes
                if (k == 0) g.prev = g.cam;
                g.draw();
                std::string e;
                if (!n.record(list, g.inputs(), q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
                if (k < 15) { submit(); g.next(); continue; }
                const Image x = read(n.texture(BRT_T_OUTPUT)), plain = read(g.colour);
                g.next();
                for (int v = 1; v + 1 < x.h; ++v) for (int u = 1; u + 1 < x.w; ++u) {
                    const float3 d = g.cam.fwd + g.cam.right * ((2 * (float(u) + 0.5f) / float(x.w) - 1) * g.cam.tan_x) + g.cam.up * ((1 - 2 * (float(v) + 0.5f) / float(x.h)) * g.cam.tan_y);
                    const float c = plain.at(u, v)[1], l = plain.at(u - 1, v)[1], rt = plain.at(u + 1, v)[1], t = plain.at(u, v - 1)[1], o = plain.at(u, v + 1)[1];
                    if (plain.at(u, v)[3] > 0.5f || d.z > -0.15f || std::max({std::fabs(l - c), std::fabs(rt - c), std::fabs(t - c), std::fabs(o - c)}) > 0.01f * c) continue;
                    off += std::fabs(x.at(u, v)[1] - 0.25f * (x.at(u - 1, v)[1] + x.at(u + 1, v)[1] + x.at(u, v - 1)[1] + x.at(u, v + 1)[1]));
                    all += x.at(u, v)[1]; was += c;
                }
                if (k == 17 && std::strlen(tag) > 5) { save(x, out + "/N_cockpit_frame.bmp"); save(plain, out + "/N_cockpit_game.bmp"); }
            }
            std::printf("      %-12s grain %.3f of the brightness, which is %.3f of the game's\n", tag, off / all, all / was);
            return off / all;
        };
        Preset q = full; q.reflections = q.sun_shadows = false; grain("light", q);
        const double got = grain("everything", full);
        check(got < 0.085, "the cabin's grain before Ray Reconstruction: share of its brightness", got, 0.085);
        save(average(g, n, full, BRT_T_OUTPUT, 12), out + "/N_cockpit.bmp");
        // Cloth and grained plastic: what is left of their pattern when the denoiser takes all of it for noise.
        g.cloth = true;
        Blur blur(g);
        const auto smooth = [&](ID3D12GraphicsCommandList4* l, const DenoiseInputs& d) { blur.run(l, d); return true; };
        double same = 0, own = 0, bright = 0, was = 0;
        for (int k = 0; k < 24; ++k) {
            g.look(0.12f + 0.002f * std::sin(float(k)), {-0.36f, -0.1f, 1.12f}, -0.3f); if (k == 0) g.prev = g.cam;
            g.draw();
            std::string e;
            if (!n.record(list, g.inputs(), full, 0, smooth, true, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
            if (k < 22) { submit(); g.next(); continue; }
            const Image x = read(n.texture(BRT_T_OUTPUT)), plain = read(g.colour);
            g.next();
            const auto fine = [](const Image& i, int u, int v) { return double(i.at(u, v)[1] - 0.25f * (i.at(u - 2, v)[1] + i.at(u + 2, v)[1] + i.at(u, v - 2)[1] + i.at(u, v + 2)[1])); };
            for (int v = 2; v + 2 < x.h; ++v) for (int u = 2; u + 2 < x.w; ++u) {
                const float3 d = g.cam.fwd + g.cam.right * ((2 * (float(u) + 0.5f) / float(x.w) - 1) * g.cam.tan_x) + g.cam.up * ((1 - 2 * (float(v) + 0.5f) / float(x.h)) * g.cam.tan_y);
                const double a = fine(plain, u, v), c = plain.at(u, v)[1];
                if (plain.at(u, v)[3] > 0.5f || d.z > -0.2f || std::fabs(a) > 0.9 * c) continue;
                same += a * fine(x, u, v); own += a * a; bright += x.at(u, v)[1]; was += c;
            }
            if (k == 23) { save(x, out + "/N_cloth.bmp"); save(plain, out + "/N_cloth_game.bmp"); }
        }
        const double level = bright / was, kept = same / own / level;
        std::printf("      cloth: %.3f of the game's brightness\n", level);
        check(kept > 0.85, "the pattern of the cabin's surfaces stays: share of the game's", kept, 0.85);
        check(level > 0.6 && level < 1.1, "the cabin doesn't sink into the dark: share of the game's brightness", level, 0.6);
        blur.release();
        g.cloth = false;
        n.release();
        g.still = false; g.cabin = false; g.sun = noon; g.open = {};
        g.day();
    }
    // --- 18. Driving behind a car, 0.35 m from frame to frame (100 km/h at 80 frames), past walls and a parked car: how grainy a single
    // frame is before Ray Reconstruction, and whether the shade under the car trails behind it on the road.
    if (part(18)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.sun = {0.3f, 0.25f, 0.92f};
        const Preset q = quality();
        const float pace = 0.35f;
        const auto place = [&](float at) {
            g.boxes = {{{0, at, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.4f, 0.05f, 0.04f, 1}, {0, pace, 0, 0}}, {{-3.2f, 24, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.4f, 0.4f, 0.42f, 0}, {}},
                       {{6, 16, 1.5f, 0}, {0.2f, 14, 1.5f, 0}, {0.6f, 0.55f, 0.5f, 0}, {}}, {{4.5f, 20, 2.8f, 0}, {1.4f, 12, 0.1f, 0}, {0.4f, 0.4f, 0.4f, 0}, {}}};
            g.look(0.06f, {-0.6f, at - 7.5f, 2.2f}, -0.16f);
        };
        double off = 0, all = 0, trail = 0, trail_worst = 0;
        int shots = 0;
        for (int k = 0; k < 56; ++k) {
            place(pace * float(k)); if (k == 0) g.prev = g.cam;
            g.draw();
            std::string e;
            if (!n.record(list, g.inputs(), q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); return 2; }
            if (k < 40 || k % 3) { submit(); g.next(); continue; }
            const Image x = read(n.texture(BRT_T_OUTPUT)), plain = read(g.colour);
            g.next();
            for (int v = 1; v + 1 < x.h; ++v) for (int u = 1; u + 1 < x.w; ++u) {
                const float c = plain.at(u, v)[1], l = plain.at(u - 1, v)[1], rt = plain.at(u + 1, v)[1], t = plain.at(u, v - 1)[1], o = plain.at(u, v + 1)[1];
                if (plain.at(u, v)[3] > 0.5f || std::max({std::fabs(l - c), std::fabs(rt - c), std::fabs(t - c), std::fabs(o - c)}) > 0.01f * c) continue;
                off += std::fabs(x.at(u, v)[1] - 0.25f * (x.at(u - 1, v)[1] + x.at(u + 1, v)[1] + x.at(u, v - 1)[1] + x.at(u, v + 1)[1])); all += x.at(u, v)[1];
            }
            // The road one to two metres behind the bumper, where the car was a moment ago, against the road beside it.
            const float at = pace * float(k) - 2.2f;
            const auto ratio = [&](float side, float y) { return near_point(x, g.cam, {side, y, 0}, 0.012f).y / near_point(plain, g.cam, {side, y, 0}, 0.012f).y; };
            double here = 0;
            for (const float back : {0.9f, 1.3f, 1.7f}) here += 1 - ratio(0, at - back) / ratio(-2.2f, at - back);
            trail += here / 3; trail_worst = std::max(trail_worst, here / 3); ++shots;
            if (k == 55 || k == 54) { save(x, out + "/O_drive_frame.bmp"); save(plain, out + "/O_drive_game.bmp"); }
        }
        std::printf("      while driving: grain %.4f of the brightness; road behind the car darker by %.3f\n", off / all, trail / shots);
        check(off / all < 0.03, "one frame is calm before Ray Reconstruction while driving: grain", off / all, 0.03);
        check(trail_worst < 0.12, "the shade under a car doesn't trail behind it: road behind the bumper darker by", trail_worst, 0.12);
        n.release();
        g.sun = noon; g.day();
    }
    // --- 19. A wood along the road and mountains behind it, leaves in the wind: how much noise ray tracing adds to a frame there, while
    // driving and standing still. Measured on our picture divided by the game's own, so the leaves themselves don't count as noise.
    if (part(19)) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.boxes = {{{7, 30, 2.5f, 0}, {2, 6, 2.5f, 0}, {0.55f, 0.5f, 0.45f, 0}, {}}, {{-2.5f, 60, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.4f, 0.05f, 0.04f, 1}, {}}};
        g.forest = true;
        g.sun = {0.5f, -0.45f, 0.74f};
        const Preset q = quality();
        UINT64 ticks = 0;
        queue->GetTimestampFrequency(&ticks);
        const char* kind[] = {"near ground", "leaves", "far away"};
        const auto kind_of = [](float w) { return w > 0.5f ? -1 : w > 0.15f ? 2 : w > 0.05f ? 1 : 0; };
        for (const bool drive : {true, false}) {
            double ms = 0, off[3] = {}, all[3] = {}, light[3] = {}; float at = drive ? -12.f : 0.f;
            for (int k = 0; k < 36; ++k) {
                g.look(0, {0, at, 1.7f}, 0.03f); if (k == 0) g.prev = g.cam;
                if (drive) at += 0.3f;
                g.draw();
                std::string e;
                if (!n.record(list, g.inputs(), q, 0, nullptr, true, e)) { std::printf("record: %s\n", e.c_str()); return 2; }
                if (k < 30) { submit(); g.next(); if (k >= 12) ms += n.times(ticks).rt / 18; continue; }
                const Image x = read(n.texture(BRT_T_OUTPUT)), plain = read(g.colour);
                g.next();
                const auto ratio = [&](int u, int v) { return double(x.at(u, v)[1]) / std::max(double(plain.at(u, v)[1]), 1e-4); };
                for (int v = 1; v + 1 < x.h; ++v) for (int u = 1; u + 1 < x.w; ++u) {
                    const int c = kind_of(plain.at(u, v)[3]);
                    if (c < 0) continue;
                    const double here = ratio(u, v);
                    double near_ = 0; int found = 0;
                    for (const auto& d : {std::pair{-1, 0}, {1, 0}, {0, -1}, {0, 1}}) if (kind_of(plain.at(u + d.first, v + d.second)[3]) == c) { near_ += ratio(u + d.first, v + d.second); ++found; }
                    if (found >= 2) { off[c] += std::fabs(here - near_ / found); all[c] += 1; light[c] += here; }
                }
                if (k == 35) {
                    const std::string name = out + (drive ? "/P_forest_drive_" : "/P_forest_still_");
                    save(x, name + "result.bmp"); save(plain, name + "game.bmp");
                    Image y = x;
                    for (int v = 0; v < x.h; ++v) for (int u = 0; u < x.w; ++u) for (int c = 0; c < 3; ++c) y.px[size_t((v * x.w + u) * 4 + c)] = kind_of(plain.at(u, v)[3]) < 0 ? 0.f : float(ratio(u, v)) * 0.5f;
                    save(y, name + "light.bmp");
                }
            }
            std::printf("      %s: rays and light %.1f ms in software\n", drive ? "driving" : "standing", ms);
            for (int c = 0; c < 3; ++c) {
                const std::string where = std::string(drive ? "driving, " : "standing, ") + kind[c];
                std::printf("      %s: noise %.4f, light %.3f of the game's\n", where.c_str(), off[c] / all[c], light[c] / all[c]);
                check(off[c] / all[c] < 0.012, ("no static before Ray Reconstruction, " + where).c_str(), off[c] / all[c], 0.012);   // 0.5.0: leaves 0.17, far away 0.04
                check(std::fabs(light[c] / all[c] - 1) < 0.05, ("and the light under an open sky is the game's, " + where).c_str(), light[c] / all[c], 1);
            }
        }
        n.release();
        g.forest = false; g.sun = noon; g.day();
    }
    // --- 20. A motorbike on a jungle road: broad leaves swaying on both sides, a roof of leaves above, and light only from a glaring hole ahead,
    // seen by the user as noise, smeared leaves and a wide dark strip under and behind the bike.
    for (const bool own : {false, true}) if (part(own ? 22 : 20)) {   // 22: with the built-in clean-up
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.jungle = true; g.sun = {0.05f, 0.94f, 0.34f};
        g.boxes = {{{0, 0.7f, 0.32f, 0}, {0.06f, 0.32f, 0.32f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}}, {{0, -0.7f, 0.32f, 0}, {0.09f, 0.32f, 0.32f, 0}, {0.03f, 0.03f, 0.03f, 0}, {}},
                   {{0, 0, 0.7f, 0}, {0.16f, 0.75f, 0.22f, 0}, {0.6f, 0.05f, 0.04f, 0}, {}}, {{0, -0.1f, 1.15f, 0}, {0.25f, 0.3f, 0.3f, 0}, {0.6f, 0.05f, 0.04f, 0}, {}}, {{0, 0.45f, 0.95f, 0}, {0.38f, 0.05f, 0.05f, 0}, {0.1f, 0.1f, 0.1f, 0}, {}}};
        g.open = {}; g.open.id = 40; g.open.centre = {0, 0, 0.72f}; g.open.half = {0.4f, 1.05f, 0.73f};
        g.look(0, {0, -4.6f, 2.1f}, -0.3f); g.prev = g.cam;
        const Preset q = quality();
        double off[2] = {}, all[2] = {}, change[2] = {}, both[2] = {}, past[2] = {}, many[2] = {}, bright[2] = {};
        Image before, before_kind, sum, shown;
        int shots = 0;
        for (int k = 0; k < 70; ++k) {
            g.draw();
            std::string e;
            FrameInputs in = g.inputs();
            in.own_clean = own;
            if (!n.record(list, in, q, 0, nullptr, !own, e)) { std::printf("record: %s\n", e.c_str()); return 2; }
            if (k < 58) { submit(); g.next(); continue; }
            const Image x = read(n.texture(BRT_T_OUTPUT)), plain = read(g.colour);
            g.next();
            const auto kind_of = [](const Image& i, int u, int v) { const float w = i.at(u, v)[3]; return w > 0.05f && w < 0.15f ? 1 : w < 0.05f && v > i.h / 2 ? 0 : -1; };
            const auto ratio = [](const Image& a, const Image& b, int u, int v) { return double(a.at(u, v)[1]) / std::max(double(b.at(u, v)[1]), 1e-4); };
            for (int v = 1; v + 1 < x.h; ++v) for (int u = 1; u + 1 < x.w; ++u) {
                const int c = kind_of(plain, u, v);
                if (c < 0 || (c == 0 && std::abs(u - x.w / 2) < x.w / 5)) continue;   // the bike and its surroundings are looked at below
                const double here = ratio(x, plain, u, v);
                double near_ = 0; int found = 0;
                for (const auto& d : {std::pair{-1, 0}, {1, 0}, {0, -1}, {0, 1}}) if (kind_of(plain, u + d.first, v + d.second) == c) { near_ += ratio(x, plain, u + d.first, v + d.second); ++found; }
                if (found >= 2) { off[c] += std::fabs(here - near_ / found); all[c] += 1; bright[c] += here; }
                if (shots && kind_of(before_kind, u, v) == c) { change[c] += std::fabs(here - ratio(before, before_kind, u, v)); both[c] += 1; }
            }
            before = x; before_kind = plain;
            if (!shots) { sum = x; shown = plain; } else for (size_t i = 0; i < sum.px.size(); ++i) sum.px[i] += x.px[i];
            ++shots;
        }
        for (float& v : sum.px) v /= float(shots);
        const Image share = average(g, n, q, BRT_T_OUTPUT, 1, 16), last = read(g.colour);
        for (int v = 0; v < share.h; ++v) for (int u = 0; u < share.w; ++u) { const float w = last.at(u, v)[3]; const int c = w > 0.05f && w < 0.15f ? 1 : w < 0.05f && v > share.h / 2 ? 0 : -1; if (c >= 0) { past[c] += share.at(u, v)[0]; many[c] += 1; } }
        save(share, out + "/Q_jungle_past.bmp"); save(before, out + "/Q_jungle_result.bmp", 4); save(before_kind, out + "/Q_jungle_game.bmp", 4);
        const char* kind[] = {"road", "leaves"};
        for (int c = 0; c < 2; ++c) std::printf("      %s: noise %.4f, change from frame to frame %.4f, light %.3f of the game's, share past Ray Reconstruction %.2f\n", kind[c], off[c] / all[c], change[c] / both[c], bright[c] / all[c], past[c] / many[c]);
        for (int c = 0; c < 2; ++c) {
            const std::string what = kind[c];
            check(off[c] / all[c] < 0.012, ("no static in the jungle: " + what).c_str(), off[c] / all[c], 0.012);
            check(change[c] / both[c] < 0.013, ("and no flicker: " + what).c_str(), change[c] / both[c], 0.013);
            check(std::fabs(bright[c] / all[c] - 1) < 0.08, ("as bright as the game's: " + what).c_str(), bright[c] / all[c], 1);
            if (!own) check(past[c] / many[c] > 0.8, ("sharp as the game drew them, not redrawn by Ray Reconstruction: " + what).c_str(), past[c] / many[c], 0.8);
        }
        const auto shade = [&](float px, float py) { const float3 a{px, py, 0}, b{px < 0 ? -2.2f : 2.2f, py, 0};
            return (near_point(sum, g.cam, a, 0.008f).y / near_point(shown, g.cam, a, 0.008f).y) / (near_point(sum, g.cam, b, 0.008f).y / near_point(shown, g.cam, b, 0.008f).y); };
        std::printf("      road against the road 2 m aside: beside the wheel %.2f %.2f, 0.7 m aside %.2f %.2f, behind the wheel at 0.3 m %.2f, 0.7 m %.2f, 1.1 m %.2f\n", shade(0.3f, -0.8f), shade(-0.3f, -0.8f), shade(0.7f, -0.8f), shade(-0.7f, -0.8f), shade(0, -1.4f), shade(0, -1.8f), shade(0, -2.2f));
        for (const float y : {-1.4f, -1.8f, -2.2f}) check(shade(0, y) > 0.9, "no second shadow behind a bike that stands in the shade: brightness", shade(0, y), 0.9);
        n.release();
        g.jungle = false; g.open = {}; g.sun = noon; g.day();
    }
    // --- 21. The built-in clean-up for cards on which Ray Reconstruction costs too much: as calm as it has to be, without changing how bright the
    // light is, without trails behind a moving car, and without touching what the game drew on the surfaces.
    if (part(21)) for (const char* kind : {"Quality", "Balanced"}) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        const float3 noon = g.sun;
        g.sun = {0.3f, 0.25f, 0.92f};
        Preset q = quality();
        if (*kind == 'B') { const std::ifstream file("presets/Balanced.json"); if (file) { std::stringstream t; t << file.rdbuf(); q.load(t.str()); } else q.reflection_scale = 2; }
        float pace = 0.35f;
        const auto place = [&](float at, float speed) {
            g.boxes = {{{0, at, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.4f, 0.05f, 0.04f, 1}, {0, speed, 0, 0}}, {{-3.2f, 24, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.4f, 0.4f, 0.42f, 0}, {}},
                       {{6, 16, 1.5f, 0}, {0.2f, 14, 1.5f, 0}, {0.6f, 0.55f, 0.5f, 0}, {}}, {{4.5f, 20, 2.8f, 0}, {1.4f, 12, 0.1f, 0}, {0.4f, 0.4f, 0.4f, 0}, {}}};
            g.look(0.06f, {-0.6f, at - 7.5f, 2.2f}, -0.16f);
        };
        const auto shot = [&](bool own, Image* plain) {
            g.draw();
            FrameInputs in = g.inputs();
            in.own_clean = own;
            std::string e;
            if (!n.record(list, in, q, 0, nullptr, !own, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
            if (!plain) { submit(); g.next(); return Image{}; }
            const Image x = read(n.texture(BRT_T_OUTPUT));
            *plain = read(g.colour);
            g.next();
            return x;
        };
        struct Grain { double off = 0, all = 0; double value() const { return off / std::max(all, 1e-9); } };
        // Against the four neighbours on plain surfaces; car: its paint, otherwise the ground and the walls.
        const auto grain = [&](const Image& x, const Image& plain, Grain* sums) {
            for (int v = 1; v + 1 < x.h; ++v) for (int u = 1; u + 1 < x.w; ++u) {
                const float c = plain.at(u, v)[1], l = plain.at(u - 1, v)[1], rt = plain.at(u + 1, v)[1], t = plain.at(u, v - 1)[1], o = plain.at(u, v + 1)[1];
                if (plain.at(u, v)[3] > 0.5f || std::max({std::fabs(l - c), std::fabs(rt - c), std::fabs(t - c), std::fabs(o - c)}) > 0.01f * c) continue;
                Grain& s = sums[plain.at(u, v)[0] > 3 * c ? 1 : 0];
                s.off += std::fabs(x.at(u, v)[1] - 0.25f * (x.at(u - 1, v)[1] + x.at(u + 1, v)[1] + x.at(u, v - 1)[1] + x.at(u, v + 1)[1])); s.all += x.at(u, v)[1];
            }
        };
        Image plain;
        Grain raw[2], drive[2], rest[2];
        float at = 0;
        for (int k = 0; k < 20; ++k, at += pace) { place(at, pace); if (k == 0) g.prev = g.cam; shot(false, nullptr); }
        for (int k = 0; k < 3; ++k, at += pace) { place(at, pace); const Image x = shot(false, &plain); grain(x, plain, raw); }
        double trail = 0;
        for (int k = 0; k < 24; ++k, at += pace) {
            place(at, pace);
            if (k < 20) { shot(true, nullptr); continue; }
            const Image x = shot(true, &plain);
            grain(x, plain, drive);
            const auto ratio = [&](float side, float y) { return near_point(x, g.cam, {side, y, 0}, 0.012f).y / near_point(plain, g.cam, {side, y, 0}, 0.012f).y; };
            for (const float back : {0.9f, 1.3f, 1.7f}) trail = std::max(trail, double(1 - ratio(0, at - 2.2f - back) / ratio(-2.2f, at - 2.2f - back)));
            if (k == 23) { save(x, out + "/R_" + kind + "_drive.bmp", 3); save(plain, out + "/R_game.bmp", 3); }
        }
        place(at, 0);
        for (int k = 0; k < 24; ++k) shot(true, nullptr);
        Image before, sum; double flicker = 0, bright = 0;
        for (int k = 0; k < 8; ++k) {
            const Image x = shot(true, &plain);
            grain(x, plain, rest);
            if (k) for (size_t i = 1; i < x.px.size(); i += 4) if (plain.px[i + 2] < 0.5f) { flicker += std::fabs(x.px[i] - before.px[i]); bright += x.px[i]; }
            if (!k) { sum = x; save(x, out + "/R_" + kind + "_stand.bmp", 3); } else for (size_t i = 0; i < x.px.size(); ++i) sum.px[i] += x.px[i];
            before = x;
        }
        for (float& v : sum.px) v /= 8;
        const Image truth = average(g, n, q, BRT_T_OUTPUT, 32);
        save(truth, out + "/R_" + kind + "_truth.bmp", 3);
        double wrong = 0, level = 0, ref = 0;
        for (size_t i = 1; i < truth.px.size(); i += 4) if (plain.px[i + 2] < 0.5f) { wrong += std::fabs(sum.px[i] - truth.px[i]); level += sum.px[i]; ref += truth.px[i]; }
        for (int c = 0; c < 2; ++c) std::printf("      %s, %s: grain %.4f without it, %.4f with it while driving, %.4f standing\n", kind, c ? "paint" : "road and walls", raw[c].value(), drive[c].value(), rest[c].value());
        std::printf("      %s: %.4f off a long average, brightness %.3f of it, %.4f from frame to frame, road behind the car darker by %.3f\n", kind, wrong / ref, level / ref, flicker / bright, trail);
        check(drive[0].value() < 0.012 && drive[1].value() < 0.02, "the built-in clean-up is calm while driving: grain on paint", drive[1].value(), 0.02);
        check(rest[1].value() < 0.02, "and standing: grain on paint", rest[1].value(), 0.02);
        check(std::fabs(level / ref - 1) < 0.02, "it doesn't change the brightness", level / ref, 1);
        check(wrong / ref < 0.03, "and ends where a long average does: off by", wrong / ref, 0.03);
        check(trail < 0.12, "no trail behind a moving car: road darker by", trail, 0.12);
        n.release();
        g.sun = noon; g.day();
    }
    // --- 23. A road tunnel. Its lamps are small and glaring: one ray in hundreds finds one, and what it brought lay as bright blotches on road and walls.
    if (part(23)) for (const bool sky_first : {false, true}) {
        Renderer n;
        if (!n.init(dev, error)) return 2;
        Preset q = quality();
        if (const std::ifstream file("presets/Balanced.json"); file) { std::stringstream t; t << file.rdbuf(); q.load(t.str()); }
        const char* kind = sky_first ? "came in from outside" : "started inside";
        const auto shot = [&](Image* plain) {
            g.draw();
            FrameInputs in = g.inputs();
            in.own_clean = true; in.sun_ok = sky_first; in.roofed = sky_first ? 0.f : 1.f;   // the game script says when there is a roof; without its word the picture has to do
            std::string e;
            if (!n.record(list, in, q, 0, nullptr, false, e)) { std::printf("record: %s\n", e.c_str()); std::exit(2); }
            if (!plain) { submit(); g.next(); return Image{}; }
            const Image x = read(n.texture(BRT_T_OUTPUT));
            *plain = read(g.colour);
            g.next();
            return x;
        };
        float at = 0;
        const auto place = [&](float speed) {
            at += speed;
            g.boxes = {{{1.6f, at, 0.8f, 0.3f}, {0.95f, 2.2f, 0.5f, 1}, {0.05f, 0.1f, 0.4f, 1}, {0, speed, 0, 0}}};
            g.look(0, {1.4f, at - 6.5f, 2.2f}, -0.12f);
        };
        if (sky_first) { place(0); g.prev = g.cam; for (int k = 0; k < 12; ++k) shot(nullptr); }
        g.tunnel = true;
        place(0); if (!sky_first) g.prev = g.cam;
        // How far the factor on the game's light strays from its surroundings, over blotches from 3 to some 20 pixels.
        struct Calm { double off = 0, all = 0, level = 0, worst = 0, jump = 0; };
        const auto look = [&](const Image& x, const Image& game_, const std::vector<double>& before, Calm& c) {
            std::vector<double> f(size_t(x.w) * x.h);
            const auto k_of = [&](int u, int v) { return int(std::lround(game_.at(u, v)[3] * 10)); };
            const auto mean = [&](int u, int v, int size) { double s = 0, m = 0; for (int b = std::max(v - size, 0); b <= std::min(v + size, x.h - 1); ++b) for (int a = std::max(u - size, 0); a <= std::min(u + size, x.w - 1); ++a) if (k_of(a, b) == k_of(u, v)) { s += f[size_t(b) * x.w + a]; m += 1; } return s / m; };
            for (int v = 0; v < x.h; ++v) for (int u = 0; u < x.w; ++u) f[size_t(v) * x.w + u] = double(x.at(u, v)[1]) / std::max(double(game_.at(u, v)[1]), 1e-4);
            for (int v = 0; v < x.h; v += 2) for (int u = 0; u < x.w; u += 2) if (k_of(u, v) && k_of(u, v) != 3) {   // the ceiling has the lamps' own pools of light
                const double small = mean(u, v, 1), d = std::fabs(small - mean(u, v, 10));
                c.off += d; c.all += 1; c.level += small; c.worst += d > 0.1 * small ? 1 : 0;
                if (!before.empty()) c.jump += std::fabs(f[size_t(v) * x.w + u] - before[size_t(v) * x.w + u]);
            }
            return f;
        };
        Calm drive, stand; Image plain; std::vector<double> none;
        // The road beside and behind a car at 60 km/h, whose shade goes along with it: this was hardly more than one frame's rays.
        double rough = 0, all = 0, change = 0, pairs = 0; Image was, was_plain;
        for (int k = 0; k < 44; ++k) {
            place(0.55f);
            if (k < 38) { shot(nullptr); continue; }
            const Image x = shot(&plain);
            const auto f = [](const Image& i, const Image& game_, int u, int v) { return double(i.at(u, v)[1]) / std::max(double(game_.at(u, v)[1]), 1e-4); };
            const auto road = [](const Image& game_, int u, int v) { return std::lround(game_.at(u, v)[3] * 10) == 4; };
            for (int v = x.h / 2; v + 3 < x.h; ++v) for (int u = x.w / 4; u < x.w - 3; ++u) {
                if (!road(plain, u, v)) continue;
                double s = 0; int n_ = 0;
                for (int d = -3; d <= 3; d += 2) for (int e = -3; e <= 3; e += 2) if (road(plain, u + d, v + e)) { s += f(x, plain, u + d, v + e); ++n_; }
                if (n_ > 12) { rough += std::fabs(f(x, plain, u, v) - s / n_); all += f(x, plain, u, v); }
                if (k > 38 && road(was_plain, u, v)) { change += std::fabs(f(x, plain, u, v) - f(was, was_plain, u, v)); pairs += f(x, plain, u, v); }
            }
            was = x; was_plain = plain;
            if (k == 43) { save(x, out + "/S_tunnel_fast.bmp", 0.6f); save(plain, out + "/S_tunnel_game.bmp", 0.6f); }
        }
        std::printf("      tunnel, %s, at speed: road by the car rough by %.4f, changes by %.4f a frame\n", kind, rough / all, change / pairs);
        check(rough / all < 0.013 && change / pairs < 0.018, "the road beside a fast car has no grain", rough / all, 0.013);
        for (int k = 0; k < 40; ++k) { place(0.12f); if (k < 34) shot(nullptr); else { const Image x = shot(&plain); look(x, plain, none, drive); if (k == 39) { save(x, out + "/S_tunnel_drive.bmp", 0.6f); } } }
        for (int k = 0; k < 30; ++k) { place(0); shot(nullptr); }
        std::vector<double> before;
        for (int k = 0; k < 6; ++k) { place(0); const Image x = shot(&plain); before = look(x, plain, before, stand); if (k == 5) save(x, out + "/S_tunnel_stand.bmp", 0.6f); }
        std::printf("      tunnel, %s: blotches %.4f driving, %.4f standing; share of bad places %.3f, %.3f; light %.3f, %.3f of the game's; from frame to frame %.4f\n", kind, drive.off / drive.level, stand.off / stand.level,
            drive.worst / drive.all, stand.worst / stand.all, drive.level / drive.all, stand.level / stand.all, stand.jump / stand.level * 6 / 5);
        check(drive.off / drive.level < 0.02 && drive.worst / drive.all < 0.05, "no blotches in a tunnel while driving", drive.off / drive.level, 0.02);
        check(stand.off / stand.level < 0.02 && stand.worst / stand.all < 0.05, "nor standing", stand.off / stand.level, 0.02);
        check(stand.jump / stand.level < 0.015, "and no flicker", stand.jump / stand.level, 0.015);
        if (!sky_first) check(stand.level / stand.all > 0.7 && stand.level / stand.all < 1.35, "about as bright as the game lights it", stand.level / stand.all, 1);
        n.release();
        g.tunnel = false; g.day();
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
