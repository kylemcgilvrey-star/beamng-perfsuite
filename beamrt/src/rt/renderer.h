#pragma once
// The ray tracing pass. Records onto a command list it is given and knows nothing about ReShade, NGX or BeamNG, so the
// self-test runs exactly the code the game runs.
#include "../core/conventions.hpp"
#include "../core/preset.hpp"
#include "../core/scene_packet.hpp"
#include "frame_constants.h"
#include <d3d12.h>
#include <functional>
#include <string>
#include <vector>

namespace brt {

struct FrameInputs {
    ID3D12Resource *color = nullptr, *depth = nullptr, *motion = nullptr;
    ID3D12Resource *normal = nullptr, *albedo = nullptr, *material = nullptr;   // only once identified; all readable by compute shaders
    uint32_t width = 0, height = 0;
    uint32_t color_x = 0, color_y = 0, depth_x = 0, depth_y = 0, mv_x = 0, mv_y = 0, mv_width = 0, mv_height = 0;
    float jitter_x = 0, jitter_y = 0;
    float mv_scale_x = 1, mv_scale_y = 1;   // to pixels at render resolution, previous - current, y down
    bool hdr = true, reset = false;   // reset: this picture doesn't follow from the last one
    bool forget = false;              // another place or time of day: what is known of the scenery and the sky goes as well
    DepthMap depth_map;
    float sky_distance = 1e6f;
    Camera cam, prev;
    float3 sun_dir;
    bool sun_ok = false;
    float3 sun_color{1, 1, 1};
    const ScenePacket* scene = nullptr;     // vehicles and lights; may be null
    NormalCode normal_code = NormalCode::none;
    int roughness_channel = 0, metal_channel = 0;
    NormalCode judge = NormalCode::none;    // not none: `normal` is only a candidate and must not be used for shading
    int debug_view = 0;
    float roofed = 0;   // 0 to 1: in a tunnel, where the game's own lamps light everything and its flat ambient light is a small part
    bool own_clean = false;                 // clean the light up here instead of calling `denoise`
};

// What Ray Reconstruction gets. All in NON_PIXEL_SHADER_RESOURCE, except `output` in UNORDERED_ACCESS.
struct DenoiseInputs {
    ID3D12Resource *noisy, *linear_depth, *normal_roughness, *diffuse_albedo, *specular_albedo, *motion, *hit_distance, *output;
    uint32_t width, height;
};

struct ProbeData { std::vector<Sample> samples; std::vector<f4> candidates; std::vector<float> depths; uint64_t frame = 0; };

class Renderer {
public:
    static constexpr int kRing = 8;   // more than any queue of frames the game keeps
    ~Renderer() { release(); }
    bool init(ID3D12Device* device, std::string& error);
    void release();
    bool ready() const { return dev_ != nullptr; }

    // Records everything. `denoise` is called in the middle and returns false when it did nothing; `noisy_ok` says whether
    // the undenoised light may be shown then. Returns the picture for the upscaler, or null when the game's own should be used.
    ID3D12Resource* record(ID3D12GraphicsCommandList* list, const FrameInputs& in, const Preset& preset, int gi_step,
                           const std::function<bool(ID3D12GraphicsCommandList4*, const DenoiseInputs&)>& denoise, bool noisy_ok, std::string& error);

    void rest();                              // instead of record in a frame without ray tracing; after 600 the memory is given back
    bool read_probe(ProbeData& out);          // the newest finished grid, once
    struct Times { double rt = 0, denoise = 0, total = 0, scene = 0, direct = 0, light = 0; };   // rt is the sum of the last three: shapes and structures, shadows and reflections, indirect light
    Times times(uint64_t ticks_per_second);
    uint64_t frame() const { return frame_; }
    uint64_t memory() const { return memory_; }
    uint64_t pictures() const { return pictures_; }   // the part of it that grows with the resolution
    // For the self-test
    ID3D12Resource* texture(int slot) const { return tex_[slot].res; }

private:
    struct Tex { ID3D12Resource* res = nullptr; D3D12_RESOURCE_STATES state{}; DXGI_FORMAT format{}; };
    struct Retired { ID3D12Object* object; uint64_t frame; };

    ID3D12Resource* buffer(uint64_t size, D3D12_HEAP_TYPE heap, D3D12_RESOURCE_FLAGS flags, D3D12_RESOURCE_STATES state, const wchar_t* name);
    bool make_targets(const FrameInputs& in, int mesh_step, std::string& error);
    static constexpr int kStamps = 6;
    void free_targets();
    void retire(ID3D12Object* o);
    void collect(bool all);
    void to(Tex& t, D3D12_RESOURCE_STATES s);
    void flush(ID3D12GraphicsCommandList* l);
    void run(ID3D12GraphicsCommandList* l, int pso, uint32_t x, uint32_t y, uint32_t a = 0, uint32_t b = 0);
    void write_descriptors(const FrameInputs& in);
    bool vehicle_due(uint32_t i, uint32_t fresh) const;
    void build(ID3D12GraphicsCommandList4* l, bool world, uint32_t fresh);
    void stamp(ID3D12GraphicsCommandList* l, int which);
    uint32_t assign_vehicles(const FrameInputs& in, FrameConstants& c);

    ID3D12Device5* dev_ = nullptr;
    ID3D12RootSignature* root_ = nullptr;
    std::vector<ID3D12PipelineState*> pso_;
    ID3D12DescriptorHeap* heap_ = nullptr;
    uint32_t heap_step_ = 0, base_ = 0;
    ID3D12Resource *cb_ = nullptr, *inst_ = nullptr, *readback_ = nullptr, *ts_read_ = nullptr;
    uint8_t *cb_map_ = nullptr, *inst_map_ = nullptr;
    ID3D12QueryHeap* ts_ = nullptr;
    Tex tex_[BRT_B_COUNT];   // the slot of BRT_T_REMOVED stays empty
    ID3D12Resource *blas_mesh_ = nullptr, *blas_world_ = nullptr, *blas_veh_[BRT_VEHICLES] = {}, *tlas_ = nullptr, *scratch_ = nullptr;
    uint64_t scratch_mesh_ = 0, scratch_world_ = 0, scratch_veh_ = 0;
    std::vector<D3D12_RESOURCE_BARRIER> pending_;
    std::vector<Retired> retired_;
    uint32_t w_ = 0, h_ = 0, out_w_ = 0, out_h_ = 0, step_ = 0;
    uint64_t frame_ = 0, probe_seen_ = 0, memory_ = 0, pictures_ = 0, tick_ = 0;   // frame_: recorded ones, tick_: all
    int idle_ = 0;
    bool world_built_ = false, first_ = true;
    uint64_t stamped_ = 0;
    bool light_known_ = false;   // whether the last frame left gathered light
    bool clean_known_ = false;   // and whether the built-in clean-up ran in it
    f4 before_[BRT_VEHICLES] = {};   // where the cars were in the last frame
    bool veh_built_[BRT_VEHICLES] = {};
    int veh_id_[BRT_VEHICLES] = {};
    uint64_t veh_seen_[BRT_VEHICLES] = {};
    FrameConstants constants_{};
};

}  // namespace brt
