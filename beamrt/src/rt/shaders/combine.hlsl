// Splits the picture into what stays and what is replaced, and puts the noisy light for Ray Reconstruction together.
#include "common.hlsli"

uint2 pick_pixel(uint2 cell, uint scale, uint salt) {
    if (scale == 1) return cell;
    uint s = seed_of(cell, salt);
    return min(cell * scale + uint2(rnd2(s) * scale), F.size.xy - 1);
}

// Takes one of the four nearest traced pixels, by how alike the surfaces are. Picking keeps the samples independent;
// averaging would hand Ray Reconstruction blurred blotches.
// The built-in clean-up has no use for independent samples. It gets that average: a picture at half the resolution then only is softer.
float4 blend(uint2 p, uint scale, uint salt, float dist, float3 n, float rough) {
    SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_REFLECT);
    int2 base = int2(floor((p + 0.5) / scale - 0.5)), last = int2((F.size.xy + scale - 1) / scale) - 1;
    float3 sum = 0; float total = 0, away = 0, best = 0; float4 none = float4(0, 0, 0, -1);
    for (int i = 0; i < 4; ++i) {
        int2 c = clamp(base + int2(i & 1, i >> 1), 0, last);
        float4 r = t_BRT_T_REFLECT.Load(int3(c, 0));
        if (r.w < 0) continue;
        uint2 q = pick_pixel(c, scale, salt);
        float4 qn = t_BRT_T_NORMAL.Load(int3(q, 0));
        float2 off = (float2(q) - float2(p)) / scale;
        float w = exp(-dot(off, off)) * (pow(saturate(dot(n, qn.xyz)), 16) * exp(-abs(t_BRT_T_LINEAR.Load(int3(q, 0)) - dist) / (0.05 * dist + 0.02)) * exp(-8 * abs(qn.w - rough)) + 1e-4);
        sum += r.rgb * w; total += w;
        if (w > best) { best = w; away = r.w; }
    }
    return total > 0 ? float4(sum / total, away) : none;
}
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

// The light around a pixel: its own and what eight places near it on the same surface have gathered, picked anew at random every frame.
// NVIDIA's guide asks for as little noise as possible in what Ray Reconstruction gets, and names reuse like this for it. How far away
// they may lie follows from what is around: next to a wall or a tyre millimetres to centimetres, so contact shadows stay sharp, in the open further.
float3 gathered(uint2 p, float dist, float3 n, uint mask, float3 around, float trust, inout uint seed, out float samples) {
    SRV2(uint4, BRT_T_LIGHT_NEW); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(uint, BRT_T_MASK);
    Kept own = unpack_kept(t_BRT_T_LIGHT_NEW.Load(int3(p, 0)));
    float3 rel = view_ray(pixel_uv(p)) * dist, t, b; basis(n, t, b);
    float pixel = 2 * dist * F.cam_up.w / F.size.y, reach = clamp(0.4 * own.open, (own.count < 4 ? 3 : 1.5) * pixel, 24 * pixel);
    float weight = own.count + 0.05; float3 sum = own.light * weight;
    float turn = rnd(seed) * 6.2831853;
    for (uint i = 0; i < 8; ++i) {
        float r = sqrt((i + rnd(seed)) / 8), a = turn + i * 2.399963;
        float3 q = to_screen(rel + (t * cos(a) + b * sin(a)) * r * reach);
        q.xy = q.xy * F.size.xy + F.jitter.xy;
        if (q.z < 0.02 || any(q.xy < 0) || any(q.xy >= float2(F.size.xy))) continue;
        int3 at = int3(q.xy, 0);
        if (t_BRT_T_MASK.Load(at) != mask || all(at.xy == int2(p))) continue;
        float d = t_BRT_T_LINEAR.Load(at);
        float3 there = view_ray(pixel_uv(at.xy)) * d - rel;
        float bent = saturate(dot(t_BRT_T_NORMAL.Load(at).xyz, n)); bent *= bent; bent *= bent; bent *= bent;
        Kept k = unpack_kept(t_BRT_T_LIGHT_NEW.Load(at));
        // Off the surface's plane by more than the picture's own accuracy: something else.
        float w = (k.count + 0.05) * bent * exp(-r * r) * saturate(2 - abs(dot(there, n)) / (0.1 * reach + pixel + 0.002));
        sum += k.light * w; weight += w;
    }
    // Who finds nobody of its kind nearby, a wire or the rim of something, leans on the light of the whole surroundings.
    weight += trust;
    samples = weight * smoothstep(0.1, 0.4, own.open);   // under a car few rays find any light: that stays noisy for longer
    return (sum + around * trust) / weight;
}

