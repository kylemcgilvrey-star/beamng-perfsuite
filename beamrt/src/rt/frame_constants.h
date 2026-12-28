// Shared by the shaders and the renderer. Rows of 16 bytes only, so both sides agree on the layout.
#ifdef __cplusplus
#pragma once
#include <cstdint>
namespace brt {
struct f4 { float x, y, z, w; };
struct u4 { uint32_t x, y, z, w; };
#define BRT_F4 f4
#define BRT_U4 u4
#else
#define BRT_F4 float4
#define BRT_U4 uint4
#endif

#define BRT_VEHICLES 8
#define BRT_LIGHTS 16
#define BRT_WHEELS 32
#ifndef BRT_WORLD_SLOTS          // the self-test uses fewer on a software device
#define BRT_WORLD_SLOTS 262144
#endif
#define BRT_VEHICLE_SLOTS 16384
#define BRT_SLOTS (BRT_WORLD_SLOTS + BRT_VEHICLES * BRT_VEHICLE_SLOTS)
#define BRT_SKY 64
#define BRT_PROBE_X 16
#define BRT_PROBE_Y 9
#define BRT_PROBES (BRT_PROBE_X * BRT_PROBE_Y)

struct FrameConstants {
    BRT_U4 size;            // render width, height, frame number, flags
    BRT_U4 bases;           // colour base x, y, depth base x, y
    BRT_U4 mv_info;         // motion base x, y, motion width, height
    BRT_F4 jitter;          // jitter x, y in pixels, motion scale x, y (to pixels, previous - current, y down)
    BRT_F4 depth_map;       // 1/distance = x * depth + y, sky distance, number of wheels
    BRT_F4 cam_pos, cam_right, cam_up, cam_fwd;      // w of right and up: half field of view tangents
    BRT_F4 prev_pos, prev_right, prev_up, prev_fwd;
    BRT_F4 sun;             // direction to the sun, cosine of the angular radius
    BRT_F4 sun_color;       // relative brightness, w: 1 when the direction has been confirmed
    BRT_U4 trace;           // reflection scale, GI scale, GI bounces, mesh step
    BRT_U4 rays;            // GI rays per traced pixel in the open, and where it is dark or closed in; GI scale of the last frame's light, 0 without one; how far off things may be to cast a traced sun shadow, in millimetres
    BRT_F4 ranges;          // reflection, GI, second bounce, sun shadow (metres)
    BRT_F4 strength;        // reflection, GI, max roughness, cache range
    BRT_F4 material;        // paint roughness, world roughness, wetness, 1 when a normal or candidate buffer is bound
    BRT_U4 buffers;         // normal code, albedo present, roughness channel (0 none, 1 to 4), metallic channel
    BRT_U4 counts;          // vehicles, lights, shadow scope, debug view
    BRT_F4 veh_pos[BRT_VEHICLES], veh_x[BRT_VEHICLES], veh_y[BRT_VEHICLES], veh_half[BRT_VEHICLES];
    BRT_F4 wheel_pos[BRT_WHEELS];    // centre in the vehicle's space, radius
    BRT_F4 wheel_axis[BRT_WHEELS];   // axle divided by half the width, vehicle
    BRT_F4 light_pos[BRT_LIGHTS];   // w: range
    BRT_F4 light_dir[BRT_LIGHTS];   // w: cosine of the cone, -1 for a bulb
    BRT_F4 light_col[BRT_LIGHTS];   // w: kind
};

// Ray masks. Six bits for eight vehicles: the last three share one.
#define BRT_MASK_SCREEN 1u
#define BRT_MASK_WORLD 2u
#define BRT_MASK_VEHICLE(i) (4u << ((i) < 5u ? (i) : 5u))

// size.w
#define BRT_F_HDR 1u
#define BRT_F_REFLECT 2u
#define BRT_F_GI 4u
#define BRT_F_SUN 8u
#define BRT_F_LOCAL 16u
#define BRT_F_BOTH_LOBES 32u
#define BRT_F_RESET 64u
#define BRT_F_DENOISED 128u
#define BRT_F_INSIDE 256u    // the camera is in the first vehicle, the player's

// Descriptor slots in the frame's part of the heap.
#define BRT_D_COLOR 0
#define BRT_D_DEPTH 1
#define BRT_D_MOTION 2
#define BRT_D_GNORMAL 3
#define BRT_D_GALBEDO 4
#define BRT_D_GMATERIAL 5
#define BRT_D_DENOISED 6
#define BRT_D_SRV 8          // own textures, read
#define BRT_D_UAV 32         // own textures and buffers, written
#define BRT_DESCRIPTORS 64

// Own resources, in the same order for both ranges.
#define BRT_T_HDR 0          // linear scene colour, w: 1 where there is sky
#define BRT_T_LINEAR 1       // distance along the view axis, metres
#define BRT_T_NORMAL 2       // world normal, linear roughness
#define BRT_T_DIFFUSE 3      // diffuse albedo, linear
#define BRT_T_SPECULAR 4     // EnvBRDFApprox2 specular albedo
#define BRT_T_MASK 5         // 0 scenery, 1 to 8 vehicle, 254 something else that moves, 255 sky
#define BRT_T_MV 6           // motion in pixels, previous - current, y down
#define BRT_T_GI 7           // noisy indirect light at GI resolution, w: distance
#define BRT_T_REFLECT 8      // noisy reflection at reflection resolution, w: hit distance
#define BRT_T_SHADOW 9       // x: visibility of the light that was picked, y: 0 no light, 0.5 something is in its way, 1 nothing is
#define BRT_T_NOISY 10       // what Ray Reconstruction gets
#define BRT_T_REMOVED 11     // what comes out of the game's picture in exchange
#define BRT_T_HITDIST 12
#define BRT_T_SKY 13
#define BRT_T_OUTPUT 14
#define BRT_T_LIGHT_NEW 15   // indirect light averaged over time, at GI resolution, w: distance. Only bounces read it
#define BRT_T_LIGHT_OLD 16   // the same from the last frame
#define BRT_T_FRAY 17       // per 8 x 8 pixels: 1 where leaves, grass or wire break the picture up, 0 on solid things
#define BRT_T_KEEP_NEW 18    // indirect light inside the player's car, gathered over a few frames, w: how many
#define BRT_T_KEEP_OLD 19
#define BRT_T_COUNT 20
#define BRT_B_VERTEX 20
#define BRT_B_INDEX 21
#define BRT_B_KEYS 22
#define BRT_B_GEOM 23
#define BRT_B_LIGHT 24
#define BRT_B_AABB 25
#define BRT_B_PROBE 26
#define BRT_B_COUNT 27

#ifdef __cplusplus
static_assert(sizeof(FrameConstants) % 16 == 0);
}  // namespace brt
#endif
