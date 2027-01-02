// The indirect light over 8 x 8 pixels, gathered over many frames. Leaves, grass and far hills change from pixel to pixel and from frame to
// frame, so no pixel there finds its own light again, and one ray a pixel is nothing but noise. All pixels of a tile together have dozens of rays
// a frame. Kept as a factor on the game's ambient light, which the direction of the single leaf hardly matters for. Two layers, because between
// the leaves of a tree the hill behind it shows, and it has another light.
#include "common.hlsli"

[numthreads(8, 8, 1)]
void main(uint2 tile : SV_DispatchThreadID) {
    uint2 tiles = (F.size.xy + 7) / 8;
    if (any(tile >= tiles)) return;
    SRV2(uint4, BRT_T_LIGHT_NEW); SRV2(uint4, BRT_T_SOFT_OLD); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(uint, BRT_T_MASK); SRV2(float2, BRT_T_MV);
    UAV2(uint4, BRT_T_SOFT_NEW);
    float lo = 1e9, hi = 0;
    uint i;
    for (i = 0; i < 64; ++i) {
        int3 at = int3(min(tile * 8 + uint2(i & 7, i >> 3), F.size.xy - 1), 0);
        uint m = t_BRT_T_MASK.Load(at);
        if (m != 0 && m != 254) continue;
        float d = t_BRT_T_LINEAR.Load(at);
        lo = min(lo, d); hi = max(hi, d);
    }
    float split = hi > 1.4 * lo ? sqrt(lo * hi) : 1e9;
    float3 sum[2] = {(float3)0, (float3)0}; float weight[2] = {0, 0}, deep[2] = {0, 0}, n[2] = {0, 0}; float2 moved[2] = {(float2)0, (float2)0};
    for (i = 0; i < 64; ++i) {
        int3 at = int3(min(tile * 8 + uint2(i & 7, i >> 3), F.size.xy - 1), 0);
        uint m = t_BRT_T_MASK.Load(at);
        if (m != 0 && m != 254) continue;
        float d = t_BRT_T_LINEAR.Load(at);
        uint l = d > split ? 1 : 0;
        Kept k = unpack_kept(t_BRT_T_LIGHT_NEW.Load(at));
        float w = floor(k.count);   // 0: no ray yet, only the game's light or a neighbour's
        sum[l] += min(k.light / max(game_ambient(t_BRT_T_NORMAL.Load(at).xyz), 1e-5), 6) * w; weight[l] += w;
        deep[l] += log2(d); moved[l] += t_BRT_T_MV.Load(at); ++n[l];
    }
    uint seed = seed_of(tile, 9);
    for (uint l = 0; l < 2; ++l) {
        uint s = n[l] > 0 ? l : 1 - l;
        Kept k = (Kept)0;
        if (n[s] > 0) {
            bool fresh = weight[s] > 0;
            k.light = fresh ? sum[s] / weight[s] : 1; k.dist = exp2(deep[s] / n[s]);
            float hold = max(room(view_ray((tile * 8 + 4.0) / float2(F.size.xy)) * k.dist, 0) * 4, 1);   // the road behind a car that drives off doesn't keep its shade
            if (hold < 4) hold = 1;
            float then; float3 rel = view_ray((tile * 8 + 4.0) / float2(F.size.xy)) * k.dist;
            float2 q = (was_at(min(tile * 8 + 4, F.size.xy - 1), rel, 0, moved[s] / n[s], then)) / 8 - 0.5;
            float3 old = 0; float have = 0, most = 0;
            if (F.rays.z && all(q > -0.5) && all(q < float2(tiles) - 0.5)) for (uint c = 0; c < 4; ++c) {
                int2 o = int2(floor(q)) + int2(c & 1, c >> 1);
                if (any(o < 0) || any(o >= int2(tiles))) continue;
                float2 f = 1 - abs(q - o);
                Kept a = unpack_kept(t_BRT_T_SOFT_OLD.Load(int3(o, 0))), b = unpack_kept(t_BRT_T_SOFT_OLD.Load(int3(o + int2(tiles.x, 0), 0)));
                float da = a.dist > 0 ? abs(log2(a.dist / k.dist)) : 9, db = b.dist > 0 ? abs(log2(b.dist / k.dist)) : 9;
                if (db < da) { a = b; da = db; }
                float w = f.x * f.y * saturate(2 - 3 * da);
                old += a.light * w; most += a.count * w; have += w;
            }
            // Few samples now count for little, and a tile seen for a while changes slowly.
            k.count = fresh ? 1 : 0;
            if (have > 0.01 && most > 0) {
                float before = min(most / have * saturate(have * 2), min(hold, 32) - 1 + (fresh ? 0 : 1));
                k.light = fresh ? lerp(old / have, k.light, 1 / (before + 1)) : old / have;
                k.count += before;
            }
            k.open = 1;
        }
        u_BRT_T_SOFT_NEW[tile + uint2(l * tiles.x, 0)] = pack_kept(k, rnd(seed));
    }
}