// The light of the surroundings from soften.hlsl, between the tiles as smooth as a spline.
float3 surroundings(uint2 p, float dist, float3 n, out float known) {
    SRV2(uint4, BRT_T_SOFT_NEW);
    int2 tiles = int2((F.size.xy + 7) / 8), mid = int2(p / 8);
    float2 f = (float2(p) + 0.5) / 8 - mid - 0.5;   // -0.5 to 0.5
    float3 sum = 0; float weight = 0; known = 0;
    for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) {
        int2 t = mid + int2(x, y);
        if (any(t < 0) || any(t >= tiles)) continue;
        float2 d = abs(float2(x, y) - f), s = select(d < 0.5, 0.75 - d * d, 0.5 * (1.5 - d) * (1.5 - d));
        for (uint l = 0; l < 2; ++l) {
            Kept k = unpack_kept(t_BRT_T_SOFT_NEW.Load(int3(t + int2(l * tiles.x, 0), 0)));
            if (k.dist <= 0) continue;
            float away = log2(k.dist / dist) * 3, w = s.x * s.y * (exp(-away * away) + 1e-3) * (k.count + 0.1);
            sum += k.light * w; weight += w;
        }
    }
    known = weight > 0 ? 1 : 0;
    return weight > 0 ? game_ambient(n) * sum / weight : 0;
}

