#include <winsock2.h>
#include <ws2tcpip.h>
#include "log.hpp"
#include "link.h"
#include "../../../native/common/json_lite.hpp"
#include <atomic>
#include <condition_variable>
#include <thread>

namespace brt::link {
namespace {

constexpr unsigned kKeep = 32;
std::mutex g_mutex;
std::condition_variable g_came;
ScenePacket g_ring[kKeep];
unsigned g_newest = 0;
bool g_any = false;
double g_at = -1e9;
std::string g_status, g_note, g_request;
std::wstring g_folder;
std::thread g_thread;
std::atomic<bool> g_run{false};

// Files on a thread of their own: a virus scanner can hold them up for many frames, and a camera that arrives late is a wrong one.
void files(int port) {
    std::wstring folder;
    double search = 0;
    unsigned copied = 0, tick = 0;
    uint64_t seen = 0, asked = 0;
    for (; g_run; Sleep(250)) {
        if (folder.empty()) {
            if (seconds() < search) continue;
            search = seconds() + 2;
            folder = pfs::find_folder(L"request.json", L"settings\\beamrt\\");
            if (folder.empty()) continue;
            asked = pfs::write_time(folder + L"menu_request.json");   // left over from the last session
            info("user folder: %s", utf8(folder).c_str());
            std::lock_guard<std::mutex> lock(g_mutex);
            g_folder = folder;
        }
        const uint64_t t = pfs::write_time(folder + L"request.json");
        std::string text;
        json_lite::Value v;
        if (t && t != seen && pfs::read_file(folder + L"request.json", text) && json_lite::parse(text, v)) {
            seen = t;
            std::lock_guard<std::mutex> lock(g_mutex);
            g_note = v["note"].as_string("");
        }
        const uint64_t m = pfs::write_time(folder + L"menu_request.json");
        if (m && m != asked && pfs::read_file(folder + L"menu_request.json", text)) { asked = m; post_request(text); }
        std::string body;
        { std::lock_guard<std::mutex> lock(g_mutex); body = g_status; }
        pfs::write_file(folder + L"status.json", "{\"tick\":" + std::to_string(++tick) + ",\"port\":" + std::to_string(port) + (body.empty() ? "" : "," + body) + "}");
        const unsigned lines = Log::get().lines();
        if (lines != copied) { copied = lines; CopyFileW(Log::get().path().c_str(), (folder + L"..\\..\\beamrt.log").c_str(), FALSE); }
    }
}

void run() {
    WSADATA wsa;
    const bool net = WSAStartup(MAKEWORD(2, 2), &wsa) == 0;
    SOCKET s = net ? socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP) : INVALID_SOCKET;
    int port = 0;
    if (s != INVALID_SOCKET) {
        sockaddr_in a{};
        a.sin_family = AF_INET;
        a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);   // this PC only
        int n = sizeof(a);
        const DWORD wait = 50;
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&wait), sizeof(wait));
        if (bind(s, reinterpret_cast<sockaddr*>(&a), n) == 0 && getsockname(s, reinterpret_cast<sockaddr*>(&a), &n) == 0) port = ntohs(a.sin_port);
    }
    if (!port) fail("no local port for the game mod: the camera can't be received");
    std::thread file_work(files, port);
    while (g_run) {
        if (!port) { Sleep(50); continue; }
        char text[4096];
        const int n = recv(s, text, sizeof(text) - 1, 0);
        if (n > 0) { text[n] = 0; feed(text); }
    }
    file_work.join();
    if (s != INVALID_SOCKET) closesocket(s);
    if (net) WSACleanup();
}

}  // namespace

void feed(const char* text) {
    ScenePacket p;
    if (!parse_scene(text, p)) {
        static int bad = 0;
        if (bad++ < 3) warn("a packet from the game mod wasn't understood: %.80s", text);
        return;
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_any) info("receiving the scene from the game mod: %d vehicle(s), %d light(s)", p.vehicles, p.lights);
    if (g_any && (p.n < g_newest || p.n - g_newest > kKeep)) for (auto& r : g_ring) r.n = ~0u;   // the mod was reloaded
    g_ring[p.n % kKeep] = p;
    g_newest = p.n;
    g_any = true;
    g_at = seconds();
    g_came.notify_all();
}
bool wait_for(unsigned n, double ms) {
    std::unique_lock<std::mutex> lock(g_mutex);
    return g_came.wait_for(lock, std::chrono::duration<double, std::milli>(ms), [&] { return g_any && g_newest >= n; });
}

void start() { if (!g_run.exchange(true)) g_thread = std::thread(run); }
void stop() { if (g_run.exchange(false) && g_thread.joinable()) g_thread.join(); }
// The game quits without closing its graphics device, and Windows has ended the thread already. A thread object nobody took leave of ends
// the process with an error.
void abandon() { if (g_thread.joinable()) g_thread.detach(); }
bool packet_number(unsigned n, ScenePacket& out) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_any || n > g_newest || g_ring[n % kKeep].n != n) return false;
    out = g_ring[n % kKeep];
    return true;
}
bool packet(unsigned back, ScenePacket& out, unsigned* newest) {
    unsigned n;
    { std::lock_guard<std::mutex> lock(g_mutex); if (!g_any) return false; n = g_newest; }
    if (newest) *newest = n;
    return back <= n && packet_number(n - back, out);
}
double age() { std::lock_guard<std::mutex> lock(g_mutex); return g_any ? seconds() - g_at : 1e9; }
std::wstring user_folder() { std::lock_guard<std::mutex> lock(g_mutex); return g_folder; }
std::string mod_note() { std::lock_guard<std::mutex> lock(g_mutex); return g_note; }
void post_request(const std::string& j) { std::lock_guard<std::mutex> lock(g_mutex); g_request = j; }
bool take_request(std::string& j) { std::lock_guard<std::mutex> lock(g_mutex); if (g_request.empty()) return false; j.swap(g_request); g_request.clear(); return true; }
void set_status(const std::string& b) { std::lock_guard<std::mutex> lock(g_mutex); g_status = b; }

}  // namespace brt::link
