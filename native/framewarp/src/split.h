#pragma once
// Frame generation in BeamNG's split screen. The game then draws one offscreen view per player and no main view, so the frame
// generation of Zip's mod has no depth, motion or camera that fits the window. Streamline supports several viewports on one
// back buffer: this hands it one per player, with that view's own depth, motion vectors, camera and place in the window.
// It adds no frame generator: it feeds the one that is already loaded, and does nothing without it.
#include "common.h"
#include "../../common/split_view.hpp"

struct ID3D12GraphicsCommandList;
struct ID3D12CommandQueue;
struct ID3D12Resource;

namespace sl {
struct FrameToken;
struct ViewportHandle;
struct ResourceTag;
struct Constants;
struct DLSSGOptions;
struct DLSSGState;
struct ReflexOptions;
}

namespace r2w::split {

// Streamline's functions, as sl.interposer.dll exports them. Results are sl::Result (0: fine).
struct Api {
    int (*new_token)(sl::FrameToken*& token, const uint32_t* index) = nullptr;
    int (*tag_for_frame)(const sl::FrameToken& frame, const sl::ViewportHandle& viewport, const sl::ResourceTag* tags, uint32_t count, void* list) = nullptr;
    int (*tag)(const sl::ViewportHandle& viewport, const sl::ResourceTag* tags, uint32_t count, void* list) = nullptr;
    int (*constants)(const sl::Constants& values, const sl::FrameToken& frame, const sl::ViewportHandle& viewport) = nullptr;
    int (*options)(const sl::ViewportHandle& viewport, const sl::DLSSGOptions& options) = nullptr;   // past our own hook
    int (*state)(const sl::ViewportHandle& viewport, sl::DLSSGState& state, const sl::DLSSGOptions* options) = nullptr;
    // Only for frames nobody else announces (see own_frame in split.cpp).
    int (*marker)(uint32_t marker, const sl::FrameToken& frame) = nullptr;                          // past our own hook
    int (*sleep)(const sl::FrameToken& frame) = nullptr;
    int (*reflex)(const sl::ReflexOptions& options) = nullptr;
    unsigned max_viewports = 0;  // 0: unknown
};
void set_api(const Api& api);
bool has_api();

void on_packet(const pfs::SplitPacket& packet);  // from the Lua mod
bool active();                                   // the game shows a split screen now
bool own_call();                                 // this thread is inside one of our own Streamline calls
void note_viewport(uint32_t id);                 // the game's mod tags buffers for this viewport

// An upscaler call of the game, right after it ran, on its command list.
struct Upscaled {
    const void* handle = nullptr;
    ID3D12Resource *color = nullptr, *depth = nullptr, *motion = nullptr;
    unsigned color_x = 0, color_y = 0, depth_x = 0, depth_y = 0, motion_x = 0, motion_y = 0;
    unsigned width = 0, height = 0, out_width = 0, out_height = 0;   // of the drawn and of the finished view
    unsigned motion_width = 0, motion_height = 0;
    float scale_x = 1, scale_y = 1, jitter_x = 0, jitter_y = 0;
    bool inverted = true, jittered = false, reset = false;
};
void on_upscaled(ID3D12GraphicsCommandList* list, const Upscaled& call);

// The game is about to present frame `index`, on this thread.
void on_present_start(uint32_t index);
// The game's own mod sets options for its viewport. False: pass the call on unchanged. True: pass on `instead`.
bool on_options(const sl::ViewportHandle& viewport, const sl::DLSSGOptions& options, sl::DLSSGOptions& instead);
// A picture reaches the screen: tells the views apart, now and then.
void on_present(ID3D12CommandQueue* queue, ID3D12Resource* back_buffer);
void reset();  // the device is going away

struct Status {
    bool on = false, feeding = false, works = false;   // works: feeding, and Streamline shows generated pictures without complaint
    int views = 0, pictures = 0, shown = 0;  // shown: pictures per game frame Streamline reports
    std::string state;
};
Status status();
extern double patience;  // stretches the waits before something else is tried; only the test changes it

// For the report: what came by since the split screen began, and the last lines of the log.
enum class Seen { upscaled, present, marker, present_marker, tag, constants, options, other, count };
void seen(Seen what);
std::string facts();

}  // namespace r2w::split