[numthreads(8, 8, 1)]
void main(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(float4, BRT_T_SPECULAR); SRV2(uint, BRT_T_MASK);
    SRV2(float4, BRT_T_REFLECT); SRV2(float2, BRT_T_SHADOW);
    UAV2(float4, BRT_T_NOISY); UAV2(float4, BRT_T_REMOVED); UAV2(float, BRT_T_HITDIST);
    uint mask = t_BRT_T_MASK.Load(int3(p, 0));
    if (mask == 255) { u_BRT_T_NOISY[p] = 0; u_BRT_T_REMOVED[p] = 0; u_BRT_T_HITDIST[p] = SKY_DISTANCE; return; }
    uint seed = seed_of(p, 6);
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    float4 nr = t_BRT_T_NORMAL.Load(int3(p, 0)); float3 n = nr.xyz, v = -normalize(view_ray(pixel_uv(p)));
    float4 dc = t_BRT_T_DIFFUSE.Load(int3(p, 0)); float3 diff = dc.rgb, spec = t_BRT_T_SPECULAR.Load(int3(p, 0)).rgb;

    float3 added = 0, removed = 0, budget = scene(p);
    float3 ambient = diff * game_ambient(n), gi = game_ambient(n); float hit = SKY_DISTANCE;
    float soft = softness(p, w, mask), steady = 0;   // steady: this light needs no cleaning up
    if (flag(BRT_F_GI)) {
        float known = 0; float3 around = 0;
        if (mask == 0 || mask == 254) around = surroundings(p, w, n, known);
        if (known == 0) soft = 0;
        float calm = saturate(room(view_ray(pixel_uv(p)) * w, mask) / 8);   // next to a moving car every place has its own light
        float samples = 0;
        float3 near_ = soft < 1 ? gathered(p, w, n, mask, around, known * (2 * calm * calm + 40 * soft), seed, samples) : around;
        if (mask == 0) steady = calm * smoothstep(10, 40, samples);
        gi = lerp(game_ambient(n), lerp(near_, around, soft), traced_share(w));
        // Leaves let light through and throw it on to each other, which rays against solid discs don't find. Without it a wood in the sun went nearly black.
        gi += game_ambient(n) * soft * max(0.65 - luminance(gi) / max(luminance(game_ambient(n)), 1e-5), 0);
        // The game's cabin is already darker than the open, and of the surfaces behind the camera hardly anything is known: they
        // count as nearly black. With the traced light alone it all sank into the dark, and its surfaces with it.
        if (in_cabin(view_ray(pixel_uv(p)) * w)) gi = lerp(gi, game_ambient(n), 0.4);
        // The game's flat ambient light goes, traced light comes. Out in the open the two cancel; under a car or in a
        // garage the traced one is darker or coloured. This is also the ambient occlusion, so there is no second one.
        float3 out_ = min(ambient * F.strength.y, 0.85 * budget);
        removed += out_; budget -= out_;
        added += diff * gi * F.strength.y;
    }
    if (flag(BRT_F_REFLECT)) {
        float4 r;
        if (!flag(BRT_F_OWN) || F.trace.x == 1) r = t_BRT_T_REFLECT.Load(int3(choose(p, F.trace.x, 2, w, n, nr.w, seed), 0));
        else if (nr.w <= F.strength.z || dc.a > 0.5) r = blend(p, F.trace.x, 2, w, n, nr.w);
        else r = float4(0, 0, 0, -1);
        float3 d = reflect(-v, n), flat_ = game_ambient(n);
        // Without a ray: what the sky and the ground would show there, as much of it as the light around lets through.
        float3 through = gi / max(flat_, 1e-5);
        if (r.w >= 0) soft = steady = 0;   // a mirror image has to be cleaned up
        if (r.w < 0) r = float4(lerp(sky(d), flat_, saturate(nr.w * 1.5)) * through, SKY_DISTANCE);
        else {
            hit = r.w;
            if (dc.a > 0.5 && !flag(BRT_F_BOTH_LOBES)) {   // the paint under a clear coat
                float top = saturate(EnvBRDFApprox2(0.04, nr.w * nr.w, dot(n, v)).g / max(spec.g, 1e-4));
                r.rgb = lerp(lerp(sky(d), flat_, 0.6) * through, r.rgb, top);
            }
        }
        // The cube map's share goes in the same way.
        float3 out_ = min(spec * lerp(sky(d), flat_, saturate(nr.w * 1.5)) * F.strength.x, 0.6 * budget);
        removed += out_; budget -= out_;
        added += spec * r.rgb * F.strength.x;
    }
    float2 shadow = t_BRT_T_SHADOW.Load(int3(p, 0));
    shadow.x = lerp(shadow.x, 1, soft);
    if (shadow.y > 0) {
        // What is left over the ambient light came from lamps and the sun. Where the game already has a shadow nothing
        // is left, so a shadow is never drawn twice.
        float3 direct = max(budget - (flag(BRT_F_GI) ? 0 : ambient), 0);
        removed += direct; added += direct * shadow.x;
    }
    // The edge of a traced shadow is one ray per pixel. That is noise, too.
    float2 span = shadow.x;
    for (int i = 0; i < 8 && steady > soft; ++i) {
        float v_ = t_BRT_T_SHADOW.Load(int3(clamp(int2(p) + (int2(i & 1, i >> 1 & 1) * 2 - 1) * (i < 4 ? 1 : 3), 0, int2(F.size.xy) - 1), 0)).x;
        span = float2(min(span.x, v_), max(span.y, v_));
    }
    // The built-in clean-up leaves textures alone, so it may smooth the last grain there as well.
    steady = flag(BRT_F_OWN) ? soft : max(soft, steady * saturate(1 - 4 * (span.y - span.x)));
    if (F.counts.w == 7) added = gi;   // the overlay's view of the indirect light
    u_BRT_T_NOISY[p] = float4(min(added, 60000), 1); u_BRT_T_REMOVED[p] = float4(removed, steady); u_BRT_T_HITDIST[p] = hit;
}
