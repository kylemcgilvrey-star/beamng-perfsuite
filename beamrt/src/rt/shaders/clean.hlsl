// The built-in clean-up, in place of Ray Reconstruction on cards where that takes as long as everything else together.
// It never touches the picture itself, only how the new light differs from the game's: a factor where light falls on a surface, and a
// plain difference where a mirror image lies on it, which isn't a factor on the paint. The textures cancel out of both and stay sharp.
#include "common.hlsli"

static const float NEW_PLACE = 0.5;

struct Change { float3 x; float dist, count; };
uint4 pack_change(Change c) {
    uint3 h = f32tof16(clamp(c.x, -60000, 60000));
    return uint4(h, uint(clamp(c.count, 0, 63)) | uint(saturate((log2(max(c.dist, 0.01)) + 6.7) / 23) * 1023) << 6);
}
Change unpack_change(uint4 p) { Change c; c.x = f16tof32(p.xyz); c.count = p.w & 63; c.dist = exp2((p.w >> 6) / 1023.0 * 23 - 6.7); return c; }

// What both sides of the factor get, so that black surfaces don't make it jump.
float least() { return 1e-5 + 0.01 * luminance(game_ambient(float3(0, 0, 1))); }
// Mirrors on cars and on wet or polished ground: wherever a reflection ray was sent.
bool mirrors(uint2 p) {
    SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE);
    return flag(BRT_F_REFLECT) && (t_BRT_T_NORMAL.Load(int3(p, 0)).w <= F.strength.z || t_BRT_T_DIFFUSE.Load(int3(p, 0)).a > 0.5);
}
float3 change(uint2 p, bool mirror, float e) {
    SRV2(float4, BRT_T_NOISY); SRV2(float4, BRT_T_REMOVED);
    float3 now = t_BRT_T_NOISY.Load(int3(p, 0)).rgb, was = t_BRT_T_REMOVED.Load(int3(p, 0)).rgb;
    return mirror ? now - was : (now + e) / (was + e);
}

// Over time. P.b: 1 when the last frame left something.
[numthreads(8, 8, 1)]
void gather(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    UAV2(uint4, BRT_T_CLEAN_NEW); SRV2(uint, BRT_T_MASK);
    uint mask = t_BRT_T_MASK.Load(int3(p, 0));
    if (mask == 255) { u_BRT_T_CLEAN_NEW[p] = 0; return; }
    SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float2, BRT_T_MV); SRV2(uint4, BRT_T_CLEAN_OLD); SRV2(float4, BRT_T_REMOVED);
    bool mirror = mirrors(p); float e = least();
    Change c; c.dist = t_BRT_T_LINEAR.Load(int3(p, 0)); c.count = 1; c.x = change(p, mirror, e);
    float4 nr = t_BRT_T_NORMAL.Load(int3(p, 0));
    if (t_BRT_T_REMOVED.Load(int3(p, 0)).a > 0.99) { c.count = 16; u_BRT_T_CLEAN_NEW[p] = pack_change(c); return; }   // scenery that needs no cleaning
    // The neighbours say what is possible here now: what was remembered may not lie outside of that.
    float3 sum = c.x, square = c.x * c.x; float n = 1;
    for (int i = 0; i < 9; ++i) {
        int2 q = int2(p) + int2(i % 3, i / 3) - 1;
        if (i == 4 || any(q < 0) || any(q >= int2(F.size.xy)) || t_BRT_T_MASK.Load(int3(q, 0)) != mask || mirrors(q) != mirror) continue;
        if (abs(t_BRT_T_LINEAR.Load(int3(q, 0)) - c.dist) > 0.03 * c.dist + 0.02 || dot(t_BRT_T_NORMAL.Load(int3(q, 0)).xyz, nr.xyz) < 0.9) continue;
        float3 x = change(q, mirror, e);
        sum += x; square += x * x; ++n;
    }
    float3 mean = sum / n, spread = sqrt(max(square / n - mean * mean, 0));
    float3 rel = view_ray(pixel_uv(p)) * c.dist;
    float2 from = float2(p) + t_BRT_T_MV.Load(int3(p, 0));
    float3 old = 0; float have = 0, count = 0;
    if (P.b) {
        float then = mask == 0 ? to_prev_screen(rel).z : c.dist, pixel = 2 * c.dist * F.cam_up.w / F.size.y;
        float slack = 0.03 * c.dist + 0.01 + 3 * pixel / max(abs(dot(nr.xyz, normalize(rel))), 0.05);
        for (uint k = 0; k < 4; ++k) {
            int2 q = int2(floor(from)) + int2(k & 1, k >> 1);
            if (any(q < 0) || any(q >= int2(F.size.xy))) continue;
            float2 f = 1 - abs(from - q);
            Change o = unpack_change(t_BRT_T_CLEAN_OLD.Load(int3(q, 0)));
            float w = f.x * f.y;
            if (o.count < 1 || w < 1e-4 || abs(o.dist - then) > slack) continue;
            old += o.x * w; count += o.count * w; have += w;
        }
    }
    if (have > 0.01) {
        old /= have; count /= have;
        float still = saturate(1 - length(from - p) / 24);
        float most = min(mirror ? lerp(6, 12, still) : 16, max(room(rel, mask) * 2, 2));   // a mirror image doesn't move along with the paint it lies on
        // With few neighbours of its kind, a wire or a rim, their spread says little.
        float3 reach = spread * (mirror ? 1.25 : 2) + (mirror ? 0.02 * abs(mean) : 0.03 * (abs(mean) + 0.1));
        if (n > 3) old = clamp(old, mean - reach, mean + reach);
        c.count = min(count + 1, most);
        c.x = lerp(old, c.x, 1 / c.count);
    } else if (n > 3) c.x = mirror ? lerp(c.x, mean, NEW_PLACE) : mean;
    u_BRT_T_CLEAN_NEW[p] = pack_change(c);
}

