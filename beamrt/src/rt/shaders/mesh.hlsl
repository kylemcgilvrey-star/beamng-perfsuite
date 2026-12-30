// The visible scene as triangles, rebuilt every frame: one vertex every few pixels. Cars bend here without any delay,
// because this is this frame's depth buffer. Edges between a near and a far surface are cut open.
#include "common.hlsli"

static const float FAR = 5000;
uint2 grid() { return F.size.xy / F.trace.w; }
float inv_at(int2 g) { SRV2(float, BRT_T_LINEAR); return 1 / t_BRT_T_LINEAR.Load(int3(clamp(g, 0, int2(grid())) * F.trace.w, 0)); }

// 1/distance is linear on a flat surface, so on one surface the step across an edge resembles a neighbouring step.
bool joined(int2 a, int2 b) {
    float ia = inv_at(a), ib = inv_at(b), step = abs(ia - ib);
    float before = abs(inv_at(a - (b - a)) - ia), after = abs(inv_at(b + (b - a)) - ib);
    return step <= 3 * min(before, after) + 0.03 * min(ia, ib);
}

[numthreads(8, 8, 1)]
void vertices(uint2 g : SV_DispatchThreadID) {
    uint2 n = grid() + 1;
    if (any(g >= n)) return;
    SRV2(float, BRT_T_LINEAR); UBUF(float3, BRT_B_VERTEX);
    uint2 p = min(g * F.trace.w, F.size.xy - 1);
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    // No triangle uses a sky vertex. Left at its distance it would stretch the bounds of the whole structure.
    b_BRT_B_VERTEX[g.y * n.x + g.x] = w < FAR ? view_ray(pixel_uv(p)) * w : 0;
}

[numthreads(8, 8, 1)]
void indices(uint2 g : SV_DispatchThreadID) {
    uint2 n = grid();
    if (any(g >= n)) return;
    UBUF(uint, BRT_B_INDEX);
    uint a = g.y * (n.x + 1) + g.x, b = a + 1, c = a + n.x + 1, d = c + 1, at = (g.y * n.x + g.x) * 6;
    const float far = 1 / FAR;
    float ia = inv_at(g), ib = inv_at(g + int2(1, 0)), ic = inv_at(g + int2(0, 1)), id = inv_at(g + 1);
    bool diagonal = joined(g + int2(1, 0), g + int2(0, 1));
    bool one = diagonal && min(ia, min(ib, ic)) > far && joined(g, g + int2(1, 0)) && joined(g, g + int2(0, 1));
    bool two = diagonal && min(id, min(ib, ic)) > far && joined(g + int2(0, 1), g + 1) && joined(g + int2(1, 0), g + 1);
    b_BRT_B_INDEX[at + 0] = a; b_BRT_B_INDEX[at + 1] = one ? c : a; b_BRT_B_INDEX[at + 2] = one ? b : a;
    b_BRT_B_INDEX[at + 3] = two ? b : a; b_BRT_B_INDEX[at + 4] = two ? c : a; b_BRT_B_INDEX[at + 5] = two ? d : a;
}

// How broken up the picture is. Between leaves the mesh above catches another leaf every frame, so shadows from there flicker.
// On a flat surface 1/distance has no second difference; an edge of something solid is one line of pixels, foliage is edges all over.
[numthreads(8, 8, 1)]
void fray(uint2 tile : SV_DispatchThreadID) {
    if (any(tile * 8 >= F.size.xy)) return;
    SRV2(float, BRT_T_LINEAR); SRV2(uint, BRT_T_MASK); UAV2(float2, BRT_T_FRAY);
    int2 last = int2(F.size.xy) - 1;
    uint broken = 0;
    for (uint i = 0; i < 32; ++i) {   // every other pixel, like a chessboard
        int2 p = clamp(int2(tile * 8 + uint2((i % 4) * 2 + (i / 4 & 1), i / 4)), 1, last - 1);
        uint m = t_BRT_T_MASK.Load(int3(p, 0));
        if (m >= 1 && m <= BRT_VEHICLES) continue;
        float c = 1 / t_BRT_T_LINEAR.Load(int3(p, 0));
        float2 d = float2(1 / t_BRT_T_LINEAR.Load(int3(p - int2(1, 0), 0)) + 1 / t_BRT_T_LINEAR.Load(int3(p + int2(1, 0), 0)),
                          1 / t_BRT_T_LINEAR.Load(int3(p - int2(0, 1), 0)) + 1 / t_BRT_T_LINEAR.Load(int3(p + int2(0, 1), 0)));
        broken += any(abs(d - 2 * c) > 0.012 * c) ? 1 : 0;
    }
    // Broad leaves are even surfaces many pixels wide, and still sway and cover each other. So a metre around the tile counts as well,
    // in steps of 3 cm, whatever the resolution: a wall, a kerb or a post has an edge or two there, a bush has them everywhere.
    int2 mid = clamp(int2(tile * 8 + 4), 0, last);
    float metre = F.size.y / (2 * F.cam_up.w * t_BRT_T_LINEAR.Load(int3(mid, 0))), wide = clamp(metre, 24, F.size.y / 4.0);
    int gap = int(clamp(0.03 * metre, 1, 24));
    uint all_ = 0, rags = 0;
    for (uint j = 0; j < 64; ++j) {
        int2 p = mid + int2((float2(j % 8, j / 8) / 7 - 0.5) * wide);
        if (any(p < gap) || any(p > last - gap)) continue;
        uint m = t_BRT_T_MASK.Load(int3(p, 0));
        if (m >= 1 && m <= BRT_VEHICLES) continue;
        float c = 1 / t_BRT_T_LINEAR.Load(int3(p, 0));
        float2 d = float2(1 / t_BRT_T_LINEAR.Load(int3(p - int2(gap, 0), 0)) + 1 / t_BRT_T_LINEAR.Load(int3(p + int2(gap, 0), 0)),
                          1 / t_BRT_T_LINEAR.Load(int3(p - int2(0, gap), 0)) + 1 / t_BRT_T_LINEAR.Load(int3(p + int2(0, gap), 0)));
        ++all_; rags += any(abs(d - 2 * c) > 0.012 * c) ? 1 : 0;
    }
    float leafy = all_ > 24 ? smoothstep(0.18, 0.35, float(rags) / all_) : 0;
    u_BRT_T_FRAY[tile] = float2(smoothstep(0.25, 0.5, broken / 32.0), leafy);
}
