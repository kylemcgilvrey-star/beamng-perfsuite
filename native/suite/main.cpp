// BeamNG Performance Suite add-on (BNGPerfSuite.addon64), loaded by ReShade.
// Runs Reflex when nothing else does, and reports the GPU, PC latency, shown FPS, GPU use and VRAM to the F3 menu.
// Files: <user folder>\settings\perfsuite\suite_request.json (from the menu) and suite_status.json (to it).
#include <windows.h>
#include <d3d12.h>
#include <dxgi1_4.h>
#include <nvapi.h>
#include <reshade.hpp>

#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>

#include "../common/game_window.hpp"
#include "../common/json_lite.hpp"
#include "../common/user_folder.hpp"

#ifndef PFS_VERSION
#define PFS_VERSION "dev"
#endif

extern "C" __declspec(dllexport) const char* NAME = "BeamNG Performance Suite";
extern "C" __declspec(dllexport) const char* DESCRIPTION = "Reflex and live stats for the F3 menu in BeamNG.drive.";

using namespace reshade::api;

namespace {

void info(const std::string& text) { reshade::log::message(reshade::log::level::info, ("[PerfSuite] " + text).c_str()); }

double now_ms() {
    static const double freq = [] { LARGE_INTEGER f; QueryPerformanceFrequency(&f); return double(f.QuadPart) / 1000.0; }();
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return double(t.QuadPart) / freq;
}

enum class Reflex : int { off, on, boost };

struct Gpu {
    std::string name, driver;
    int series = 0;  // 20, 30, 40, 50; 0 for anything else
    bool nvidia = false;
};

std::mutex g_mutex;  // g_gpu, g_d3d
Gpu g_gpu;
ID3D12Device* g_d3d = nullptr;
device* g_device = nullptr;
int g_devices = 0;
bool g_seen_other_api = false;

std::atomic<bool> g_nvapi{false}, g_run{false}, g_dirty{true}, g_stats{true}, g_reflex_on{false};
std::atomic<int> g_mode{int(Reflex::off)};
std::atomic<double> g_fps{0}, g_latency{-1};
std::atomic<uint32_t> g_width{0}, g_height{0};
std::atomic<uint64_t> g_presents{0};
std::thread g_worker;

bool loaded(const wchar_t* dll) { return GetModuleHandleW(dll) != nullptr; }

// Zip's DLSS 5 mod runs Reflex through Streamline. Two owners would fight over the same driver setting.
bool streamline() { return loaded(L"sl.interposer.dll"); }

// ---------------------------------------------------------------- GPU

Gpu detect(ID3D12Device* dev) {
    Gpu g;
    unsigned device_id = 0;
    IDXGIFactory4* factory = nullptr;
    if (SUCCEEDED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) {
        IDXGIAdapter1* adapter = nullptr;
        if (SUCCEEDED(factory->EnumAdapterByLuid(dev->GetAdapterLuid(), IID_PPV_ARGS(&adapter)))) {
            DXGI_ADAPTER_DESC1 d{};
            adapter->GetDesc1(&d);
            char name[256] = {};
            WideCharToMultiByte(CP_UTF8, 0, d.Description, -1, name, sizeof(name) - 1, nullptr, nullptr);
            g.name = name;
            g.nvidia = d.VendorId == 0x10DE;
            device_id = d.DeviceId;
            adapter->Release();
        }
        factory->Release();
    }
    if (!g.nvidia || NvAPI_Initialize() != NVAPI_OK) return g;
    g_nvapi = true;
    NvU32 version = 0;
    NvAPI_ShortString branch = {};
    if (NvAPI_SYS_GetDriverAndBranchVersion(&version, branch) == NVAPI_OK) {
        char b[32];
        std::snprintf(b, sizeof(b), "%u.%02u", version / 100, version % 100);
        g.driver = b;
    }
    NvPhysicalGpuHandle gpus[NVAPI_MAX_PHYSICAL_GPUS] = {};
    NvU32 count = 0;
    NvAPI_EnumPhysicalGPUs(gpus, &count);
    for (NvU32 i = 0; i < count; ++i) {
        NvU32 dev_id = 0, sub = 0, rev = 0, ext = 0;
        if (NvAPI_GPU_GetPCIIdentifiers(gpus[i], &dev_id, &sub, &rev, &ext) != NVAPI_OK || (dev_id >> 16) != device_id) continue;
        NV_GPU_ARCH_INFO a = {};
        a.version = NV_GPU_ARCH_INFO_VER;
        if (NvAPI_GPU_GetArchInfo(gpus[i], &a) != NVAPI_OK) break;
        g.series = a.architecture >= NV_GPU_ARCHITECTURE_GB200 ? 50 : a.architecture >= NV_GPU_ARCHITECTURE_AD100 ? 40
                 : a.architecture >= NV_GPU_ARCHITECTURE_GA100 ? 30 : a.architecture >= NV_GPU_ARCHITECTURE_TU100 ? 20 : 0;
        break;
    }
    if (g.series == 20 && g.name.find("RTX") == std::string::npos) g.series = 0;  // GTX 16
    return g;
}

// GPU use and memory from NVML, which comes with the driver.
struct Nvml {
    using Fn0 = int (*)();
    void* dev = nullptr;
    int (*util)(void*, unsigned*) = nullptr;
    int (*memory)(void*, unsigned long long*) = nullptr;
    int (*clock)(void*, int, unsigned*) = nullptr;
    int (*max_clock)(void*, int, unsigned*) = nullptr;
    int (*temperature)(void*, int, unsigned*) = nullptr;
    int (*power)(void*, unsigned*) = nullptr;
    int (*power_limit)(void*, unsigned*) = nullptr;
    int (*reasons)(void*, unsigned long long*) = nullptr;
    int (*link_gen)(void*, unsigned*) = nullptr;
    int (*link_width)(void*, unsigned*) = nullptr;

