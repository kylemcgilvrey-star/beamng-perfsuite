#include "../frame_constants.h"

ConstantBuffer<FrameConstants> F : register(b0);
struct Push { uint heap; uint a, b, c; };
ConstantBuffer<Push> P : register(b1);
RaytracingAccelerationStructure Scene : register(t0);
SamplerState Linear : register(s0);

#define SRV2(type, slot) Texture2D<type> t_##slot = ResourceDescriptorHeap[P.heap + BRT_D_SRV + slot]
#define UAV2(type, slot) RWTexture2D<type> u_##slot = ResourceDescriptorHeap[P.heap + BRT_D_UAV + slot]
#define GAME(type, slot) Texture2D<type> g_##slot = ResourceDescriptorHeap[P.heap + slot]
#define UBUF(type, slot) RWStructuredBuffer<type> b_##slot = ResourceDescriptorHeap[P.heap + BRT_D_UAV + slot]

static const float PI = 3.14159265;
static const float SKY_DISTANCE = 65504.0;

bool flag(uint f) { return (F.size.w & f) != 0; }
float luminance(float3 c) { return dot(c, float3(0.2126, 0.7152, 0.0722)); }

// Ray Reconstruction wants samples without any pattern across the screen or over time, so this is a plain good hash.
uint pcg(inout uint s) { s = s * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28) + 4)) ^ s) * 277803737u; return (w >> 22) ^ w; }
uint seed_of(uint2 p, uint salt) { uint s = p.x + p.y * 16381u + F.size.z * 0x9E3779B9u + salt * 0x85EBCA6Bu; pcg(s); s ^= p.y * 0xC2B2AE35u; pcg(s); return s; }
float rnd(inout uint s) { return (pcg(s) >> 8) * (1.0 / 16777216.0); }
float2 rnd2(inout uint s) { float a = rnd(s); return float2(a, rnd(s)); }

void basis(float3 n, out float3 t, out float3 b) {
    float s = n.z >= 0 ? 1.0 : -1.0, a = -1.0 / (s + n.z), c = n.x * n.y * a;
    t = float3(1 + s * n.x * n.x * a, s * c, -s * n.x);
    b = float3(c, s + n.y * n.y * a, -n.y);
}
float3 cosine_dir(float3 n, float2 r) {
    float3 t, b; basis(n, t, b);
    float q = sqrt(r.x), a = 2 * PI * r.y;
    return normalize(t * (q * cos(a)) + b * (q * sin(a)) + n * sqrt(max(0, 1 - r.x)));
}
float3 cone_dir(float3 d, float cos_max, float2 r) {
    float3 t, b; basis(d, t, b);
    float c = lerp(1, cos_max, r.x), s = sqrt(max(0, 1 - c * c)), a = 2 * PI * r.y;
    return normalize(t * (s * cos(a)) + b * (s * sin(a)) + d * c);
}
// Visible GGX normals (Heitz 2018); returns the half vector.
float3 ggx_half(float3 n, float3 v, float alpha, float2 r) {
    float3 t, b; basis(n, t, b);
    float3 ve = float3(dot(v, t), dot(v, b), dot(v, n));
    float3 vh = normalize(float3(alpha * ve.x, alpha * ve.y, ve.z));
    float l = dot(vh.xy, vh.xy);
    float3 t1 = l > 0 ? float3(-vh.y, vh.x, 0) / sqrt(l) : float3(1, 0, 0), t2 = cross(vh, t1);
    float q = sqrt(r.x), a = 2 * PI * r.y, p1 = q * cos(a), p2 = q * sin(a), s = 0.5 * (1 + vh.z);
    p2 = (1 - s) * sqrt(max(0, 1 - p1 * p1)) + s * p2;
    float3 nh = p1 * t1 + p2 * t2 + sqrt(max(0, 1 - p1 * p1 - p2 * p2)) * vh;
    nh = normalize(float3(alpha * nh.x, alpha * nh.y, max(1e-6, nh.z)));
    return t * nh.x + b * nh.y + n * nh.z;
}