// And over the surface around, less the longer a place has been seen. The result has the jitter of the game's own pixels.
[numthreads(8, 8, 1)]
void spread(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    UAV2(float4, BRT_T_REFLECT); SRV2(uint4, BRT_T_CLEAN_NEW); SRV2(float4, BRT_T_REMOVED); SRV2(float4, BRT_T_NOISY); SRV2(uint, BRT_T_MASK);
    SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL);
    float4 was = t_BRT_T_REMOVED.Load(int3(p, 0)); uint mask = t_BRT_T_MASK.Load(int3(p, 0));
    if (mask == 255 || was.a > 0.99) { u_BRT_T_REFLECT[p] = float4(t_BRT_T_NOISY.Load(int3(p, 0)).rgb, 1); return; }
    bool mirror = mirrors(p); float e = least();
    Change own = unpack_change(t_BRT_T_CLEAN_NEW.Load(int3(p, 0)));
    float dist = t_BRT_T_LINEAR.Load(int3(p, 0)); float4 nr = t_BRT_T_NORMAL.Load(int3(p, 0));
    float3 rel = view_ray(pixel_uv(p)) * dist, sum = own.x; float weight = 1;
    float pixel = 2 * dist * F.cam_up.w / F.size.y, calm = saturate((own.count - 1) / 11), bright = luminance(abs(own.x));
    int stride = mirror ? 1 : own.count < 6 ? 2 : 1;
    // A seen edge, of a shadow or in a mirror image, stays one: the more frames stand behind it, the less it takes from what differs.
    float near_ = lerp(mirror ? 0.35 : 0.8, mirror ? 0.06 : 0.12, calm) * (bright + (mirror ? 2 * e : 0.05));
    for (int y = -2; y <= 2; ++y) for (int x = -2; x <= 2; ++x) {
        int2 q = int2(p) + int2(x, y) * stride;
        if ((x == 0 && y == 0) || abs(x) + abs(y) == 4 || any(q < 0) || any(q >= int2(F.size.xy)) || t_BRT_T_MASK.Load(int3(q, 0)) != mask || mirrors(q) != mirror) continue;
        float4 m = t_BRT_T_NORMAL.Load(int3(q, 0));
        float3 to = view_ray(pixel_uv(q)) * t_BRT_T_LINEAR.Load(int3(q, 0)) - rel;
        float bent = saturate(dot(m.xyz, nr.xyz)); bent *= bent; bent *= bent; bent *= bent; if (mirror) { bent *= bent; bent *= bent; bent *= bent; }
        float w = bent * saturate(2 - abs(dot(to, nr.xyz)) / (pixel * stride + 0.002 + 0.002 * dist)) * exp(-0.3 * (x * x + y * y));
        if (w < 1e-3) continue;
        Change c = unpack_change(t_BRT_T_CLEAN_NEW.Load(int3(q, 0)));
        w *= exp(-luminance(abs(c.x - own.x)) / near_) * (c.count + 0.5) / (own.count + 0.5);
        sum += c.x * w; weight += w;
    }
    sum /= weight;
    u_BRT_T_REFLECT[p] = float4(max(mirror ? was.rgb + sum : sum * (was.rgb + e) - e, 0), 1);
}
