// Unit tests for the platform-independent parts. Synthetic frames with a known answer; run anywhere.
#include "../src/core/packet_clock.hpp"
#include "../src/core/budget.hpp"
#include "../src/core/conventions.hpp"
#include "../src/core/gpu.hpp"
#include "../src/core/preset.hpp"
#include "../src/core/scene_packet.hpp"
#include <cstdio>
#include <fstream>
#include <random>
#include <sstream>

using namespace brt;
static int failed = 0, passed = 0;
#define CHECK(x) do { if (x) ++passed; else { ++failed; std::printf("FAIL %s:%d %s\n", __FILE__, __LINE__, #x); } } while (0)

static Camera look(float yaw, float3 pos) {
    Camera c;
    c.pos = pos;
    c.fwd = {std::sin(yaw), std::cos(yaw), 0};
    c.right = {std::cos(yaw), -std::sin(yaw), 0};
    c.up = {0, 0, 1};
    return c;
}

// A ground plane, a wall and some moving cars, written in the given convention.
static std::vector<Sample> frame(const Camera& cur, const Camera& prev, DepthMap map, MotionConvention m, float noise, unsigned seed) {
    std::mt19937 rng(seed);
    std::normal_distribution<float> g(0, noise);
    std::vector<Sample> out;
    for (int y = 0; y < 9; ++y) for (int x = 0; x < 16; ++x) {
        const float u = (x + 0.5f) / 16, v = (y + 0.5f) / 9;
        const float3 d = unproject(cur, u, v, 1) - cur.pos;
        float w = 60;
        float3 n{0, -1, 0};
        if (d.z < -0.01f && -cur.pos.z / d.z < 60) { w = -cur.pos.z / d.z; n = {0, 0, 1}; }
        float pu, pv, pw;
        if (!project(prev, unproject(cur, u, v, w), pu, pv, pw)) continue;
        float mx = (pu - u) * 1920, my = (pv - v) * 1080;
        if ((x + y) % 7 == 0) mx += 25;  // a car
        out.push_back({u, v, (1 / w - map.b) / map.a, mx * m.sx + g(rng), my * m.sy + g(rng), n, 1});
    }
    return out;
}

