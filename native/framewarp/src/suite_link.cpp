// winsock2 has to come before windows.h.
#include <winsock2.h>
#include <ws2tcpip.h>

#include "suite_link.h"
#include "hooks.h"
#include "hud_capture.h"
#include "settings.h"
#include "split.h"
#include "warp.h"
#include "../../common/camera_packet.hpp"
#include "../../common/json_lite.hpp"
#include "../../common/user_folder.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#ifndef PFS_VERSION
#define PFS_VERSION "dev"
#endif

namespace r2w::link {
namespace {

std::thread g_thread;
std::atomic<bool> g_run{false};
std::atomic<int> g_port{0};
std::atomic<bool> g_wanted{true};   // switched on and able to run, even if it pauses right now

std::mutex g_mutex;
pfs::CameraPacket g_packet;
int64_t g_packet_qpc = 0;
uint64_t g_packets = 0;

struct Request {
    bool enabled = true, with_fg = true, mouse = false;
    float reduction = 0.5f, edge = 1.5f;
    int clean = 2;
    double calibrate = 0, trace = 0;
    std::string seq;                                   // of the advanced settings
    std::vector<std::pair<std::string, double>> advanced;
};
Request g_request;
bool g_pending = false;
std::string g_seq;   // the last advanced settings applied

struct Lead {
    double ms = 0, kept = 1, peak = 0;
    int64_t at = 0;
} g_lead;

void read_request(const std::wstring& folder) {
    std::string text;
    json_lite::Value v;
    if (!pfs::read_file(folder + L"framewarp_request.json", text) || !json_lite::parse(text, v)) return;
    Request r;
    r.enabled = v["enabled"].as_bool(true);
    r.with_fg = v["withFrameGen"].as_bool(true);
    r.mouse = v["mouseTurns"].as_bool(false);
    r.reduction = float(std::clamp(v["reduction"].as_number(0.5), 0.0, 1.0));
    r.edge = float(std::clamp(v["edgeBlur"].as_number(1.5), 0.0, 2.0));
    r.clean = int(std::clamp(v["clean"].as_number(2), 0.0, 2.0));
    r.calibrate = v["calibrate"].as_number(0);
    r.trace = v["trace"].as_number(0);
    r.seq = v["advancedSeq"].as_string("");
    for (const auto& [key, value] : v["advanced"].o) {
        const double n = value.type == json_lite::Value::Type::boolean ? (value.b ? 1 : 0) : value.as_number(NAN);
        if (r.advanced.size() < 64) r.advanced.emplace_back(key, n);
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_request = r;
    g_pending = true;
}

void write_status(const std::wstring& folder) {
    static uint64_t tick = 0;
    const WarpStatus st = g_warp.status();
    uint64_t packets;
    double age, lead, kept, peak;
    std::string seq;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        packets = g_packets;
        seq = g_seq;
        age = g_packet_qpc ? ms_since(g_packet_qpc) : -1;
        const bool fresh = g_lead.at && ms_since(g_lead.at) < 1000.0;
        lead = fresh ? g_lead.ms : 0;
        kept = fresh ? g_lead.kept : 0;
        peak = fresh ? g_lead.peak : 0;
        g_lead.peak = 0;
    }
    const auto yes = [](bool b) { return b ? "true" : "false"; };
    const char* camera = st.ue4_camera && st.direct_matched ? "game" : st.camera_match == 2 ? "streamline" : st.relative_depth ? "none" : "waiting";
    const auto& f = st.fg_stats;
    char b[2048];
    std::snprintf(b, sizeof(b),
        "{\"tick\":%llu,\"version\":\"" PFS_VERSION "\",\"port\":%d,\"packets\":%llu,\"packetAgeMs\":%.1f,\"enabled\":%s,\"wants\":%s,\"warping\":%s,"
        "\"state\":%s,\"latewarp\":%s,\"latewarpStatus\":%s,\"camera\":\"%s\",\"leadMs\":%.2f,\"kept\":%.3f,\"edgePeak\":%.4f,"
        "\"frameGen\":%s,\"pictures\":%u,\"warped\":%u,\"hudSeparated\":%u,\"gameFps\":%.1f,\"pictureFps\":%.1f,\"calibrating\":%s,"
        "\"calibration\":%s,\"reduction\":%.2f,\"mouseTurns\":%s,\"vfov\":%.1f",
        static_cast<unsigned long long>(++tick), g_port.load(), static_cast<unsigned long long>(packets), age, yes(g_settings.enabled), yes(g_wanted), yes(st.warping),
        json_lite::quote(st.state).c_str(), yes(st.latewarp_dll_loaded), json_lite::quote(st.latewarp).c_str(), camera, lead, kept, peak,
        yes(st.fg_on), f.pictures, f.corrected, f.hud, double(st.game_fps), double(st.picture_fps), yes(st.calibrating),
        json_lite::quote(st.calibration_result).c_str(), double(g_settings.latency_reduction), yes(g_settings.mouse_turns), double(st.vfov_deg));
    const split::Status sp = split::status();
    char s[160];
    std::snprintf(s, sizeof(s), ",\"split\":{\"on\":%s,\"running\":%s,\"views\":%d,\"pictures\":%d,\"shown\":%d,\"state\":", yes(sp.on), yes(sp.feeding && sp.works), sp.views, sp.pictures, sp.shown);
    pfs::write_file(folder + L"framewarp_status.json", std::string(b) + s + json_lite::quote(sp.state) + ",\"facts\":" + json_lite::quote(split::facts()) + "}" + ",\"advancedSeq\":" + json_lite::quote(seq) + ",\"advanced\":" + advanced_json() + "}");
}

void run() {
    WSADATA wsa;
    const bool net = WSAStartup(MAKEWORD(2, 2), &wsa) == 0;
    SOCKET s = net ? socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP) : INVALID_SOCKET;
    if (s != INVALID_SOCKET) {
        sockaddr_in a{};
        a.sin_family = AF_INET;
        a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);  // this PC only
        int n = sizeof(a);
        const DWORD wait = 50;
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&wait), sizeof(wait));
        if (bind(s, reinterpret_cast<sockaddr*>(&a), n) == 0 && getsockname(s, reinterpret_cast<sockaddr*>(&a), &n) == 0) g_port = ntohs(a.sin_port);
    }
    logf(g_port ? Log::info : Log::warning, "suite link: camera port %d", g_port.load());
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
    std::wstring folder;
    uint64_t seen = 0;
    int64_t next = 0, search = 0;
    while (g_run) {
        if (g_port) {
            char text[4096];
            const int n = recv(s, text, sizeof(text) - 1, 0);
            if (n > 0) {
                text[n] = 0;
                const int64_t now = qpc_now();
                pfs::CameraPacket p;
                pfs::SplitPacket views;
                if (pfs::parse_split(text, views)) split::on_packet(views);
                else if (pfs::parse_camera(text, p)) {
                    std::lock_guard<std::mutex> lock(g_mutex);
                    if (!g_packets) logf(Log::info, "suite link: receiving the game's camera (vertical field of view %.1f)", double(p.fov) * 57.29578);
                    g_packet = p;
                    g_packet_qpc = now;
                    ++g_packets;
                }
            }
        } else Sleep(50);
        const int64_t now = qpc_now();
        if (now < next) continue;
        next = now + qpc_freq() / 4;
        if (folder.empty()) {
            if (now < search) continue;
            search = now + 2 * qpc_freq();
            folder = pfs::find_folder(L"framewarp_request.json");
            if (folder.empty()) continue;
            logf(Log::info, "suite link: %s", utf8(folder).c_str());
        }
        const uint64_t t = pfs::write_time(folder + L"framewarp_request.json");
        if (t && t != seen) {
            seen = t;
            read_request(folder);
        }
        write_status(folder);
    }
    if (s != INVALID_SOCKET) closesocket(s);
    if (net) WSACleanup();
    g_port = 0;
}

}  // namespace

