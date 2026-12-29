#include "common.hlsli"

// Collects the sky as the camera looks around. A direction seen for the first time comes in over a third of a second (w, with the
// colour multiplied by it): every surface in the picture is lit by this, and would jump along otherwise.
[numthreads(8, 8, 1)]
void collect(uint2 t : SV_DispatchThreadID) {
    UAV2(float4, BRT_T_SKY); SRV2(float4, BRT_T_HDR);
    float4 old = flag(BRT_F_RESET) ? 0 : u_BRT_T_SKY[t];
    float3 d = unoct((t + 0.5) / BRT_SKY * 2 - 1), q = to_screen(d);
    if (q.z > 0.05 && all(q.xy > 0) && all(q.xy < 1)) {
        float4 c = t_BRT_T_HDR.Load(int3(q.xy * F.size.xy, 0));
        // The sun's disc is left out: sunlight has its own rays, and a single hot texel would only make noise.
        if (c.a > 0.5) {
            c.rgb *= min(1, 20 / max(luminance(c.rgb), 1e-3));
            float a = flag(BRT_F_RESET) ? 1 : min(old.a + 0.05, 1);
            old = float4((old.a > 0 ? lerp(old.rgb / old.a, c.rgb, 0.1) : c.rgb) * a, a);
        }
    }
    u_BRT_T_SKY[t] = old;
}

[numthreads(1, 1, 1)]
void average() {
    UAV2(float4, BRT_T_SKY); SRV2(float4, BRT_T_HDR);
    float4 sum = 0;
    for (uint y = 0; y < BRT_SKY; y += 2) for (uint x = 0; x < BRT_SKY; x += 2) { float4 c = u_BRT_T_SKY[uint2(x, y)]; sum += c; }
    float known = sum.a;
    if (known < 8) {   // no sky so far (a garage, a tunnel): the picture's own dim average is the least wrong guess
        float3 s = 0;
        for (uint i = 0; i < 256; ++i) s += min(t_BRT_T_HDR.Load(int3((uint2(i % 16, i / 16) + 0.5) / 16 * F.size.xy, 0)).rgb, 4);
        sum = float4(s / 256 * 0.5, 1);
    }
    float4 now = float4(sum.rgb / sum.a, 1), had = u_BRT_T_SKY[uint2(0, BRT_SKY)];
    u_BRT_T_SKY[uint2(0, BRT_SKY)] = flag(BRT_F_RESET) || had.a <= 0 ? now : lerp(had, now, lerp(0.04, 1, saturate(known / 32)));   // the guess for indoors changes with every step: slowly
}
