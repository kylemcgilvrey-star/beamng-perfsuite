// The self-test's stand-in for the game: draws a street, a car, a pillar, a garage and a red wall behind the camera with
// plain direct light and flat ambient light, and writes colour, reversed depth and motion vectors like a game would.
struct Box { float4 centre, half_size, colour, moved; };   // half_size.w: 1 for the car; moved: how far it went since the last frame
cbuffer C : register(b0) {
    float4 size, jitter;                     // width, height, near, far; jitter x, y
    float4 pos, right, up, fwd, ppos, pright, pup, pfwd, sun;   // right.w, up.w: tangents
    float4 mode;                             // x: box count, y: motion sign, z: 1 at night
    Box box[8];
};
RWTexture2D<float4> colour : register(u0);
RWTexture2D<float> depth : register(u1);
RWTexture2D<float2> motion : register(u2);

float3 sky(float3 d) { return mode.z > 0 ? float3(0.004, 0.005, 0.01) : lerp(float3(0.55, 0.6, 0.65), float3(0.15, 0.3, 0.7), saturate(d.z)); }

[numthreads(8, 8, 1)]
void main(uint2 p : SV_DispatchThreadID) {
    if (any(p >= uint2(size.xy))) return;
    float2 uv = (p + 0.5 - jitter.xy) / size.xy;
    float3 d = fwd.xyz + right.xyz * ((2 * uv.x - 1) * right.w) + up.xyz * ((1 - 2 * uv.y) * up.w);
    float t = 1e9; float3 n = 0, alb = 0, moved = 0;
    if (d.z < -1e-5) { t = -pos.z / d.z; n = float3(0, 0, 1); alb = 0.3; if (t > 900) t = 1e9; }
    for (uint i = 0; i < uint(mode.x); ++i) {
        float3 a = (box[i].centre.xyz - box[i].half_size.xyz - pos.xyz) / d, b = (box[i].centre.xyz + box[i].half_size.xyz - pos.xyz) / d;
        float3 lo = min(a, b), hi = max(a, b);
        float near = max(lo.x, max(lo.y, lo.z)), far = min(hi.x, min(hi.y, hi.z));
        if (near > 0.05 && near < far && near < t) {
            t = near; alb = box[i].colour.rgb; moved = box[i].moved.xyz;
            n = near == lo.x ? float3(-sign(d.x), 0, 0) : near == lo.y ? float3(0, -sign(d.y), 0) : float3(0, 0, -sign(d.z));
        }
    }
    if (t > 1e8) {
        // The sky moves with the camera's rotation only.
        float w = dot(d, pfwd.xyz);
        float2 q = float2(0.5 + 0.5 * dot(d, pright.xyz) / w / pright.w, 0.5 - 0.5 * dot(d, pup.xyz) / w / pup.w);
        colour[p] = float4(sky(normalize(d)), 1); depth[p] = 0; motion[p] = (q - uv) * size.xy * mode.y;
        return;
    }
    float3 at = pos.xyz + d * t, e = at - moved - ppos.xyz;
    float w = dot(e, pfwd.xyz);
    float2 q = float2(0.5 + 0.5 * dot(e, pright.xyz) / w / pright.w, 0.5 - 0.5 * dot(e, pup.xyz) / w / pup.w);
    float3 light = sky(float3(0, 0, 0.5)) * lerp(0.35, 1, 0.5 + 0.5 * n.z);
    if (mode.z == 0) light += 3 * saturate(dot(n, sun.xyz));
    float3 c = alb * light;
    if (mode.z > 0 && alb.r > 5) c = alb;   // a lamp
    colour[p] = float4(c, 1);
    depth[p] = (size.z / t - size.z / size.w) / (1 - size.z / size.w);   // reversed: 1 near, 0 far
    motion[p] = (q - uv) * size.xy * mode.y;
}
