// Turns whatever the game has into the guide buffers the rest needs. Everything is written at render resolution.
#include "common.hlsli"

float inv_distance(int2 p) {
    GAME(float, BRT_D_DEPTH);
    p = clamp(p, 0, int2(F.size.xy) - 1);
    return max(F.depth_map.x * g_BRT_D_DEPTH.Load(int3(p + F.bases.zw, 0)) + F.depth_map.y, 1e-7);
}
float3 position(int2 p, float inv) { return view_ray(pixel_uv(p)) / inv; }

// The normal from depth. On each axis the neighbour on the same surface is used: 1/distance is linear across a plane.
float3 depth_normal(int2 p, float c, float3 at) {
    float l = inv_distance(p - int2(1, 0)), r = inv_distance(p + int2(1, 0)), u = inv_distance(p - int2(0, 1)), d = inv_distance(p + int2(0, 1));
    float3 dx = abs(l - c) < abs(r - c) ? at - position(p - int2(1, 0), l) : position(p + int2(1, 0), r) - at;
    float3 dy = abs(u - c) < abs(d - c) ? at - position(p - int2(0, 1), u) : position(p + int2(0, 1), d) - at;
    float3 n = normalize(cross(dy, dx));
    return dot(n, at) > 0 ? -n : n;
}

// The same with a better choice of the neighbour: the side is taken whose last two pixels lead straight to this one. At the foot of a wall
// the nearer neighbour can lie on the wall; the road's last row of pixels then faced the wrong way and sparkled.
float3 sharp_normal(int2 p, float c, float3 at) {
    int2 x = int2(1, 0), y = int2(0, 1);
    float l = inv_distance(p - x), r = inv_distance(p + x), u = inv_distance(p - y), d = inv_distance(p + y);
    bool left = abs(2 * l - inv_distance(p - 2 * x) - c) < abs(2 * r - inv_distance(p + 2 * x) - c), up = abs(2 * u - inv_distance(p - 2 * y) - c) < abs(2 * d - inv_distance(p + 2 * y) - c);
    float3 dx = left ? at - position(p - x, l) : position(p + x, r) - at, dy = up ? at - position(p - y, u) : position(p + y, d) - at;
    float3 n = normalize(cross(dy, dx));
    return dot(n, at) > 0 ? -n : n;
}

// Close by, single triangles of a seat or a dashboard cover many pixels, and each came out as a flat facet with a light of its own.
// Averaged over a centimetre or two of the same surface they bend like the game's do; real edges stay.
float3 round_normal(int2 p, float c, float3 at, float3 n) {
    float reach = clamp(0.008 * c * F.size.y / (2 * F.cam_up.w), 2, 14);   // 8 mm, in pixels
    float3 sum = n;
    for (uint i = 0; i < 12; ++i) {
        float a = i * 2.399963, r = reach * sqrt((i + 1) / 6.0);
        int2 q = p + int2(round(float2(cos(a), sin(a)) * r));
        if (any(q < 1) || any(q >= int2(F.size.xy) - 1)) continue;
        float ic = inv_distance(q);
        float3 there = position(q, ic);
        if (abs(ic - c) > 0.05 * c) continue;
        float3 m = depth_normal(q, ic, there);
        float k = saturate(dot(m, n)); k *= k; k *= k;
        sum += m * k * k;
    }
    return normalize(sum);
}

float3 decode_normal(float4 t, uint code) {
    float3 v = code == 1 || code == 3 || code == 7 ? t.xyz * 2 - 1 : t.xyz;
    if (code == 5 || code == 6) v = unoct(t.xy * 2 - 1);
    if (code == 3 || code == 4 || code == 6) v = F.cam_right.xyz * v.x + F.cam_fwd.xyz * v.y + F.cam_up.xyz * v.z;   // Torque's view space: y forward, z up
    if (code == 7) v = F.cam_right.xyz * v.x + F.cam_up.xyz * v.y - F.cam_fwd.xyz * v.z;
    return v / max(length(v), 1e-4);
}