    void init(const std::string& name) {
        const HMODULE dll = LoadLibraryExW(L"nvml.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!dll) return;
        const auto start = reinterpret_cast<Fn0>(GetProcAddress(dll, "nvmlInit_v2"));
        const auto count = reinterpret_cast<int (*)(unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetCount_v2"));
        const auto handle = reinterpret_cast<int (*)(unsigned, void**)>(GetProcAddress(dll, "nvmlDeviceGetHandleByIndex_v2"));
        const auto get_name = reinterpret_cast<int (*)(void*, char*, unsigned)>(GetProcAddress(dll, "nvmlDeviceGetName"));
        unsigned n = 0;
        if (!start || !count || !handle || start() != 0 || count(&n) != 0) return;
        for (unsigned i = 0; i < n; ++i) {
            void* h = nullptr;
            char text[96] = {};
            if (handle(i, &h) != 0) continue;
            if (!dev) dev = h;
            if (get_name && get_name(h, text, sizeof(text)) == 0 && name.find(text) != std::string::npos) { dev = h; break; }
        }
        util = reinterpret_cast<int (*)(void*, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetUtilizationRates"));
        memory = reinterpret_cast<int (*)(void*, unsigned long long*)>(GetProcAddress(dll, "nvmlDeviceGetMemoryInfo"));
        clock = reinterpret_cast<int (*)(void*, int, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetClockInfo"));
        max_clock = reinterpret_cast<int (*)(void*, int, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetMaxClockInfo"));
        temperature = reinterpret_cast<int (*)(void*, int, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetTemperature"));
        power = reinterpret_cast<int (*)(void*, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetPowerUsage"));
        power_limit = reinterpret_cast<int (*)(void*, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetEnforcedPowerLimit"));
        reasons = reinterpret_cast<int (*)(void*, unsigned long long*)>(GetProcAddress(dll, "nvmlDeviceGetCurrentClocksThrottleReasons"));
        link_gen = reinterpret_cast<int (*)(void*, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetCurrPcieLinkGeneration"));
        link_width = reinterpret_cast<int (*)(void*, unsigned*)>(GetProcAddress(dll, "nvmlDeviceGetCurrPcieLinkWidth"));
    }
    // What the card does and what holds it back. Empty when the driver says nothing.
    std::string card() const {
        if (!dev || !clock) return "null";
        unsigned mhz = 0, most = 0, temp = 0, mw = 0, limit = 0, gen = 0, width = 0;
        unsigned long long why = 0;
        if (clock(dev, 0, &mhz) != 0) return "null";   // 0: the graphics clock, and for the temperature the chip's own sensor
        if (max_clock) max_clock(dev, 0, &most);
        if (temperature) temperature(dev, 0, &temp);
        if (power) power(dev, &mw);
        if (power_limit) power_limit(dev, &limit);
        if (reasons) reasons(dev, &why);
        if (link_gen) link_gen(dev, &gen);
        if (link_width) link_width(dev, &width);
        // From nvml.h: 0x20 and 0x40 are heat, 0x80 the power supply, 0x04 the card's own power limit, which is normal under full load.
        const char* held = why & 0x60 ? "heat" : why & 0x80 ? "supply" : why & 0x04 ? "power" : "";
        char b[256];
        std::snprintf(b, sizeof(b), "{\"mhz\":%u,\"maxMhz\":%u,\"temp\":%u,\"watts\":%u,\"limitWatts\":%u,\"pcieGen\":%u,\"pcieWidth\":%u,\"heldBy\":\"%s\"}", mhz, most, temp, mw / 1000, limit / 1000, gen, width, held);
        return b;
    }
    double usage() const {
        unsigned u[2] = {};
        return dev && util && util(dev, u) == 0 ? double(u[0]) : -1.0;
    }
    bool vram(double& used, double& total) const {
        unsigned long long m[3] = {};  // total, free, used
        if (!dev || !memory || memory(dev, m) != 0) return false;
        total = double(m[0]) / 1048576.0;
        used = double(m[2]) / 1048576.0;
        return true;
    }
};

// ---------------------------------------------------------------- Reflex, on the present thread

uint64_t g_frame = 1;

void marker(NV_LATENCY_MARKER_TYPE type) {
    NV_LATENCY_MARKER_PARAMS p = {};
    p.version = NV_LATENCY_MARKER_PARAMS_VER;
    p.frameID = g_frame;
    p.markerType = type;
    NvAPI_D3D_SetLatencyMarker(g_d3d, &p);
}

void set_sleep_mode(Reflex mode) {
    static bool used = false;   // never switched on: the driver and the game keep what they have
    if (mode == Reflex::off && !used) return;
    used = true;
    NV_SET_SLEEP_MODE_PARAMS p = {};
    p.version = NV_SET_SLEEP_MODE_PARAMS_VER;
    p.bLowLatencyMode = mode != Reflex::off;
    p.bLowLatencyBoost = mode == Reflex::boost;
    const NvAPI_Status s = NvAPI_D3D_SetSleepMode(g_d3d, &p);
    g_reflex_on = s == NVAPI_OK && mode != Reflex::off;
    info("Reflex " + std::string(mode == Reflex::off ? "off" : mode == Reflex::on ? "on" : "on + boost") + ", result " + std::to_string(int(s)));
}

// Without Reflex markers the driver has no new reports (Zip's mod only sends them while frame generation runs). Then the
// same span is timed here: from the end of the last present to the GPU finishing the frame.
struct FrameTimer {
    static constexpr UINT64 kFrames = 16;
    ID3D12Fence* fence = nullptr;
    HANDLE done = nullptr;
    std::thread waiter;
    std::atomic<bool> run{false}, on{false};
    std::atomic<double> started[kFrames]{}, ms{-1};
    std::atomic<UINT64> sent{0};
    double start = 0;  // present thread

    void open(ID3D12Device* dev) {
        if (FAILED(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)))) { fence = nullptr; return; }
        done = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        sent = 0;
        run = true;
        waiter = std::thread([this] {
            UINT64 seen = 0;
            while (run) {
                WaitForSingleObject(done, 100);
                const double now = now_ms();
                const UINT64 n = fence->GetCompletedValue();
                if (n == seen || n > sent) continue;
                seen = n;
                const double took = now - started[n % kFrames];
                if (took > 0 && took < 500) ms = ms < 0 ? took : ms + (took - ms) / 16;
            }
        });
    }
    void close() {
        run = false;
        if (done) SetEvent(done);
        if (waiter.joinable()) waiter.join();
        if (fence) fence->Release();
        if (done) CloseHandle(done);
        fence = nullptr;
        done = nullptr;
    }
    void present(ID3D12CommandQueue* queue) {
        if (!fence || !on || start <= 0) return;
        const UINT64 n = sent + 1;
        started[n % kFrames] = start;
        sent = n;
        if (SUCCEEDED(queue->Signal(fence, n))) fence->SetEventOnCompletion(n, done);
    }
    void presented() { start = now_ms(); }
    void enable(bool v) { if (on.exchange(v) != v) ms = -1; }
} g_timer;

void read_latency() {
    if (!g_stats) { g_timer.enable(false); g_latency = -1; return; }
    static NV_LATENCY_RESULT_PARAMS r;
    static NvU64 newest = 0;
    static int idle = 0;
    std::memset(&r, 0, sizeof(r));
    r.version = NV_LATENCY_RESULT_PARAMS_VER;
    const bool ok = g_nvapi && NvAPI_D3D_GetLatency(g_d3d, &r) == NVAPI_OK;
    NvU64 last = 0;
    if (ok) for (const auto& f : r.frameReport) last = std::max<NvU64>(last, f.simStartTime);
    idle = last && last != newest ? 0 : std::min(idle + 1, 3);
    newest = last;
    g_timer.enable(idle >= 3);
    if (idle >= 3) { g_latency = g_timer.ms.load(); return; }
    if (!ok || idle) return;
    double sum = 0;
    int n = 0;
    for (const auto& f : r.frameReport)
        if (f.simStartTime && f.gpuRenderEndTime > f.simStartTime) {
            const double ms = double(f.gpuRenderEndTime - f.simStartTime) / 1000.0;
            if (ms < 500) { sum += ms; ++n; }
        }
    g_latency = n ? sum / n : -1.0;
}

// ---------------------------------------------------------------- the menu's files

void read_request(const std::wstring& path) {
    std::string text;
    json_lite::Value v;
    if (!pfs::read_file(path, text) || !json_lite::parse(text, v)) return;
    const std::string m = v["reflex"].as_string("off");
    const int mode = int(m == "boost" ? Reflex::boost : m == "on" ? Reflex::on : Reflex::off);
    if (g_mode.exchange(mode) != mode) g_dirty = true;
    g_stats = v["stats"].as_bool(true);
}

// Setup's copy in the user folder looks for a newer version, waits for the game to close and updates then. Once per start.
void look_for_update(const std::wstring& folder) {
    std::string text;
    json_lite::Value v;
    if (pfs::read_file(folder + L"suite_request.json", text) && json_lite::parse(text, v) && !v["updates"].as_bool(true)) return;
    const std::wstring tail = L"\\settings\\perfsuite\\";
    std::wstring bin = pfs::exe_folder();
    if (folder.size() <= tail.size() || bin.empty()) return;
    const std::wstring user = folder.substr(0, folder.size() - tail.size()), exe = user + L"\\perfsuite\\Setup.exe";
    if (!pfs::write_time(exe)) return;
    bin.pop_back();   // a backslash before the closing quote would escape it
    std::wstring line = L"\"" + exe + L"\" /update /game \"" + bin + L"\" /user \"" + user + L"\"";
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(exe.c_str(), &line[0], nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) { info("the update check didn't start, error " + std::to_string(GetLastError())); return; }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
}

std::string status(const Nvml& nvml, uint64_t tick) {
    Gpu g;
    bool d3d12;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        g = g_gpu;
        d3d12 = g_d3d != nullptr;
    }
    double used = 0, total = 0;
    const bool stats = g_stats;   // nobody looks: the driver isn't asked
    if (stats) nvml.vram(used, total);
    const bool sl = streamline();
    const auto yes = [](bool b) { return b ? "true" : "false"; };
    char b[1900];
    std::snprintf(b, sizeof(b),
        "{\"tick\":%llu,\"version\":\"" PFS_VERSION "\",\"api\":\"%s\",\"gpu\":{\"name\":%s,\"driver\":%s,\"series\":%d,\"nvidia\":%s},"
        "\"reflexOwner\":\"%s\",\"reflexAvailable\":%s,\"reflexOn\":%s,\"pcLatencyMs\":%.2f,\"presentedFps\":%.1f,\"presents\":%llu,"
        "\"card\":%s,\"gpuUsage\":%.0f,\"vramUsedMB\":%.0f,\"vramTotalMB\":%.0f,\"width\":%u,\"height\":%u,"
        "\"dlls\":{\"dlss\":%s,\"dlss5\":%s,\"dlssg\":%s,\"streamline\":%s,\"latewarp\":%s,\"frameWarp\":%s}}",
        static_cast<unsigned long long>(tick), d3d12 ? "d3d12" : g_seen_other_api ? "other" : "none", json_lite::quote(g.name).c_str(),
        json_lite::quote(g.driver).c_str(), g.series, yes(g.nvidia), sl ? "streamline" : g_reflex_on ? "suite" : "none", yes(d3d12 && g_nvapi && !sl),
        yes(g_reflex_on), g_latency.load(), g_fps.load(), static_cast<unsigned long long>(g_presents.load()), stats ? nvml.card().c_str() : "null", stats ? nvml.usage() : -1.0, used, total,
        g_width.load(), g_height.load(), yes(loaded(L"nvngx_dlss.dll")), yes(loaded(L"nvngx_dlssnr.dll")), yes(loaded(L"sl.dlss_g.dll")), yes(sl),
        yes(loaded(L"nvngx_latewarp.dll")), yes(loaded(L"BNGFrameWarp.addon64")));
    return b;
}

void worker() {
    Nvml nvml;
    std::wstring folder;
    uint64_t tick = 0, seen = 0;
    double search = 0, next = 0;
    bool ready = false;
    while (g_run) {
        Sleep(50);
        const double now = now_ms();
        if (!ready) {
            std::string name;
            { std::lock_guard<std::mutex> lock(g_mutex); name = g_gpu.nvidia ? g_gpu.name : std::string(); }
            if (!name.empty()) { nvml.init(name); ready = true; }
        }
        if (folder.empty()) {
            if (now < search) continue;
            search = now + 2000;
            folder = pfs::find_folder(L"suite_request.json");
            if (folder.empty()) continue;
            static bool looked = false;
            if (!looked && tick == 0) { looked = true; look_for_update(folder); }
        }
        const uint64_t t = pfs::write_time(folder + L"suite_request.json");
        if (t && t != seen) { seen = t; read_request(folder + L"suite_request.json"); }
        if (now >= next) { next = now + (g_stats ? 500 : 1000); pfs::write_file(folder + L"suite_status.json", status(nvml, ++tick)); }
    }
}

// ---------------------------------------------------------------- ReShade events

// The game makes short-lived test devices while starting; the worker runs while any device exists and is joined here,
// outside the loader lock, before ReShade can unload this file.
void on_init_device(device* dev) {
    if (g_devices++ == 0) {
        g_run = true;
        g_worker = std::thread(worker);
    }
    if (g_device) return;
    if (dev->get_api() != device_api::d3d12) { g_seen_other_api = true; return; }
    g_device = dev;
    auto* native = reinterpret_cast<ID3D12Device*>(dev->get_native());
    native->AddRef();
    const Gpu g = detect(native);
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        g_d3d = native;
        g_gpu = g;
    }
    g_timer.open(native);
    g_dirty = true;
    info(g.name + ", driver " + g.driver);
}

void on_destroy_device(device* dev) {
    if (g_devices > 0 && --g_devices == 0) {
        g_run = false;
        if (g_worker.joinable()) g_worker.join();
    }
    if (dev != g_device) return;
    if (g_reflex_on) set_sleep_mode(Reflex::off);
    g_timer.close();
    std::lock_guard<std::mutex> lock(g_mutex);
    g_device = nullptr;
    g_d3d->Release();
    g_d3d = nullptr;
}

void on_init_swapchain(swapchain* sc, bool) {
    if (sc->get_device() != g_device || !pfs::is_game_window(sc->get_hwnd())) return;
    const resource_desc d = g_device->get_resource_desc(sc->get_back_buffer(0));
    g_width = d.texture.width;
    g_height = d.texture.height;
}

void on_present(command_queue* queue, swapchain* sc, const rect*, const rect*, uint32_t, const rect*) {
    if (!g_device || sc->get_device() != g_device || !pfs::is_game_window(sc->get_hwnd())) return;
    g_timer.present(reinterpret_cast<ID3D12CommandQueue*>(queue->get_native()));
    if (!g_reflex_on || streamline()) return;
    marker(SIMULATION_END);
    marker(RENDERSUBMIT_START);
    marker(RENDERSUBMIT_END);
    marker(PRESENT_START);
}

void on_finish_present(command_queue*, swapchain* sc) {
    if (!g_device || sc->get_device() != g_device || !pfs::is_game_window(sc->get_hwnd())) return;
    ++g_presents;
    g_timer.presented();
    static double since = 0;
    static int frames = 0;
    const double now = now_ms();
    ++frames;
    if (now - since >= 500) {
        if (since > 0) g_fps = frames * 1000.0 / (now - since);
        since = now;
        frames = 0;
        read_latency();
    }
    if (!g_nvapi) return;
    if (streamline()) {  // its Reflex takes over: no more markers or sleeping from us
        g_reflex_on = false;
        g_dirty = true;
        return;
    }
    if (g_reflex_on) marker(PRESENT_END);
    if (g_dirty.exchange(false)) set_sleep_mode(Reflex(g_mode.load()));
    if (g_reflex_on) {
        NvAPI_D3D_Sleep(g_d3d);
        ++g_frame;
        marker(SIMULATION_START);
    }
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID reserved) {
    if (reason == DLL_PROCESS_ATTACH) {
        if (!reshade::register_addon(module)) return FALSE;
        if (!pfs::in_beamng()) return TRUE;
        reshade::register_event<reshade::addon_event::init_device>(on_init_device);
        reshade::register_event<reshade::addon_event::destroy_device>(on_destroy_device);
        reshade::register_event<reshade::addon_event::init_swapchain>(on_init_swapchain);
        reshade::register_event<reshade::addon_event::present>(on_present);
        reshade::register_event<reshade::addon_event::finish_present>(on_finish_present);
        info("version " PFS_VERSION);
    } else if (reason == DLL_PROCESS_DETACH) {
        if (g_timer.waiter.joinable()) g_timer.waiter.detach();
        if (g_worker.joinable()) g_worker.detach();  // only when the process is ending
        if (!reserved) reshade::unregister_addon(module);
    }
    return TRUE;
}