int main(int argc, char** argv) {
    // Every combination of motion sign, depth direction and camera delay has to be recovered.
    for (int c = 0; c < 4; ++c) for (int inv = 0; inv < 2; ++inv) for (int lag = 0; lag < 3; ++lag) {
        const MotionConvention truth{c & 1 ? -1.f : 1.f, c & 2 ? -1.f : 1.f, lag};
        const DepthMap map = DepthMap::from(0.1f, 5000, inv != 0);
        CHECK(map.inverted() == (inv != 0));
        std::array<Camera, 8> cams;
        for (int i = 0; i < 8; ++i) cams[size_t(i)] = look(0.02f * float(i * i % 11) , {0.4f * float(i), -0.3f * float(i), 1.6f + 0.05f * float(i % 3)});
        const auto s = frame(cams[size_t(lag)], cams[size_t(lag) + 1], map, truth, 0.05f, 7);
        const auto r = solve_motion(s, cams, 8, map, 1920, 1080);
        CHECK(r.ok);
        CHECK(r.convention.sx == truth.sx && r.convention.sy == truth.sy && r.convention.camera_lag == lag);
        DepthMap got;
        CHECK(fit_depth(s, cams[size_t(lag)], cams[size_t(lag) + 1], truth, 1920, 1080, got));
        CHECK(got.inverted() == map.inverted());
        CHECK(std::fabs(got.a / map.a - 1) < 0.05f);
    }
    {   // Nothing may be concluded from a camera that stands still, or from noise.
        std::array<Camera, 8> cams;
        cams.fill(look(0.3f, {0, 0, 1.6f}));
        const DepthMap map = DepthMap::from(0.1f, 5000, true);
        CHECK(!solve_motion(frame(cams[0], cams[1], map, {}, 0.05f, 1), cams, 8, map, 1920, 1080).ok);
        for (int i = 0; i < 8; ++i) cams[size_t(i)] = look(0.02f * float(i), {0.4f * float(i), 0, 1.6f});
        CHECK(!solve_motion(frame(cams[0], cams[1], map, {}, 40, 2), cams, 8, map, 1920, 1080).ok);
        DepthMap d;
        cams.fill(cams[0]);
        CHECK(!fit_depth(frame(cams[0], cams[1], map, {}, 0.05f, 1), cams[0], cams[1], {}, 1920, 1080, d));
    }
    {   // The sun: every convention is found again, and flat ground alone decides nothing.
        std::mt19937 rng(3);
        std::uniform_real_distribution<float> f(-1, 1);
        for (int k = 0; k < SunSolver::kCandidates; ++k) {
            SunSolver s, flat, close;
            const float az = 0.3f, el = 0.6f;
            for (int i = 0; i < 80; ++i) {
                std::vector<Sample> v, g, m;
                for (int j = 0; j < 144; ++j) {
                    const float3 n = normalize({f(rng), f(rng), std::fabs(f(rng))});
                    const float light = 0.2f + std::max(0.f, dot(n, SunSolver::direction(az, el, k)));
                    v.push_back({0, 0, 0, 0, 0, n, light * (0.3f + 0.35f * (f(rng) + 1))});
                    // At 0.77 rad two conventions are 2 degrees apart: either will do.
                    const float same = 0.2f + std::max(0.f, dot(n, SunSolver::direction(0.77f, el, k)));
                    m.push_back({0, 0, 0, 0, 0, n, same * (0.3f + 0.35f * (f(rng) + 1))});
                    g.push_back({0, 0, 0, 0, 0, {0, 0, 1}, 0.5f + 0.4f * f(rng)});
                }
                s.add(v, az, el);
                flat.add(g, az, el);
                close.add(m, 0.77f, el);
            }
            const int c = close.best(0.77f, el);
            CHECK(c >= 0 && dot(SunSolver::direction(0.77f, el, c), SunSolver::direction(0.77f, el, k)) > 0.997f);
            CHECK(close.best(0.6f, el) == -1);
            CHECK(s.best(az, el) == k);
            CHECK(flat.best(az, el) == -1);
        }
    }
    {   // Normals need clear agreement.
        NormalScore n;
        n.n = 5000;
        n.sum[size_t(NormalCode::view_unorm)] = 4800;
        n.sum[size_t(NormalCode::world_unorm)] = 2000;
        CHECK(n.best() == NormalCode::view_unorm);
        n.sum[size_t(NormalCode::view_unorm)] = 4000;
        CHECK(n.best() == NormalCode::none);
        n.sum[size_t(NormalCode::view_unorm)] = 4800; n.sum[size_t(NormalCode::view_snorm)] = 4750;
        CHECK(n.best() == NormalCode::none);
    }
    {   // Presets: round trip, limits, nonsense.
        Preset p, q;
        p.gi_scale = 4; p.wetness = 0.25f; p.denoiser = 2; p.name = "Mine";
        CHECK(q.load(p.json()));
        CHECK(q.gi_scale == 4 && q.wetness == 0.25f && q.denoiser == 2 && q.name == "Mine");
        CHECK(q.load("{\"giScale\": 99, \"giRange\": -5, \"reflections\": 3}") && q.gi_scale == 8 && q.gi_range == 5 && q.reflections);
        CHECK(!q.load("not json") && !q.load("[1]"));
        const std::string dir = argc > 1 ? argv[1] : "presets";
        Preset got[4];
        const char* names[] = {"Cinematic", "Quality", "Balanced", "Performance"};
        for (int i = 0; i < 4; ++i) {
            std::ifstream in(dir + "/" + names[i] + ".json");
            std::stringstream t;
            t << in.rdbuf();
            got[i].max_roughness = -1;
            CHECK(got[i].load(t.str()) && got[i].name == names[i] && got[i].max_roughness > 0);
            CHECK(got[i].reflections && got[i].gi && got[i].sun_shadows && got[i].denoiser == 0);  // no preset hides an off switch
        }
        CHECK(got[0].gi_dark_rays > got[1].gi_dark_rays && got[3].gi_bounces == 2 && got[0].gi_bounces == 3 && got[1].reflection_scale == 1 && got[1].gi_scale == 2 && got[1].gi_dark_rays == 2 && got[1].gi_bounces == 2);
    }
    {   // VRAM: GI gives way after three seconds over budget, and comes back slowly.
        Governor g;
        CHECK(!g.tick(11000, 2));
        CHECK(g.tick(11000, 2) && g.step == 1);
        CHECK(!g.tick(9900, 100) && g.step == 1);
        CHECK(!g.tick(5000, 30) && g.tick(5000, 31) && g.step == 0);
    }
    {   // The Lua packet.
        const char* good = "BRT1 7 1 2 3 1 0 0 0 0 1 0 1 0 1.1 0.1 4000 0.5 0.6 1 0 1 42 0 5 0.7 1 0 0 0 1 0 0.9 2.2 0.7 1 1 1 5 0 0 -1 0.7 20 1 0.9 0.8 0";
        ScenePacket s;
        CHECK(parse_scene(good, s) && s.n == 7 && s.vehicles == 1 && s.vehicle[0].id == 42 && s.vehicle[0].half.y == 2.2f && s.lights == 1 && s.light[0].range == 20);
        const std::string text = good;
        for (size_t i = 0; i + 1 < text.size(); i += 3) {
            ScenePacket t;
            const std::string cut = text.substr(0, i);
            const bool r = parse_scene(cut.c_str(), t);
            CHECK(!r || t.lights == 1);  // cutting digits off the very last number is the only cut that still parses
        }
        const std::string w = std::string(good) + " 1 0 0.8 -1.4 -0.3 1 0 0 0.33 0.12";
        CHECK(parse_scene(w.c_str(), s) && s.wheels == 1 && s.wheel[0].pos.y == -1.4f && s.wheel[0].half_width == 0.12f);
        CHECK(!parse_scene((std::string(good) + " 1 1 0.8 -1.4 -0.3 1 0 0 0.33 0.12").c_str(), s));   // a car that isn't there
        CHECK(!parse_scene((std::string(good) + " 1 0 0.8 -1.4").c_str(), s) && !parse_scene((std::string(good) + " 99").c_str(), s));
        CHECK(!parse_scene("PFS1 1 2 3", s));
        std::string many = text;
        many.replace(many.find(" 1 42 "), 6, " 9 42 ");
        CHECK(!parse_scene(many.c_str(), s));
        if (argc > 2) {   // what mod_tests.lua really sent: day, night, multiplayer, the largest, one without cars
            std::ifstream f(argv[2]);
            std::vector<ScenePacket> got;
            for (std::string line; std::getline(f, line);) { ScenePacket t; const bool r = parse_scene(line.c_str(), t); CHECK(r); got.push_back(t); }
            CHECK(got.size() == 5);
            if (got.size() == 5) {
                CHECK(got[0].vehicles == 2 && got[0].sun_known && got[0].lights == 1 && got[0].light[0].range == 12);
                CHECK(got[1].lights == 5 && got[1].light[0].kind == 1 && got[1].light[1].kind == 2);
                CHECK(got[2].multiplayer() && !got[0].multiplayer());
                CHECK(got[3].vehicles == ScenePacket::kVehicles && got[3].lights == ScenePacket::kLights);
                CHECK(got[4].vehicles == 0);
            }
        }
    }
    {   // which camera packet a picture belongs to, while packets come late, early or not at all
        PacketClock c;
        c.next(100, 1, true);
        CHECK(c.used == 99);
        CHECK(c.next(101, 1, false) == 100 && c.next(101, 1, false) == 101 && c.next(101, 1, false) == 102);   // two late ones: the count goes on
        CHECK(c.next(104, 1, false) == 103 && c.next(107, 1, false) == 104);
        for (unsigned i = 0; i < 40; ++i) c.next(108 + i, 1, false);
        CHECK(c.used == 146);                             // a lasting difference is taken up
        CHECK(c.next(300, 1, false) == 299);              // and a big one at once
        ScenePacket a, b;
        a.cam.pos = {0, 0, 1}; b.cam.pos = {0, 0.5f, 1};
        for (Camera* k : {&a.cam, &b.cam}) { k->right = {1, 0, 0}; k->up = {0, 0, 1}; k->fwd = {0, 1, 0}; }
        a.vehicles = b.vehicles = 1; a.vehicle[0].id = b.vehicle[0].id = 7; a.vehicle[0].centre = {0, 4, 0}; b.vehicle[0].centre = {0, 4.5f, 0};
        const ScenePacket p = carry_on(a, b, 2);
        CHECK(std::fabs(p.cam.pos.y - 1.5f) < 1e-5f && std::fabs(p.cam.right.x - 1) < 1e-5f && std::fabs(p.cam.up.z - 1) < 1e-5f && std::fabs(p.vehicle[0].centre.y - 5.5f) < 1e-5f);
    }
    {   // Time for the rays: down within seconds, up slowly, and ever more slowly when it doesn't last.
        SpeedGovernor g;
        for (int i = 0; i < 60; ++i) g.tick(6, 8, 0.016);
        CHECK(g.step == 0);
        for (int i = 0; i < 140; ++i) g.tick(10, 8, 0.016);
        CHECK(g.step == 1);
        for (int i = 0; i < 1000; ++i) g.tick(7, 8, 0.016);
        CHECK(g.step == 1);
        for (int i = 0; i < 1000; ++i) g.tick(3, 8, 0.016);
        CHECK(g.step == 1);
        for (int i = 0; i < 400; ++i) g.tick(3, 8, 0.016);
        CHECK(g.step == 0);
        for (int i = 0; i < 180; ++i) g.tick(10, 8, 0.016);
        CHECK(g.step == 1 && g.wait == 40);
        Preset p;
        g.step = 3; g.ease(p);
        CHECK(p.gi_dark_rays == 1 && p.gi_scale == 4 && p.reflections && p.reflection_scale == 1);
        CHECK(g.tick(14, 0, 0.016) && g.step == 0);
    }
    {   // Far over the limit it goes down at once, and under 60 pictures a second the limit is lower.
        SpeedGovernor g;
        for (int i = 0; i < 400; ++i) g.tick(20, 7, 0.016, 12);
        CHECK(g.step == SpeedGovernor::kSteps);
        SpeedGovernor fast, slow;
        for (int i = 0; i < 300; ++i) { fast.tick(6, 7, 0.016, 12); slow.tick(6, 7, 0.022, 22); }
        CHECK(fast.step == 0 && slow.step > 0);
        SpeedGovernor none;
        for (int i = 0; i < 300; ++i) none.tick(20, 0, 0.022, 40);
        CHECK(none.step == 0);
    }
    {
        SpeedGovernor g;
        Preset p;
        g.step = 4; g.ease(p);
        CHECK(p.reflections && p.reflection_scale == 2 && p.mesh_step == 3);
        g.step = 5; g.ease(p);
        CHECK(p.mesh_step == 5 && p.cache_refresh == 6);
        g.step = 6; g.ease(p);
        CHECK(p.reflections && p.reflection_scale == 2 && p.mesh_step == 6 && p.gi_scale == 8 && p.cache_refresh == 8);
        CHECK(slow_reconstruction("NVIDIA GeForce RTX 2080 Ti") && slow_reconstruction("NVIDIA GeForce RTX 3060") && slow_reconstruction("NVIDIA TITAN RTX"));
        CHECK(!slow_reconstruction("NVIDIA GeForce RTX 4060") && !slow_reconstruction("NVIDIA GeForce RTX 5070") && !slow_reconstruction("NVIDIA RTX 6000 Ada Generation"));
        CHECK(preset_tier("Quality") > card_tier("NVIDIA GeForce RTX 2080 Ti", 11264) && preset_tier("Cinematic") > preset_tier("Quality"));
        Preset off, on;   // Ray Reconstruction used to be a switch
        CHECK(off.load("{\"version\":7,\"rayReconstruction\":false}") && off.denoiser == 2 && on.load("{\"version\":7,\"rayReconstruction\":true}") && on.denoiser == 0);
        const auto first = [](const char* n, double mb) { return std::string(first_preset(n, mb)); };
        CHECK(first("NVIDIA GeForce RTX 5070", 12227) == "Quality" && first("NVIDIA GeForce RTX 4090", 24564) == "Quality" && first("NVIDIA GeForce RTX 3080", 10240) == "Quality");
        CHECK(first("NVIDIA GeForce RTX 5060 Ti", 16384) == "Balanced" && first("NVIDIA GeForce RTX 3060 Ti", 8192) == "Balanced" && first("NVIDIA GeForce RTX 2080 Ti", 11264) == "Balanced");
        CHECK(first("NVIDIA GeForce RTX 3060", 12288) == "Performance" && first("NVIDIA GeForce RTX 2060", 6144) == "Performance" && first("NVIDIA GeForce RTX 3050 Laptop GPU", 4096) == "Performance");
        CHECK(first("NVIDIA GeForce RTX 4070 Laptop GPU", 8188) == "Balanced" && first("NVIDIA GeForce RTX 5070 Ti Laptop GPU", 12227) == "Balanced");
        CHECK(first("NVIDIA RTX 6000 Ada Generation", 49140) == "Balanced" && first("NVIDIA TITAN RTX", 24576) == "Balanced");
        CHECK(vram_limit(10240, 12227) == 10240 && vram_limit(10240, 24000) == 20400 && vram_limit(6000, 24000) == 6000);
    }
    {   // Settings saved by 0.1.0 have no version: the user's own values stay, the sampling is brought up to date.
        Preset old, fresh;
        CHECK(old.load("{\"name\":\"Quality\",\"giScale\":2,\"meshStep\":4,\"giStrength\":1.3,\"wetness\":0.4}") && old.version == 1);
        fresh.gi_dark_rays = 6;
        old.update_from(fresh);
        CHECK(old.gi_scale == 2 && old.gi_dark_rays == 6 && old.mesh_step == 3 && old.gi_strength == 1.3f && old.wetness == 0.4f);
        Preset now;
        CHECK(now.load(old.json()) && now.version == Preset::kVersion);
        now.gi_scale = 4;
        now.update_from(fresh);
        CHECK(now.gi_scale == 4);
        Preset four;
        CHECK(four.load("{\"version\":4,\"name\":\"Quality\",\"giRange\":200,\"sunShadowRange\":120,\"cacheRange\":400,\"giBounces\":1,\"rayBudgetMs\":0}"));
        four.update_from(Preset{});
        CHECK(four.gi_range == 300 && four.cache_range == 600 && four.sun_shadow_range == 120 && four.gi_bounces == 1 && four.ray_budget_ms == 0);   // 120, 1 and 0 were the user's own
        Preset five;
        CHECK(five.load("{\"version\":5,\"name\":\"Quality\",\"cacheRefresh\":2,\"rayBudgetMs\":10,\"giDarkRays\":6}"));
        five.update_from(Preset{});
        CHECK(five.cache_refresh == 3 && five.ray_budget_ms == 5 && five.gi_dark_rays == 2);
        CHECK(five.load("{\"version\":5,\"name\":\"Quality\",\"cacheRefresh\":1,\"rayBudgetMs\":8}"));
        five.update_from(Preset{});
        CHECK(five.cache_refresh == 1 && five.ray_budget_ms == 8);
        Preset six;   // the published Quality as people have it, with a strength of their own
        CHECK(six.load("{\"version\":6,\"name\":\"Quality\",\"giScale\":1,\"giRays\":1,\"giDarkRays\":4,\"maxRoughness\":0.6,\"rayBudgetMs\":7,\"giStrength\":1.2}"));
        six.update_from(Preset{});
        CHECK(six.gi_scale == 2 && six.gi_dark_rays == 2 && six.gi_history == 16 && six.max_roughness == 0.4f && six.ray_budget_ms == 5 && six.gi_strength == 1.2f);
    }
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
