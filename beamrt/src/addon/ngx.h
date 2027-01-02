#pragma once
// The game's upscaler goes through NVIDIA's NGX core in the driver (_nvngx.dll), whoever set it up. BeamRT stands in front
// of the evaluation: it adds its light to the colour input and lets the user's own upscaler carry on with that.
// Ray Reconstruction runs on the same NGX core, through the original functions, so nothing behind BeamRT mistakes it for
// the game's upscaler.
#include "../rt/renderer.h"
#include <cstdint>
#include <string>

struct NVSDK_NGX_Parameter;
struct NVSDK_NGX_Handle;

namespace brt::ngx {

struct Call {
    ID3D12GraphicsCommandList* list = nullptr;
    const void* handle = nullptr;
    const NVSDK_NGX_Parameter* params = nullptr;
    int feature = -1, flags = -1;                 // -1: created before the hook was there
    unsigned width = 0, height = 0, out_width = 0, out_height = 0;
    ID3D12Resource *color = nullptr, *depth = nullptr, *motion = nullptr;
    unsigned get(const char* name, unsigned fallback) const;
    int geti(const char* name, int fallback) const;
    float getf(const char* name, float fallback) const;
};

// Returns the texture that takes the place of `call.color` for this evaluation, in NON_PIXEL_SHADER_RESOURCE, or null.
using Handler = ID3D12Resource* (*)(const Call& call);

void set_handler(Handler h);
bool poll();         // hooks NGX once it is loaded; true when hooked
void shutdown();
bool hooked();
std::string order(); // who else sits on the same functions, for the log and the overlay
bool failed();       // the game's DLSS can't be reached
bool behind_warp();  // a FrameWarp build got there first and would take Ray Reconstruction for the game's camera
double fg_seen();    // time of the last DLSS frame generation evaluation, 0 never

// Which model the game's DLSS upscaler starts with. DLSS 5's neural pass is another feature that runs after it, so both work
// together. The model is chosen when the upscaler is created: a change waits until the game creates it again.
enum class DlssModel { automatic, dlss45, m, l, k };   // dlss45: M, and L for Ultra Performance, as NVIDIA recommends
void set_model(DlssModel m);
struct Upscaler { int asked = -1; std::string version; bool old = false; };   // asked: -1 when it was created before the hook was there
Upscaler upscaler();

class RayReconstruction {
public:
    // Records the denoiser. False when it isn't available; `status` then says why.
    bool evaluate(ID3D12GraphicsCommandList* list, const DenoiseInputs& in, float jitter_x, float jitter_y, bool reset, bool depth_inverted,
                  const Camera& cam, float near_z, float frame_ms);
    void frame();      // once per frame: lets go of old features when the GPU is done with them
    void release();
    void retry() { failed_w_ = failed_h_ = 0; }
    bool working() const { return handle_ != nullptr; }
    bool gave_up(uint32_t w, uint32_t h) const { return w == failed_w_ && h == failed_h_; }
    std::string status = "Not started";

private:
    struct Old { NVSDK_NGX_Handle* handle; int frames; };
    NVSDK_NGX_Parameter* params_ = nullptr;
    NVSDK_NGX_Handle* handle_ = nullptr;
    std::vector<Old> old_;
    uint32_t w_ = 0, h_ = 0, failed_w_ = 0, failed_h_ = 0;
    int inverted_ = -1;
    float world_to_view_[16]{}, view_to_clip_[16]{};
};

}  // namespace brt::ngx