// The average specular reflectivity Ray Reconstruction asks for. DLSS-RR integration guide, appendix. alpha = roughness squared.
float3 EnvBRDFApprox2(float3 f0, float alpha, float NoV) {
    NoV = abs(NoV);
    float4 X = float4(1, NoV, NoV * NoV, NoV * NoV * NoV);
    float4 Y = float4(1, alpha, alpha * alpha, alpha * alpha * alpha);
    float2x2 M1 = float2x2(0.99044, -1.28514, 1.29678, -0.755907);
    float3x3 M2 = float3x3(1, 2.92338, 59.4188, 20.3225, -27.0302, 222.592, 121.563, 626.13, 316.627);
    float2x2 M3 = float2x2(0.0365463, 3.32707, 9.0632, -9.04756);
    float3x3 M4 = float3x3(1, 3.59685, -1.36772, 9.04401, -16.3174, 9.22949, 5.56589, 19.7886, -20.2123);
    float bias = dot(mul(M1, X.xy), Y.xy) * rcp(dot(mul(M2, X.xyw), Y.xyw));
    float scale = dot(mul(M3, X.xy), Y.xy) * rcp(dot(mul(M4, X.xzw), Y.xyw));
    bias *= saturate(f0.g * 50);
    return mad(f0, max(0, scale), max(0, bias));
}

float2 oct(float3 n) { n /= abs(n.x) + abs(n.y) + abs(n.z); return n.z >= 0 ? n.xy : (1 - abs(n.yx)) * select(n.xy >= 0, 1.0, -1.0); }
float3 unoct(float2 e) { float3 n = float3(e, 1 - abs(e.x) - abs(e.y)); float t = saturate(-n.z); n.xy += select(n.xy >= 0, -t, t); return normalize(n); }
uint pack_oct(float3 n) { uint2 q = uint2(round((oct(n) * 0.5 + 0.5) * 65535)); return q.x | (q.y << 16); }
float3 unpack_oct(uint p) { return unoct(float2(p & 0xffff, p >> 16) / 65535.0 * 2 - 1); }

// ---- the camera. Ray space is world axes with the camera at the origin, so far away maps keep their precision.
// A picture with jitter j shows at pixel p what the unjittered one shows at p - j.
float2 pixel_uv(uint2 p) { return (float2(p) + 0.5 - F.jitter.xy) / float2(F.size.xy); }
float3 view_ray(float2 uv) { return F.cam_fwd.xyz + F.cam_right.xyz * ((2 * uv.x - 1) * F.cam_right.w) + F.cam_up.xyz * ((1 - 2 * uv.y) * F.cam_up.w); }
float3 to_screen(float3 rel) {   // uv, distance along the view axis
    float w = dot(rel, F.cam_fwd.xyz);
    float iw = 1 / max(w, 1e-4);
    return float3(0.5 + 0.5 * dot(rel, F.cam_right.xyz) * iw / F.cam_right.w, 0.5 - 0.5 * dot(rel, F.cam_up.xyz) * iw / F.cam_up.w, w);
}
float3 to_prev_screen(float3 rel) {
    float3 d = rel + F.cam_pos.xyz - F.prev_pos.xyz;
    float w = dot(d, F.prev_fwd.xyz), iw = 1 / max(w, 1e-4);
    return float3(0.5 + 0.5 * dot(d, F.prev_right.xyz) * iw / F.prev_right.w, 0.5 - 0.5 * dot(d, F.prev_up.xyz) * iw / F.prev_up.w, w);
}

// ---- colour. Without an HDR buffer the display curve is undone with sRGB and a capped inverse Reinhard. The game's real
// curve isn't known, so bright areas come out too dim in that case; the way back is exact, so untouched pixels stay as they were.
float3 to_linear(float3 c) {
    if (flag(BRT_F_HDR)) return max(0, c);
    c = saturate(c);
    c = select(c <= 0.04045, c / 12.92, pow((c + 0.055) / 1.055, 2.4));
    return c / max(1 - 0.96 * c, 1e-3);
}
float3 from_linear(float3 c) {
    if (flag(BRT_F_HDR)) return c;
    c = max(0, c); c = c / (1 + 0.96 * c);
    return select(c <= 0.0031308, c * 12.92, 1.055 * pow(c, 1 / 2.4) - 0.055);
}