[numthreads(8, 8, 1)]
void main(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    GAME(float2, BRT_D_MOTION);
    UAV2(float, BRT_T_LINEAR); UAV2(float4, BRT_T_NORMAL); UAV2(float4, BRT_T_DIFFUSE);
    UAV2(float4, BRT_T_SPECULAR); UAV2(uint, BRT_T_MASK); UAV2(float2, BRT_T_MV);

    float inv = inv_distance(p);
    float3 c = scene(p);
    uint2 mp = min(uint2((p + 0.5) / float2(F.size.xy) * float2(F.mv_info.zw)), F.mv_info.zw - 1) + F.mv_info.xy;
    float2 mv = g_BRT_D_MOTION.Load(int3(mp, 0)) * F.jitter.zw;
    u_BRT_T_MV[p] = mv;

    if (inv * F.depth_map.z <= 1) {   // sky. The defaults are the ones the integration guide recommends.
        u_BRT_T_LINEAR[p] = SKY_DISTANCE; u_BRT_T_NORMAL[p] = float4(-F.cam_fwd.xyz, 1);
        u_BRT_T_DIFFUSE[p] = float4(0.5, 0.5, 0.5, 0); u_BRT_T_SPECULAR[p] = 0; u_BRT_T_MASK[p] = 255;
        return;
    }
    float3 rel = position(p, inv);
    float3 gn = sharp_normal(p, inv, rel), n = gn, v = -normalize(rel);
    if (F.buffers.x) {
        GAME(float4, BRT_D_GNORMAL);
        float3 t = decode_normal(g_BRT_D_GNORMAL.Load(int3(p + F.bases.zw, 0)), F.buffers.x);
        if (dot(t, gn) > 0.2) n = t;   // glass and decals can leave something else in there
    }

    // Which car, or something else that moves on its own?
    uint mask = 0; float height = 1;
    for (uint i = 0; i < F.counts.x; ++i) {
        if (F.veh_half[i].w == 0) continue;
        float3 l = to_vehicle(i, rel);
        if (all(abs(l) <= F.veh_half[i].xyz + 0.12)) { mask = i + 1; height = l.z / max(F.veh_half[i].z, 0.1); break; }
    }
    if (mask && !F.buffers.x && 1 / inv < 4) n = round_normal(p, inv, rel, gn);
    float2 expect = (to_prev_screen(rel).xy - pixel_uv(p)) * F.size.xy;
    bool still = length(expect - mv) <= 1.5 + 0.1 * length(expect);   // moves like the scenery
    // The box reaches down to the road. Taken for a part of the car, the road under and around it would be remembered with the
    // car and carried along, in the shape of the box.
    if (mask && still && (height + 1) * F.veh_half[mask - 1].z < 0.3 && dot(gn, veh_z(mask - 1)) > 0.7) mask = 0;
    else if (!mask && !still) mask = 254;

    // Leaves have no surface a depth buffer could show: their normals come out as noise, and with them the light and what Ray Reconstruction
    // is told about the place. Together they are lit like something round that faces the sky and the camera.
    if ((mask == 0 || mask == 254) && F.rays.z) {
        float2 leaves = leaves_at(to_prev_screen(rel).xy);
        float far_ = smoothstep(80, 200, 1 / inv), loose = max(max(leaves.x, leaves.y), far_), solid = 0;
        if (loose > 0) SOLID(inv_distance, int2(p))
        loose = max(loose * (1 - solid), leaves.y * (1 - far_));
        if (loose > 0) n = normalize(lerp(n, normalize(float3(0, 0, 1) + 0.6 * v), loose));
    }

    // Materials. Without the game's own buffers these are estimates, and the overlay says so.
    float3 mean = game_ambient(float3(0, 0, 1));
    // Brighter than most things are in shade, and turned to the sun: then most of the light is the sun's, about three
    // times the sky's. Taking it for the surface's own brightness would make every hollow on a hillside too dark.
    float sunlit = flag(BRT_F_SUN) && F.sun_color.w > 0 ? saturate(dot(n, F.sun.xyz)) * smoothstep(0.25, 0.7, luminance(c) / max(luminance(mean), 1e-4)) : 0;
    float3 albedo = min(c / max(1.5 * luminance(c) * (1 - sunlit) + 0.25 * luminance(mean), luminance(mean) * (1 + 3 * sunlit)), 0.8);
    if (F.buffers.y) { GAME(float4, BRT_D_GALBEDO); albedo = saturate(g_BRT_D_GALBEDO.Load(int3(p + F.bases.zw, 0)).rgb); }
    float rough = F.material.y, metal = 0;
    bool car = mask >= 1 && mask <= BRT_VEHICLES, coat = car && height > -0.45, wheel = false;   // below that: tyres and sills
    if (car) {
        float3 l = to_vehicle(mask - 1, rel);
        for (uint i = 0; i < uint(F.depth_map.w) && !wheel; ++i) {
            if (uint(F.wheel_axis[i].w) != mask - 1) continue;
            float3 q = l - F.wheel_pos[i].xyz, a = F.wheel_axis[i].xyz;
            float along = dot(q, a), away = length(q - a * dot(q, a) / dot(a, a)) / F.wheel_pos[i].w;
            wheel = abs(along) < 1.25 && away < 1.05;
            if (wheel) { coat = false; rough = away > 0.68 ? 0.9 : 0.45; }   // rubber, rim
        }
    }
    if (F.buffers.z || F.buffers.w) {
        GAME(float4, BRT_D_GMATERIAL);
        float4 m = g_BRT_D_GMATERIAL.Load(int3(p + F.bases.zw, 0));
        if (F.buffers.z) { rough = saturate(m[F.buffers.z - 1]); coat = coat && rough < 0.6; }
        if (F.buffers.w) metal = saturate(m[F.buffers.w - 1]);
    }
    if (!car && gn.z > 0.85) rough = lerp(rough, min(rough, 0.08), F.material.z);
    float3 f0 = lerp(0.04, albedo, metal);
    float nov = abs(dot(n, v));
    // Clear coat is a second, much smoother layer over the paint. Ray Reconstruction takes one roughness per pixel,
    // and the sharp layer is the one it must not blur.
    float3 spec = EnvBRDFApprox2(f0, rough * rough, nov);
    // Not everything above the sills is painted: spare tyres, flares, roll cages, bumpers, seats. A clear coat mirrors the
    // sky, and the game's own cube map shows that in every colour channel. Where a channel is darker than that mirror
    // image alone would be, there is no coat, and adding one would lay a whitish film over black parts.
    if (coat) {
        float3 top = EnvBRDFApprox2(0.04, F.material.x * F.material.x, nov), shown = c / max(top * sky(reflect(-v, n)), 1e-6);
        float gloss = smoothstep(0.35, 0.9, min(shown.r, min(shown.g, shown.b)));
        // From the driver's seat, trim and dashboard aren't painted. The bonnet is, a little further off.
        if (in_cabin(rel)) gloss *= smoothstep(1.4, 1.9, length(rel));
        coat = gloss > 0;
        spec = top * gloss + spec * (1 - top.g * gloss);
        rough = lerp(F.buffers.z ? rough : max(rough, 0.5), F.material.x, gloss);
    }
    // An estimate must not hold more light than the pixel shows: black rubber was given grey's share and came out three
    // times too bright, woods in shade turned blue. With this, what is taken out and what is put in agree wherever nothing is in the way.
    if (!F.buffers.y) {
        float3 amb = game_ambient(n);
        float3 dl = flag(BRT_F_GI) ? albedo * (1 - metal) * amb * F.strength.y : 0;
        float3 sl = flag(BRT_F_REFLECT) ? spec * lerp(sky(reflect(-v, n)), amb, saturate(rough * 1.5)) * F.strength.x : 0;
        float3 share = min(1, 0.85 * c / max(dl + sl, 1e-6));
        albedo *= share;
        spec *= coat ? min(share.r, min(share.g, share.b)) : share;   // a clear coat has no colour of its own
    }
    u_BRT_T_LINEAR[p] = 1 / inv;
    u_BRT_T_NORMAL[p] = float4(n, max(rough, 0.02));
    u_BRT_T_DIFFUSE[p] = float4(albedo * (1 - metal), coat ? 1 : 0);
    u_BRT_T_SPECULAR[p] = float4(spec, 0);
    u_BRT_T_MASK[p] = mask;
}
