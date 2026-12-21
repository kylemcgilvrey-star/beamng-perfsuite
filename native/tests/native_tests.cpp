// Tests for the parts shared by both add-ons. Builds anywhere: no Windows headers.
#include <cstdio>
#include "../common/camera_packet.hpp"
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
    std::printf("%d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