// The game's picture, linear.
float3 scene(uint2 p) { GAME(float4, BRT_D_COLOR); return to_linear(g_BRT_D_COLOR.Load(int3(p + F.bases.xy, 0)).rgb); }
bool is_sky(uint2 p) { SRV2(uint, BRT_T_MASK); return t_BRT_T_MASK.Load(int3(p, 0)) == 255; }

// ---- the sky, collected from the sky pixels seen so far. One extra row holds the average; w says how well a direction is known, and the colour is multiplied by it.
float3 sky(float3 d) {
    SRV2(float4, BRT_T_SKY);
    float4 s = t_BRT_T_SKY.SampleLevel(Linear, clamp((oct(d) * 0.5 + 0.5) * BRT_SKY, 0.5, BRT_SKY - 0.5) / float2(BRT_SKY, BRT_SKY + 1), 0);
    float4 mean = t_BRT_T_SKY.Load(int3(0, BRT_SKY, 0));
    float3 below = mean.rgb * 0.35;   // a direction never seen, below the horizon: ground lit by that sky
    float3 guess = lerp(below, mean.rgb, smoothstep(-0.1, 0.1, d.z));
    return guess * saturate(1 - s.a) + s.rgb;
}
// What the game's own ambient light and cube map are taken to be: the sky without anything in front of it.
float3 game_ambient(float3 n) {
    SRV2(float4, BRT_T_SKY);
    float3 mean = t_BRT_T_SKY.Load(int3(0, BRT_SKY, 0)).rgb;
    return mean * lerp(0.35, 1, 0.5 + 0.5 * n.z);
}

// How much of the indirect light is traced at a distance. Far off, a pixel covers metres and the screen mesh is too
// coarse to tell a slope from its own bumps, so the game's light stays there, and no rays are spent on it. The change is
// slow, or a ring of it would be seen moving along with the camera.
float traced_share(float dist) { return 1 - smoothstep(0.8, 1.6, dist / F.ranges.y); }

// Foliage around this place of the picture, 0 to 1, from the tiles of the fray pass.
// x: single pixels stand apart; y: a bush, broad leaves too.
float2 leaves_at(float2 uv) {
    SRV2(float2, BRT_T_FRAY);
    float2 q = saturate(uv) * F.size.xy / 8 - 0.5, f = frac(q);
    int2 a = int2(floor(q)), last = int2((F.size.xy + 7) / 8) - 1;
    return lerp(lerp(t_BRT_T_FRAY.Load(int3(clamp(a, 0, last), 0)), t_BRT_T_FRAY.Load(int3(clamp(a + int2(1, 0), 0, last), 0)), f.x),
                lerp(t_BRT_T_FRAY.Load(int3(clamp(a + int2(0, 1), 0, last), 0)), t_BRT_T_FRAY.Load(int3(clamp(a + 1, 0, last), 0)), f.x), f.y);
}
float fray_at(float2 uv) { return leaves_at(uv).x; }
float frayed(float2 uv) {   // not on cars
    SRV2(uint, BRT_T_MASK);
    uint m = t_BRT_T_MASK.Load(int3(min(uint2(saturate(uv) * F.size.xy), F.size.xy - 1), 0));
    return m >= 1 && m <= BRT_VEHICLES ? 0 : fray_at(uv);
}
// Where single pixels can't hold light of their own, 0 to 1: among leaves the next frame shows another leaf there, and far away one pixel
// covers metres of trees and rocks. The light of such places comes from soften.hlsl, and their texture stays the game's.
// A wall or a trunk behind some grass is solid all the same: its depth goes on evenly. So is a road far away; trees on
// a hill there differ from each other by less than leaves close by, so the test gets stricter with the distance.
// The steps are 6 cm close by, or a broad leaf would pass for a wall. Each of eight directions counts for itself: at the foot of a wall the road goes on evenly to one side only.
#define SOLID(inverse, p) { float here = inverse(p); uint even = 0; int step_ = clamp(int(0.03 * F.size.y * here / F.cam_up.w), 2, 10); for (uint i_ = 0; i_ < 9; ++i_) { int2 o_ = step_ * (int2(i_ % 3, i_ / 3) - 1); \
    if (i_ != 4) even += abs(inverse(p + 2 * o_) + here - 2 * inverse(p + o_)) < max(0.012 * min(1, 40 * here), 0.002) * here ? 1 : 0; } solid = saturate((even - 2.0) / 2); }
