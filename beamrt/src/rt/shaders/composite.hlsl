#include "common.hlsli"

// The light on scenery and on a car's plain parts, trim, seats and dashboard, as a factor on what the game drew there. Ray Reconstruction has only
// the estimated materials to tell a texture from noise, and wiped grain, stitching and print off everything in the cabin, and the stones out of a road in shade. The game's
// pixels have all of that, sharp: so the clean light says how bright a place is, over a few pixels of the same surface, and they say the rest.
bool relight(int2 p, float3 out_, out float3 light) {
    GAME(float4, BRT_D_DENOISED); SRV2(float4, BRT_T_REMOVED); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(uint, BRT_T_MASK);
    light = 0;
    uint m = t_BRT_T_MASK.Load(int3(p, 0));
    bool glossy = t_BRT_T_DIFFUSE.Load(int3(p, 0)).a > 0.5 || (m == 0 && t_BRT_T_NORMAL.Load(int3(p, 0)).w <= F.strength.z);
    if (m > BRT_VEHICLES || glossy) return false;   // a mirror image isn't a factor on the paint
    float w = t_BRT_T_LINEAR.Load(int3(p, 0)); float3 n = t_BRT_T_NORMAL.Load(int3(p, 0)).xyz;
    float3 at = view_ray(pixel_uv(p)) * w, now = 0, was = 0;
    for (int y = -2; y <= 2; ++y) for (int x = -2; x <= 2; ++x) {
        int2 q = p + int2(x, y);
        if (abs(x) + abs(y) == 4 || any(q < 0) || any(q >= int2(F.size.xy))) continue;
        float2 uv = pixel_uv(q);
        float3 d = view_ray(uv) * t_BRT_T_LINEAR.Load(int3(q, 0)) - at;
        if (abs(dot(d, n)) > 0.004 + 0.004 * w || dot(t_BRT_T_NORMAL.Load(int3(q, 0)).xyz, n) < 0.8 || t_BRT_T_MASK.Load(int3(q, 0)) != m) continue;
        now += max(g_BRT_D_DENOISED.SampleLevel(Linear, uv, 0).rgb, 0); was += t_BRT_T_REMOVED.Load(int3(q, 0)).rgb;
    }
    float3 floor_ = 1e-5 + 0.02 * max(was.r, max(was.g, was.b));   // a channel with next to nothing in it says nothing
    light = out_ * min((now + floor_) / (was + floor_), 8);
    return true;
}

// Fills the output, which has the size of the game's colour buffer. Outside the picture the game's pixels are kept.
[numthreads(8, 8, 1)]
void main(uint2 t : SV_DispatchThreadID) {
    GAME(float4, BRT_D_COLOR); UAV2(float4, BRT_T_OUTPUT);
    uint2 dim; u_BRT_T_OUTPUT.GetDimensions(dim.x, dim.y);
    if (any(t >= dim)) return;
    float4 c = g_BRT_D_COLOR.Load(int3(t, 0));
    int2 p = int2(t) - int2(F.bases.xy);
    if (any(p < 0) || any(p >= int2(F.size.xy))) { u_BRT_T_OUTPUT[t] = c; return; }
    SRV2(float4, BRT_T_NOISY); SRV2(float4, BRT_T_REMOVED);
    float4 lin = float4(to_linear(c.rgb), is_sky(p) ? 1 : 0);
    float3 light = t_BRT_T_NOISY.Load(int3(p, 0)).rgb;
    if (flag(BRT_F_DENOISED)) {
        // Ray Reconstruction gives back a picture without jitter. The game's pixels still have theirs, and the upscaler
        // after us relies on it, so the clean light is read where this jittered pixel really looks.
        GAME(float4, BRT_D_DENOISED);
        bool own = flag(BRT_F_OWN);   // the built-in clean-up keeps the jitter and the texture
        float3 same = 0, smooth_ = own ? g_BRT_D_DENOISED.Load(int3(p, 0)).rgb : g_BRT_D_DENOISED.SampleLevel(Linear, pixel_uv(p), 0).rgb;
        bool factor = !own && relight(p, t_BRT_T_REMOVED.Load(int3(p, 0)).rgb, same);
        light = factor ? same : max(smooth_, 0);
    }
    // Scenery that has gathered enough light has no noise to clean up. Taken as it is, every leaf and stone stays as sharp and as still as
    // the game drew it. What is left for Ray Reconstruction: cars, mirror images, edges of traced shadows and places just come into view. Ray Reconstruction can't follow leaves in the wind: the game's motion vectors don't have it.
    light = lerp(light, t_BRT_T_NOISY.Load(int3(p, 0)).rgb, t_BRT_T_REMOVED.Load(int3(p, 0)).a);
    float3 o = lin.a > 0.5 ? lin.rgb : max(lin.rgb - t_BRT_T_REMOVED.Load(int3(p, 0)).rgb, 0) + light;
    uint view = F.counts.w;
    if (view) {
        SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(float4, BRT_T_SPECULAR); SRV2(float2, BRT_T_MV);
        SRV2(float4, BRT_T_REFLECT); SRV2(float2, BRT_T_SHADOW); SRV2(float, BRT_T_HITDIST); SRV2(uint, BRT_T_MASK);
        int3 q = int3(p, 0);
        if (view == 1) o = t_BRT_T_DIFFUSE.Load(q).rgb;
        if (view == 2) o = t_BRT_T_SPECULAR.Load(q).rgb;
        if (view == 3) o = t_BRT_T_NORMAL.Load(q).xyz * 0.5 + 0.5;
        if (view == 4) o = t_BRT_T_NORMAL.Load(q).w;
        if (view == 5) o = float3(t_BRT_T_MV.Load(q) * 0.02 + 0.5, 0.5);
        if (view == 6) o = 1 - exp(-t_BRT_T_LINEAR.Load(q) * 0.02);
        if (view == 7) o = t_BRT_T_NOISY.Load(q).rgb;   // the combine pass left the indirect light there
        if (view == 8) o = t_BRT_T_REFLECT.Load(int3(p / F.trace.x, 0)).rgb;
        if (view == 9) o = light;
        if (view == 10) o = t_BRT_T_SHADOW.Load(q).x;
        if (view == 11) o = 1 - exp(-t_BRT_T_HITDIST.Load(q) * 0.05);
        if (view == 12) { uint m = t_BRT_T_MASK.Load(q); o = m == 255 ? float3(0.2, 0.3, 0.6) : m == 254 ? float3(1, 0, 1) : m ? float3(0.2, 1, 0.2) : 0.2; }
        if (view == 13) o = t_BRT_T_NOISY.Load(q).rgb;
        if (view == 14) o = t_BRT_T_REMOVED.Load(q).rgb;
        if (view == 16) o = t_BRT_T_REMOVED.Load(q).a;   // white: past Ray Reconstruction
        if (view == 15 && F.material.w > 0) { GAME(float4, BRT_D_GNORMAL); o = g_BRT_D_GNORMAL.Load(int3(p + F.bases.zw, 0)).rgb; }
    }
    // Pixels that weren't changed keep their exact value instead of a rounded one.
    bool same = !view && all(abs(o - lin.rgb) <= 1e-4 * lin.rgb);
    u_BRT_T_OUTPUT[t] = same ? c : float4(from_linear(o), c.a);
}