void start() {
    if (g_run || !pfs::in_beamng()) return;
    g_run = true;
    g_thread = std::thread(run);
}

// The game can quit without closing its graphics device. Windows has ended the thread by then, and destroying a thread object that is
// still joinable ends the process with an error (0xC0000409).
void abandon() {
    if (g_thread.joinable()) g_thread.detach();
}

void stop() {
    if (!g_run) return;
    g_run = false;
    if (g_thread.joinable()) g_thread.join();
}

bool game_camera(camera::FrameCam& c, float aspect) {
    pfs::CameraPacket p;
    int64_t set = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        if (!g_packet_qpc || ms_since(g_packet_qpc) > 90.0) return false;
        p = g_packet;
        set = g_packet_qpc;
    }
    c = {};
    c.valid = c.ngx = c.ue4 = true;  // paired with this DLSS evaluation, like a UE4 view
    c.qpc = set;  // when the game set this camera, well before DLSS gets to it: what the warp has to catch up on
    for (int i = 0; i < 3; ++i) {
        c.pos[i] = p.pos[i];
        c.right[i] = p.right[i];
        c.up[i] = p.up[i];
        c.fwd[i] = p.fwd[i];
    }
    c.orientation_ok = c.position_ok = true;
    c.up_axis = 2;
    c.vfov = p.fov;
    c.aspect = aspect;
    c.pitch = std::asin(std::clamp(p.fwd[2], -1.0f, 1.0f));
    // Reversed depth with a far plane so distant that it doesn't matter: depth = near / distance.
    c.depth_ok = true;
    c.lin_a = 0;
    c.lin_b = c.near_dist = p.near_plane;
    c.inverted = 1;
    return true;
}

