// BeamRT.addon64, loaded by ReShade. ReShade already sits in the game's dxgi.dll slot, so no DLL slot is taken or replaced.
#include <windows.h>
#include <imgui.h>
#include <reshade.hpp>
#include "../../../native/common/game_window.hpp"
#include "../../overlay/overlay.h"
#include "buffers.h"
#include "frame.h"
#include "link.h"
#include "parts.hpp"

#ifndef BRT_VERSION
#define BRT_VERSION "dev"
#endif

extern "C" __declspec(dllexport) const char* NAME = "BeamRT";
extern "C" __declspec(dllexport) const char* DESCRIPTION = "Hardware ray tracing with DLSS Ray Reconstruction for BeamNG.drive. Single player only.";

using namespace reshade::api;
using namespace brt;

namespace {

int g_devices = 0;
device* g_device = nullptr;

void on_init_device(device* d) {
    if (g_devices++ == 0) link::start();
    if (d->get_api() == device_api::d3d12) { if (!g_device) g_device = d; }
    else if (!g_device) info("a device with API 0x%x was created. BeamRT needs Direct3D 12: set BeamNG's renderer to DX12", unsigned(d->get_api()));
    ngx::poll();
}
void on_destroy_device(device* d) {
    if (d == g_device) { Frame::get().device_lost_or_gone(true); g_device = nullptr; }
    if (g_devices > 0 && --g_devices == 0) link::stop();   // here and not in DllMain, where joining a thread could lock up
}
void on_init_resource(device* d, const resource_desc& desc, const subresource_data*, resource_usage, resource r) {
    if (d->get_api() == device_api::d3d12 && desc.type == resource_type::texture_2d && (desc.usage & resource_usage::render_target) != 0) buffers::created(reinterpret_cast<ID3D12Resource*>(r.handle));
}
void on_destroy_resource(device* d, resource r) { if (d->get_api() == device_api::d3d12) buffers::destroyed(reinterpret_cast<ID3D12Resource*>(r.handle)); }
void on_barrier(command_list* l, uint32_t n, const resource* r, const resource_usage* from, const resource_usage* to) {
    if (l->get_device()->get_api() != device_api::d3d12) return;
    for (uint32_t i = 0; i < n; ++i) {
        if (from[i] == to[i]) continue;
        const bool t = from[i] == resource_usage::render_target;
        if (t || to[i] == resource_usage::render_target || (from[i] & resource_usage::shader_resource) != 0)
            buffers::barrier(reinterpret_cast<ID3D12Resource*>(r[i].handle), t, (to[i] & resource_usage::shader_resource_non_pixel) != 0, to[i] == resource_usage::render_target);
    }
}
void report() {
    const auto all = parts();
    info("in the game: %zu graphics parts, in the order they were loaded", all.size());
    for (const auto& p : all) info("  %-34s %-16s %s", p.name.c_str(), p.version.c_str(), p.path.c_str());
    const Part *own = find_part(all, "beamrt.addon64"), *warp = find_warp(all);
    if (warp && own) { if (warp->order > own->order) info("order: BeamRT, then %s. FrameWarp stays last", warp->name.c_str()); else warn("%s loaded before BeamRT. ReShade loads add-ons by file name, so BeamRT.addon64 must not be renamed", warp->name.c_str()); }
    if (warp && find_part(all, "nvngx_dlssg")) info("DLSS Frame Generation is installed next to FrameWarp. Use one at a time");
}
void on_present(command_queue* q, swapchain* sc, const rect*, const rect*, uint32_t, const rect*) {
    if (sc->get_device() != g_device || !g_device || !pfs::is_game_window(sc->get_hwnd())) return;
    ngx::poll();
    Frame& f = Frame::get();
    f.set_queue(reinterpret_cast<ID3D12CommandQueue*>(q->get_native()));
    f.present();
    static unsigned n = 0;
    if (++n == 600) report();
    static bool lost = false;
    if (!lost) {
        const HRESULT h = reinterpret_cast<ID3D12Device*>(g_device->get_native())->GetDeviceRemovedReason();
        if (FAILED(h)) {
            lost = true;
            const bool ours = f.status().drawing;
            fail("the graphics device was lost: 0x%08x%s", unsigned(h), ours ? ". Ray tracing was on, so the next start is in safe mode" : ". Ray tracing was off");
            if (ours) pfs::write_file(f.folder() + L"starting.flag", "1");
        }
    }
    static double next = 0;
    if (const double t = seconds(); t > next) {
        next = t + 0.5;
        const Status s = f.status();
        const auto yes = [](bool b) { return b ? "true" : "false"; };
        char b[512];
        std::snprintf(b, sizeof(b), "\"version\":\"" BRT_VERSION "\",\"drawing\":%s,\"state\":%s,\"rtMs\":%.2f,\"rrMs\":%.2f,\"fps\":%.1f", yes(s.drawing), json_lite::quote(s.state).c_str(), s.rt_ms, s.rr_ms, s.fps);
        link::set_status(b);
    }
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        if (!pfs::in_beamng()) return FALSE;   // never in any other program
        if (!reshade::register_addon(module)) return FALSE;
        Log::get().open(pfs::exe_folder() + L"beamrt.log");
        info("BeamRT " BRT_VERSION ". Single player only; untested with BeamMP");
        Frame::get().start(pfs::exe_folder());
        ngx::set_handler(&Frame::on_upscale);
        reshade::register_event<reshade::addon_event::init_device>(on_init_device);
        reshade::register_event<reshade::addon_event::destroy_device>(on_destroy_device);
        reshade::register_event<reshade::addon_event::init_resource>(on_init_resource);
        reshade::register_event<reshade::addon_event::destroy_resource>(on_destroy_resource);
        reshade::register_event<reshade::addon_event::barrier>(on_barrier);
        reshade::register_event<reshade::addon_event::present>(on_present);
        reshade::register_event<reshade::addon_event::reshade_overlay>(overlay::draw);
        reshade::register_overlay("BeamRT", overlay::draw_tab);
    } else if (reason == DLL_PROCESS_DETACH) {
        ngx::shutdown();
        reshade::unregister_addon(module);
    }
    return TRUE;
}