float inv_linear(int2 p) { SRV2(float, BRT_T_LINEAR); return 1 / t_BRT_T_LINEAR.Load(int3(clamp(p, 0, int2(F.size.xy) - 1), 0)); }
float softness(uint2 p, float dist, uint mask) {
    if (mask >= 1 && mask <= BRT_VEHICLES) return 0;
    float far_ = smoothstep(60, 140, dist), solid = 0; float2 leaves = leaves_at((p + 0.5) / float2(F.size.xy));
    float loose = max(leaves.x, leaves.y);
    if (max(far_, loose) <= 0) return 0;
    SOLID(inv_linear, int2(p))
    return max(max(far_, loose) * (1 - solid), leaves.y * (1 - far_));
}

// ---- the persistent cache of surfaces seen before
struct Geom { float3 pos; uint normal; };
struct Lit { uint2 rgb_radius; uint stamp; uint albedo; uint2 incoming; };   // stamp: frame last seen + 1, 0 when empty
uint2 pack_rgbr(float3 c, float r) { uint4 h = f32tof16(float4(min(c, 60000), r)); return uint2(h.x | (h.y << 16), h.z | (h.w << 16)); }
float4 unpack_rgbr(uint2 p) { return f16tof32(uint4(p.x & 0xffff, p.x >> 16, p.y & 0xffff, p.y >> 16)); }

// The indirect light a pixel has gathered: the light, the distance along the view axis it belongs to, how many samples it holds
// (0: borrowed from a neighbour), and how far away the things around it are (the harmonic mean, so close ones count most).
struct Kept { float3 light; float dist, count, open; };
// Light with nine bits per colour and one exponent. Rounded at random, or a slow average would get stuck between two steps.
uint4 pack_kept(Kept k, float dither) {
    float m = max(max(k.light.r, max(k.light.g, k.light.b)), 1e-4);
    int e = clamp(int(floor(log2(m))) + 1, -15, 16);
    uint3 q = min(uint3(k.light * exp2(9.0 - e) + dither), 511);
    uint v = q.r | q.g << 9 | q.b << 18 | uint(e + 15) << 27;
    return uint4(v & 0xffff, v >> 16, f32tof16(k.dist), uint(min(k.count, 63)) | uint(saturate((log2(max(k.open, 0.01)) + 6.7) / 16) * 1023) << 6);
}
Kept unpack_kept(uint4 p) {
    uint v = p.x | p.y << 16;
    Kept k;
    k.light = float3(v & 511, v >> 9 & 511, v >> 18 & 511) * exp2(float(v >> 27) - 24);
    k.dist = f16tof32(p.z); k.count = p.w & 63; k.open = exp2((p.w >> 6) / 1023.0 * 16 - 6.7);
    return k;
}

// The indirect light that fell on a pixel in the last frame, averaged over time. False where that place wasn't seen.
bool remembered(uint2 p, float dist, out float3 light) {
    light = 0;
    if (!F.rays.z) return false;
    SRV2(uint4, BRT_T_LIGHT_OLD); SRV2(float2, BRT_T_MV);
    float2 q = float2(p) + 0.5 + t_BRT_T_MV.Load(int3(p, 0));
    if (any(q < 0) || any(q >= float2(F.size.xy))) return false;
    Kept k = unpack_kept(t_BRT_T_LIGHT_OLD.Load(int3(q, 0)));
    if (k.dist <= 0 || abs(k.dist - dist) > 0.1 * dist + 0.3) return false;
    light = k.light;
    return true;
}