// What the camera turns around. Upstream has to guess it from the picture; BeamNG knows. A camera on or outside a car
// moves with the car, so warping for its movement would drag the car along as scenery: only a free camera does that.
void apply_camera_kind() {
    pfs::CameraPacket p;
    bool fresh;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        p = g_packet;
        fresh = g_packet_qpc && ms_since(g_packet_qpc) < 1000.0;
    }
    Settings& s = g_settings;
    const bool outside = fresh && p.kind == 2;
    s.pivot_mode = outside ? 2 : 1;
    if (outside) s.pivot_distance = p.pivot;
    s.warp_movement = fresh && p.kind == 0;
    s.warp_movement_third_person = false;
    s.protect_character = false;  // finds a character by its depth; a car warps correctly around its own pivot
    s.near_exclude = 0;           // nothing near the camera is a held weapon
}

// Frame generation being switched on rebuilds its swap chain and features on other threads and queues. Work of ours in
// between could hang the GPU (seen twice on an RTX 5070), so Frame Warp stays off until it has settled.
bool switching() {
    static bool was = false;
    static int64_t since = 0;
    const int64_t now = qpc_now();
    const bool on = hooks::g_info.fg_qpc.load() && ms_since(hooks::g_info.fg_qpc.load()) < 1000.0;
    bool asked;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        asked = g_packet.hold && g_packet_qpc && ms_since(g_packet_qpc) < 500.0;
    }
    if (on != was || asked) since = now;
    was = on;
    return since && ms_since(since) < 2000.0;
}

void apply_settings() {
    apply_camera_kind();
    static bool wanted = true, held = false;
    const bool hold = switching();
    if (hold != held) logf(Log::info, hold ? "paused while frame generation is switched" : "resumed, frame generation has settled");
    held = hold;
    struct Apply { ~Apply() { g_settings.enabled = wanted && !held && !split::active() && !g_warp.resting(); g_wanted = wanted && !g_warp.resting(); } } apply;
    Request r;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        if (!g_pending) return;
        g_pending = false;
        r = g_request;
    }
    Settings& s = g_settings;
    bool advanced = false;
    if (!r.seq.empty() && r.seq != g_seq) {
        for (const auto& [key, value] : r.advanced) {
            if (!set_advanced(key.c_str(), value)) continue;
            advanced = true;
            logf(Log::info, "settings from the F3 menu: %s = %g", key.c_str(), value);
        }
        std::lock_guard<std::mutex> lock(g_mutex);
        g_seq = r.seq;
    }
    const bool changed = wanted != r.enabled || s.fg_support != r.with_fg || s.mouse_turns != r.mouse || s.latency_reduction != r.reduction ||
                         s.edge_blur != r.edge || s.clean_warp != r.clean;
    if (r.enabled && !wanted) g_warp.try_again();
    wanted = r.enabled;
    s.fg_support = r.with_fg;
    s.mouse_turns = r.mouse;
    s.latency_reduction = r.reduction;
    s.edge_blur = r.edge;
    s.clean_warp = r.clean;
    static double calibrate = -1;
    if (calibrate >= 0 && r.calibrate != calibrate) g_warp.toggle_calibration();
    calibrate = r.calibrate;
    static double trace = -1;
    if (trace >= 0 && r.trace != trace) hud::request_trace();
    trace = r.trace;
    if (changed || advanced) save_settings();
    if (!changed) return;
    logf(Log::info, "settings from the F3 menu: %s, latency reduction %.0f%%, edge blur %.1f, clean warp %d, generated pictures %s, raw mouse %s",
         s.enabled ? "on" : "off", double(s.latency_reduction) * 100, double(s.edge_blur), s.clean_warp, s.fg_support ? "yes" : "no", s.mouse_turns ? "yes" : "no");
}

void note_lead(int64_t lead, float kept, float uncovered) {
    if (!std::isfinite(kept) || !std::isfinite(uncovered)) return;
    const double ms = std::clamp(qpc_ms(lead) * double(kept), 0.0, 200.0);
    std::lock_guard<std::mutex> lock(g_mutex);
    const bool fresh = g_lead.at && ms_since(g_lead.at) < 500.0;
    g_lead.ms = fresh ? g_lead.ms + (ms - g_lead.ms) / 32 : ms;
    g_lead.kept = fresh ? g_lead.kept + (double(kept) - g_lead.kept) / 32 : double(kept);
    g_lead.peak = std::max(g_lead.peak, double(uncovered));
    g_lead.at = qpc_now();
}

}  // namespace r2w::link
