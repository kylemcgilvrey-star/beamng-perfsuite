// A coarse grid of raw values for the CPU, which checks the depth, motion, sun and normal conventions with them.
#include "common.hlsli"
struct Probe { float2 uv; float depth; float2 motion; float3 normal; float luma; float4 candidate; float3 pad; };

[numthreads(BRT_PROBE_X, BRT_PROBE_Y, 1)]
void main(uint2 g : SV_GroupThreadID) {
    GAME(float, BRT_D_DEPTH); GAME(float4, BRT_D_GNORMAL); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_HDR); SRV2(float2, BRT_T_MV);
    RWStructuredBuffer<Probe> o = ResourceDescriptorHeap[P.heap + BRT_D_UAV + BRT_B_PROBE];
    uint s = seed_of(g, 9);
    uint2 p = min(uint2((g + rnd2(s)) / float2(BRT_PROBE_X, BRT_PROBE_Y) * F.size.xy), F.size.xy - 1);
    Probe r = (Probe)0;
    r.uv = pixel_uv(p); r.depth = g_BRT_D_DEPTH.Load(int3(p + F.bases.zw, 0)); r.motion = t_BRT_T_MV.Load(int3(p, 0));
    float4 c = t_BRT_T_HDR.Load(int3(p, 0));
    // P.b: a candidate normal buffer is bound for judging. The normal from depth is the reference, so while judging, the prepare pass uses no other.
    r.normal = c.a > 0.5 ? 0 : t_BRT_T_NORMAL.Load(int3(p, 0)).xyz; r.luma = luminance(c.rgb);
    if (P.b) r.candidate = g_BRT_D_GNORMAL.Load(int3(p + F.bases.zw, 0));
    o[g.y * BRT_PROBE_X + g.x] = r;
}