uint pack_rgb8(float3 c) { uint3 q = uint3(round(saturate(sqrt(c)) * 255)); return q.x | (q.y << 8) | (q.z << 16); }
float3 unpack_rgb8(uint p) { float3 c = float3(p & 255, (p >> 8) & 255, (p >> 16) & 255) / 255.0; return c * c; }

// Vehicles keep their surfels in their own space, so they move with the car.
float3 veh_z(uint i) { return cross(F.veh_x[i].xyz, F.veh_y[i].xyz); }
float3 to_vehicle(uint i, float3 rel) { float3 d = rel + F.cam_pos.xyz - F.veh_pos[i].xyz; return float3(dot(d, F.veh_x[i].xyz), dot(d, F.veh_y[i].xyz), dot(d, veh_z(i))); }
// Inside the car the camera is in. Everything is close by there, and light only comes in through the windows.
bool in_cabin(float3 rel) { return flag(BRT_F_INSIDE) && all(abs(to_vehicle(0, rel)) <= F.veh_half[0].xyz) && dot(rel, rel) < 9; }
float3 veh_dir_in(uint i, float3 v) { return float3(dot(v, F.veh_x[i].xyz), dot(v, F.veh_y[i].xyz), dot(v, veh_z(i))); }
float3 veh_dir_out(uint i, float3 v) { return F.veh_x[i].xyz * v.x + F.veh_y[i].xyz * v.y + veh_z(i) * v.z; }

// The scenery close to a moving car: its shade goes along with the car, and so does what was gathered there. At speed hardly a sample could be
// kept otherwise, and the car drove in a cloud of noise. Gives how far that is since the last frame, 0 elsewhere.
float3 carried(float3 rel, uint mask) {
    if (mask == 0) for (uint i = 0; i < F.counts.x; ++i) {
        float moved = F.veh_pos[i].w;
        if (F.veh_half[i].w == 0 || moved < 0.03 || moved > 3) continue;
        if (all(abs(to_vehicle(i, rel)) < F.veh_half[i].xyz + 1.5 + moved)) return F.veh_move[i].xyz;
    }
    return 0;
}
// Where a pixel's light was in the last frame, in pixels, and how far away.
float2 was_at(uint2 p, float3 rel, uint mask, float2 mv, out float then) {
    float3 move = carried(rel, mask), q = to_prev_screen(rel - move);
    then = mask == 0 ? q.z : dot(rel, F.cam_fwd.xyz);
    return any(move != 0) ? float2(p) + (q.xy - pixel_uv(p)) * F.size.xy : float2(p) + mv;
}

// How many samples a pixel may hold. Few where the light changes: on the road, a passing car takes its shade along. Below 2 the whole
// cell takes this frame's light, or a pixel would show for three more frames that the car was there.
float room(float3 rel, uint mask) {
    float most = F.rays.z, turns = F.trace.y * F.trace.y;
    if (mask == 254) return min(most, 4);
    for (uint i = 0; i < F.counts.x; ++i) {
        if (F.veh_half[i].w == 0) continue;
        float moved = max(F.veh_pos[i].w * turns, 1e-3);
        if (mask == i + 1) { most = min(most, max(4 / moved, 6)); continue; }
        float3 q = abs(to_vehicle(i, rel)) - F.veh_half[i].xyz;
        // Carried along, or right behind where that ends: a few. With the light from farther off it is the surroundings that go by.
        float step_ = F.veh_pos[i].w;
        if (step_ > 3) { if (all(q < 1.5 + 2 * moved)) most = min(most, max(1 / moved, 1)); }
        else if (step_ >= 0.03 && all(q < 1.5 + 2 * step_)) most = min(most, max(4 / step_, 8));
    }
    return most;
}
