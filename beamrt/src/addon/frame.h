#pragma once
// Decides once per frame whether and how BeamRT draws, and keeps what the overlay shows. No ReShade types in here.
#include "../core/budget.hpp"
#include "../core/gpu.hpp"
#include "../core/packet_clock.hpp"
#include "../core/preset.hpp"
#include "buffers.h"
#include "ngx.h"
#include <dxgi1_4.h>
#include <atomic>
#include <mutex>

namespace brt {

struct Settings {   // BeamRT\settings.json
    std::string preset = "Quality";
    int overlay_key = 0x2D;                 // Insert
    int safe_key = 0x75; bool safe_shift = true;   // Shift+F6
    int dlss_model = 0;                     // ngx::DlssModel; the F3 menu keeps it to either DLSS 5 or DLSS 4.5
};

struct Status {
    std::string state = "Starting", error, rr = "Not started", calibration, buffers = "Estimated materials";
    bool drawing = false, hdr = true, inverted = true;
    unsigned width = 0, height = 0, out_width = 0, out_height = 0;
    double rt_ms = 0, rr_ms = 0, total_ms = 0, fps = 0;
    double vram_used = 0, vram_budget = 0, own_vram = 0;
    int gi_step = 0, speed_step = 0, vehicles = 0, lights = 0;
    int mv_x = 1, mv_y = 1, camera_lag = -1, sun = -1;
    float mv_error = -1, near_z = 0;
    unsigned entry_feature = 0;
    uint64_t frames = 0;
};

class Frame {
public:
    static Frame& get();
    void start(const std::wstring& bin64);          // loads settings and the preset
    void device_lost_or_gone(bool gpu_idle);
    void set_queue(ID3D12CommandQueue* q);          // for timestamps
    void present();                                 // once per present, on the present thread
    static ID3D12Resource* on_upscale(const ngx::Call& c) { return get().upscale(c); }

    Preset preset(); void set_preset(const Preset& p, bool save = true);
    Settings settings(); void set_settings(const Settings& s);
    std::vector<std::string> presets(); bool load_preset(const std::string& name, bool save = true);
    Status status();
    void set_roles(const buffers::Roles& r);
    std::string menu_status();                      // for the F3 menu, the inside of a JSON object
    void menu_request(const std::string& json);
    bool wants();   // ray tracing is switched on, whether or not it can draw right now
    void safe_mode(bool on); bool safe() const { return safe_; }
    std::atomic<int> debug_view{0};
    std::wstring folder() const { return folder_; }

private:
    ID3D12Resource* upscale(const ngx::Call& c);
    bool inputs(const ngx::Call& c, FrameInputs& in);
    void learn(const FrameInputs& in);
    void save_calibration();
    void say(const char* state, const std::string& error = "");

    std::wstring folder_;
    std::string menu_seq_;
    std::mutex m_;               // preset, settings, status
    Preset preset_;
    Settings settings_;
    Status status_;
    std::atomic<bool> safe_{false};

    Renderer renderer_;
    ngx::RayReconstruction rr_;
    Governor governor_;
    SpeedGovernor speed_;
    ID3D12Device* device_ = nullptr;
    bool refused_ = false;
    unsigned refused_w_ = 0;
    double retry_at_ = 0;
    int tries_ = 0;
    void refuse(double now);
    IDXGIAdapter3* adapter_ = nullptr;   // for the video memory
    double card_mb_ = 0;
    std::atomic<bool> first_start_{false}, recheck_{false};   // recheck: an untouched preset from before the card was asked
    bool slow_rr_ = false;       // a card on which Ray Reconstruction costs too much
      // no settings yet: the card picks the preset
    void find_card(ID3D12Device* dev);
    std::atomic<uint64_t> presents_{0};
    std::atomic<ID3D12CommandQueue*> queue_{nullptr};
    std::atomic<uint64_t> hz_{0};

    const void* entry_ = nullptr;   // the evaluation BeamRT draws in front of
    double entry_at_ = -1e9, first_present_ = 0;
    uint64_t entry_present_ = 0;
    int switches_ = 0;
    ID3D12Resource *color_ = nullptr, *output_ = nullptr;

    struct Seen { uint64_t frame = ~0ull; unsigned newest = 0, used = 0; float sx = 1, sy = 1; DepthMap map; Camera cam, prev; float az = 0, el = 0; bool sun = false; ID3D12Resource* judged = nullptr; unsigned w = 0, h = 0; };
    Seen seen_[16];
    float sx_ = 1, sy_ = 1;
    int lag_ = 0, lag_votes_[4] = {}, sign_votes_[4] = {}, sun_ = -1;
    bool lag_known_ = false, stored_ = false;
    SunSolver sun_solver_;
    double sun_check_ = 0;
    bool have_prev_ = false, reset_ = true;
    PacketClock clock_;
    int late_ = 0, missed_ = 0;   // packets missing in a row, and since the last line in the log
    double late_from_ = 0, drawn_at_ = -1e9, restart_said_ = -1e9;
    int restarts_ = 0, warm_ = 0;
    float3 sun_was_{};
    float roofed_ = 0;   // slowly, or the light would jump at a tunnel's mouth
    struct Minute { double at = 0, sum = 0, worst = 0, rays = 0, worst_rays = 0, rr = 0, scene = 0, direct = 0, light = 0; int n = 0, hitches = 0; } minute_;
    void note_times(double now, double since, const Renderer::Times& t);
    bool camera_packet(unsigned use, unsigned& newest, ScenePacket& out);
    Camera prev_;
    double last_ = 0, hold_until_ = 0, fps_from_ = 0;
    bool fg_was_ = false;
    int fps_n_ = 0;
    int started_ = 0;
    uint64_t said_memory_ = 0;   // the last amount written to the log
    std::vector<float> wrong_depth_;
};

}  // namespace brt
