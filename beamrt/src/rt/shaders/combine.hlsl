// Splits the picture into what stays and what is replaced, and puts the noisy light for Ray Reconstruction together.
#include "common.hlsli"

uint2 pick_pixel(uint2 cell, uint scale, uint salt) {
    if (scale == 1) return cell;
    uint s = seed_of(cell, salt);
    return min(cell * scale + uint2(rnd2(s) * scale), F.size.xy - 1);
}

// Takes one of the four nearest traced pixels, by how alike the surfaces are. Picking keeps the samples independent;
// averaging would hand Ray Reconstruction blurred blotches.
int2 choose(uint2 p, uint scale, uint salt, float dist, float3 n, float rough, inout uint seed) {
    if (scale == 1) return p;
    SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL);
    int2 base = int2(floor((p + 0.5) / scale - 0.5)), last = int2((F.size.xy + scale - 1) / scale) - 1, best = clamp(int2(p / scale), 0, last);
    float total = 0;
    for (int i = 0; i < 4; ++i) {
        int2 c = clamp(base + int2(i & 1, i >> 1), 0, last);
        uint2 q = pick_pixel(c, scale, salt);
        float4 qn = t_BRT_T_NORMAL.Load(int3(q, 0));
        float qd = t_BRT_T_LINEAR.Load(int3(q, 0));
        float2 off = (float2(q) - float2(p)) / scale;
        float w = exp(-dot(off, off)) * pow(saturate(dot(n, qn.xyz)), 16) * exp(-abs(qd - dist) / (0.05 * dist + 0.02)) * exp(-8 * abs(qn.w - rough)) + 1e-6;
        total += w;
        if (rnd(seed) * total < w) best = c;
    }
    return best;
}

[numthreads(8, 8, 1)]
void main(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    SRV2(float4, BRT_T_HDR); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(float4, BRT_T_SPECULAR);
    SRV2(float4, BRT_T_GI); SRV2(float4, BRT_T_REFLECT); SRV2(float2, BRT_T_SHADOW);
    UAV2(float4, BRT_T_NOISY); UAV2(float4, BRT_T_REMOVED); UAV2(float, BRT_T_HITDIST);
    float4 c = t_BRT_T_HDR.Load(int3(p, 0));
    if (c.a > 0.5) { u_BRT_T_NOISY[p] = 0; u_BRT_T_REMOVED[p] = 0; u_BRT_T_HITDIST[p] = SKY_DISTANCE; return; }
    uint seed = seed_of(p, 6);
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    float4 nr = t_BRT_T_NORMAL.Load(int3(p, 0)); float3 n = nr.xyz, v = -normalize(view_ray(pixel_uv(p)));
    float3 diff = t_BRT_T_DIFFUSE.Load(int3(p, 0)).rgb, spec = t_BRT_T_SPECULAR.Load(int3(p, 0)).rgb;

    float3 added = 0, removed = 0, budget = c.rgb;
    float3 ambient = diff * game_ambient(n), gi = game_ambient(n); float hit = SKY_DISTANCE;
    if (flag(BRT_F_GI)) {
        gi = t_BRT_T_GI.Load(int3(choose(p, F.trace.y, 4, w, n, nr.w, seed), 0)).rgb;
        gi = lerp(game_ambient(n), gi, traced_share(w));
        // The game's flat ambient light goes, traced light comes. Out in the open the two cancel; under a car or in a
        // garage the traced one is darker or coloured. This is also the ambient occlusion, so there is no second one.
        float3 out_ = min(ambient * F.strength.y, 0.85 * budget);
        removed += out_; budget -= out_;
        added += diff * gi * F.strength.y;
    }
    if (flag(BRT_F_REFLECT)) {
        float4 r = t_BRT_T_REFLECT.Load(int3(choose(p, F.trace.x, 2, w, n, nr.w, seed), 0));
        float3 d = reflect(-v, n);
        if (r.w < 0) r = float4(gi, SKY_DISTANCE); else hit = r.w;
        // The cube map's share goes in the same way.
        float3 out_ = min(spec * lerp(sky(d), game_ambient(n), saturate(nr.w * 1.5)) * F.strength.x, 0.6 * budget);
        removed += out_; budget -= out_;
        added += spec * r.rgb * F.strength.x;
    }
    float2 shadow = t_BRT_T_SHADOW.Load(int3(p, 0));
    if (shadow.y > 0) {
        // What is left over the ambient light came from lamps and the sun. Where the game already has a shadow nothing
        // is left, so a shadow is never drawn twice.
        float3 direct = max(budget - (flag(BRT_F_GI) ? 0 : ambient), 0);
        removed += direct; added += direct * shadow.x;
    }
    u_BRT_T_NOISY[p] = float4(min(added, 60000), 1); u_BRT_T_REMOVED[p] = float4(removed, 1); u_BRT_T_HITDIST[p] = hit;
}
