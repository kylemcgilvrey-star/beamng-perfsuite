// Tests for the parts shared by both add-ons. Builds anywhere: no Windows headers.
#include <cstdio>
#include "../common/camera_packet.hpp"
#include "../common/split_view.hpp"
#include "../common/json_lite.hpp"
#include "../common/warp_limits.hpp"
#include "../common/window_choice.hpp"

static int failed = 0, passed = 0;
#define CHECK(x) do { if (x) ++passed; else { ++failed; std::printf("FAIL line %d: %s\n", __LINE__, #x); } } while (0)

int main() {
    using namespace pfs;
    CameraPacket p;
    CHECK(parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1 2 6.5 0", p));
    CHECK(p.n == 7 && p.pos[1] == -2 && p.fwd[1] == 1 && p.up[2] == 1 && p.fov > 1.13f && p.near_plane == 0.1f);
    CHECK(!parse_camera("PFS2 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1", p));       // another version
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1", p));           // cut off
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 2 0 0 0 0 1 0 1 0 1.1344 0.1 2 6.5 0", p));       // not a unit vector
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 0 1 0 0 0 1 0 1 0 1.1344 0.1 2 6.5 0", p));       // right along forward
    CHECK(!parse_camera("PFS1 7 nan -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1 2 6.5 0", p));
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 4 0.1 2 6.5 0", p));            // impossible field of view
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1 3 0 0", p));    // unknown kind of camera
    CHECK(!parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1 2 0 0", p));    // turns around nothing
    CHECK(parse_camera("PFS1 7 1.5 -2 3 1 0 0 0 0 1 0 1 0 1.1344 0.1 0 0 0", p) && p.kind == 0);

    CHECK(generated_edge(0) < generated_edge(0.5f) && generated_edge(0.5f) < generated_edge(1));
    CHECK(generated_edge(5) == generated_edge(1));
    CHECK(aim_at(1000, 2000, 0) == 1000 && aim_at(1000, 2000, 1) == 2000 && aim_at(1000, 2000, 0.5f) == 1500);
    CHECK(aim_at(3000, 2000, 1) == 3000);  // never back in time
    // Evenly spaced pictures stay evenly spaced, whatever the setting.
    long long last = 0, step = 0;
    for (int i = 0; i < 6; ++i) {
        const long long at = aim_at(1000 + i * 600, 9000 + i * 600, 0.3f);
        if (i == 1) step = at - last;
        if (i > 1) CHECK(at - last - step <= 1 && step - (at - last) <= 1);
        last = at;
    }
    CHECK(kept_share(0.1f, 0, 0.05f, 0) == 0.5f && kept_share(0, 0, 0, 0) == 1 && kept_share(0.1f, 0, 0.2f, 0) == 1);
    CHECK(uncovered(0, 1) == 0 && std::fabs(uncovered(-0.02f, 1) - 0.02f) < 1e-6f);

    CHECK(takes_over(false, 0, 100) && takes_over(true, 100, 200));     // the first window, or a larger one
    CHECK(!takes_over(true, 3686400, 136528) && !takes_over(true, 100, 100));  // a tool window

    json_lite::Value v;
    CHECK(json_lite::parse("{\"a\":true,\"b\":0.5,\"c\":\"x\\\"y\",\"d\":{\"e\":[1,2]}}", v));
    CHECK(v["a"].as_bool(false) && v["b"].as_number(0) == 0.5 && v["c"].as_string("") == "x\"y" && v["missing"].as_number(3) == 3);
    CHECK(!json_lite::parse("{\"a\":", v));
    CHECK(json_lite::quote("a\"b\\c\n") == "\"a\\\"b\\\\c\\u000a\"");

    // Split screen.
    SplitPacket sp;
    const char* two = "PFV1 9 1 3 0 2560 1440 0.1 2 0 0 1280 1440 10 20 3 1 0 0 0 0 1 0 1 0 1.1 1280 0 1280 1440 -5 0 1 0 1 0 0 0 1 -1 0 0 0.9";
    CHECK(parse_split(two, sp) && sp.n == 9 && sp.on == 1 && sp.pictures == 3 && sp.width == 2560 && sp.count == 2 && sp.view[1].x == 1280 && sp.view[1].fwd[0] == -1 && sp.view[1].fov == 0.9f);
    CHECK(!parse_split("PFV1 9 1 3 0 2560 1440 0.1 2 0 0 1280 1440 10 20 3 1 0 0 0 0 1 0 1 0 1.1", sp));   // cut off
    CHECK(!parse_split("PFV1 9 1 3 0 2560 1440 0.1 9 0 0", sp) && !parse_split("PFV1 9 1 3 0 2560 1440 0 0", sp));
    CHECK(!parse_split("PFV1 9 1 3 0 2560 1440 0.1 1 0 0 1280 1440 10 20 3 1 0 0 0 0 2 0 1 0 1.1", sp));   // not a unit vector
    CHECK(parse_split("PFV1 9 0 0 0 2560 1440 0.1 0", sp) && !sp.on);
    parse_split(two, sp);
    for (const bool inverted : {true, false}) {
        SplitView from = sp.view[0], to = from;
        from.pos[0] = 4000; from.pos[1] = 3000;                      // far out on a map, to see that precision holds
        to.pos[0] = 4000.5f; to.pos[1] = 2998.8f; to.pos[2] = 3.1f;
        const float a = 0.03f;                                        // turned a little to the right
        to.right[0] = std::cos(a); to.right[1] = -std::sin(a); to.fwd[0] = std::sin(a); to.fwd[1] = std::cos(a);
        const Lens l = lens_of(from, 0.1f, inverted);
        const double point[3] = {4003, 3025, 5};
        const auto project = [&](const SplitView& v, double* o) {     // to normalised device coordinates, by hand
            double e[3] = {};
            for (int k = 0; k < 3; ++k) { const double d = point[k] - v.pos[k]; e[0] += d * v.right[k]; e[1] += d * v.up[k]; e[2] += d * v.fwd[k]; }
            const double t = std::tan(double(v.fov) / 2);
            o[0] = e[0] / (e[2] * t * 1280 / 1440); o[1] = e[1] / (e[2] * t);
            o[2] = inverted ? 0.1 / e[2] : 20000.0 / (20000.0 - 0.1) * (1 - 0.1 / e[2]);
        };
        double now[3], was[3];
        project(from, now); project(to, was);
        const Mat m = clip_to_clip(from, l, to, l);
        double r[4] = {};
        for (int j = 0; j < 4; ++j) r[j] = now[0] * m.m[0][j] + now[1] * m.m[1][j] + now[2] * m.m[2][j] + m.m[3][j];
        for (int j = 0; j < 3; ++j) CHECK(std::fabs(r[j] / r[3] - was[j]) < 1e-4);
        const Mat one = mul(view_to_clip(l), clip_to_view(l));
        for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) CHECK(std::fabs(one.m[i][j] - (i == j)) < 1e-9);
    }
    {
        float x[4] = {1, 2, 3, 9}, y[4] = {10, 20, 30, 90}, z[4] = {5, 5, 5, 5};
        CHECK(std::fabs(likeness(x, y, 4) - 1) < 1e-5f && likeness(x, z, 4) == 0);
        bool fits[8][8] = {}; float score[8][8] = {}; int out[8] = {}; float margin = 0;
        for (int i = 0; i < 2; ++i) for (int j = 0; j < 2; ++j) fits[i][j] = true;
        CHECK(assign_views(2, 2, fits, score, out, margin) == 2 && out[0] == 0 && out[1] == 1 && margin == 0);   // no evidence: the order of the calls
        score[0][1] = score[1][0] = 0.9f; score[0][0] = score[1][1] = 0.2f;
        CHECK(assign_views(2, 2, fits, score, out, margin) == 2 && out[0] == 1 && out[1] == 0 && margin > 1.3f);
        fits[0][1] = false;                                           // the sizes leave one way
        CHECK(assign_views(2, 2, fits, score, out, margin) == 1 && out[0] == 0 && out[1] == 1);
        CHECK(assign_views(3, 2, fits, score, out, margin) == 0);     // a view without a call
    }
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
