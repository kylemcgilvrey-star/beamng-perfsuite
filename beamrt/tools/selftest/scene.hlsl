// The self-test's stand-in for the game: draws a street, a car, a pillar, a garage and a red wall behind the camera with
// plain direct light and flat ambient light, and writes colour, reversed depth and motion vectors like a game would.
struct Box { float4 centre, half_size, colour, moved; };   // half_size.w: 1 for the car; moved: how far it went since the last frame; colour.w: 1 for glossy paint, with the sky's reflection as the game's cube map shows it
cbuffer C : register(b0) {
    float4 size, jitter;                     // width, height, near, far; jitter x, y
    float4 pos, right, up, fwd, ppos, pright, pup, pfwd, sun;   // right.w, up.w: tangents
    float4 mode;                             // x: box count, y: motion sign, z: 1 at night, w: 1 with a mountain, 2 with trees and grass in the wind, 3 with rough ground and the game's own shadows of everything
    Box box[8];
};
RWTexture2D<float4> colour : register(u0);
RWTexture2D<float> depth : register(u1);
RWTexture2D<float2> motion : register(u2);

// mode.w 4 to 6: seven times as bright around the sun as on the other side, as a clear sky is.
// mode.w 8: a road through a jungle under a closed roof of leaves. Only ahead, near the low sun, there is a hole with glaring sky.
float glow(float3 d) { if (mode.w == 8) return 1 + 40 * pow(saturate(dot(d, sun.xyz)), 24); return mode.w >= 4 && mode.w < 7 ? 1 + 6 * pow(saturate(dot(d, sun.xyz)), 6) : 1; }
float3 sky(float3 d) { return mode.z > 0 ? float3(0.004, 0.005, 0.01) : lerp(float3(0.55, 0.6, 0.65), float3(0.15, 0.3, 0.7), saturate(d.z)); }

// A rough mountainside from 60 m away up to 1.1 km, bumpy at several sizes like real terrain.
float ground(float2 p) {
    float k = saturate((p.y - 60) / 40);
    return max(p.y - 60, 0) * 0.45 + k * (9 * sin(p.x * 0.045) * sin(p.y * 0.05 + 1) + 3 * abs(sin(p.x * 0.21 + p.y * 0.13)) + 1.5 * abs(sin(p.x * 0.63 - p.y * 0.71)) + 0.4 * sin(p.x * 2.1 + p.y * 1.7));
}

// Rough ground nearby: ruts and bumps of up to 9 cm.
float rough(float2 p) { return 0.05 * sin(2.1 * p.x + 1.7 * p.y) + 0.025 * sin(5.3 * p.x - 3.1 * p.y) + 0.015 * sin(11 * p.x + 7 * p.y); }
bool shaded(float3 at, float3 n) {
    float3 o = at + n * 0.003;
    for (uint i = 0; i < uint(mode.x); ++i) {
        float3 a = (box[i].centre.xyz - box[i].half_size.xyz - o) / sun.xyz, b = (box[i].centre.xyz + box[i].half_size.xyz - o) / sun.xyz;
        float3 lo = min(a, b), hi = max(a, b);
        if (max(max(lo.x, max(lo.y, lo.z)), 0.001) < min(hi.x, min(hi.y, hi.z))) return true;
    }
    for (float s = 0.01; s < 1.5; s = s * 1.08 + 0.004) { float3 q = o + sun.xyz * s; if (q.z < rough(q.xy)) return true; }
    return false;
}

// Leaves and blades: upright cards one behind the other with holes in them, swaying. As in most games the wind isn't in the motion vectors.
uint mix_(uint a) { a ^= a >> 16; a *= 0x7feb352du; a ^= a >> 15; a *= 0x846ca68bu; return a ^ (a >> 16); }
bool leaf(float2 q, uint card) {
    if (q.y < 0 || q.y > 5) return false;
    bool grass = q.y < 0.5, tree = q.y > 1.8 && abs(frac(q.x / 7 + 0.37 * card) - 0.5) < 0.36;
    if (!grass && !tree) return false;
    q.x += 0.05 * q.y * sin(0.7 * jitter.z + card);
    int2 c = int2(floor(q / (grass ? float2(0.03, 0.5) : float2(0.09, 0.07))));
    uint h = mix_(uint(c.x * 73856093) ^ uint(c.y * 19349663) ^ (card * 83492791));
    return grass ? h % 3 == 0 && q.y < 0.15 + 0.35 * ((h >> 8) % 100) / 100 : h % 5 < 2;
}

// Leaves as wide as a hand is long up to half a metre: large even surfaces with gaps in between, swaying.
bool big_leaf(float2 q, uint card) {
    if (q.y < 0 || q.y > 6) return false;
    q += float2(0.06 * sin(0.5 * jitter.z + card), 0.04 * sin(0.8 * jitter.z + 2 * card)) * min(q.y, 1.5);
    float2 g = q / float2(0.5, 0.36); int2 c = int2(floor(g));
    uint h = mix_(uint(c.x * 73856093) ^ uint(c.y * 19349663) ^ (card * 83492791));
    return h % 3 == 0 && length((frac(g) - 0.5) * float2(1, 1.3)) < 0.5;
}
// mode.w 9: a road tunnel 10 m wide, with a row of small glaring lamps under the ceiling. The game lights road and walls with them by itself.
float tunnel_light(float3 at, float3 n) {
    float sum = 0;
    for (int k = -3; k <= 3; ++k) { float3 l = float3(0, (floor(at.y / 8) + k) * 8 + 1.25, 5.3) - at; float d2 = max(dot(l, l), 0.3); sum += 14 * saturate(dot(n, l) / sqrt(d2)) / d2; }
    return sum;
}
float forest_y(uint k) { return 9 * pow(1.207, k); }

[numthreads(8, 8, 1)]
void main(uint2 p : SV_DispatchThreadID) {
    if (any(p >= uint2(size.xy))) return;
    float2 uv = (p + 0.5 - jitter.xy) / size.xy;
    float3 d = fwd.xyz + right.xyz * ((2 * uv.x - 1) * right.w) + up.xyz * ((1 - 2 * uv.y) * up.w);
    float t = 1e9; float3 n = 0, alb = 0, moved = 0; float gloss = 0;
    if (d.z < -1e-5) { t = -pos.z / d.z; n = float3(0, 0, 1); alb = 0.3; if (t > 900) t = 1e9; }
    if (mode.w == 3 && d.z < -1e-5) {
        float a = max((0.1 - pos.z) / d.z, 0), b = (-0.1 - pos.z) / d.z, e = (b - a) / 96;
        for (uint k = 0; k < 96; ++k) { float3 q = pos.xyz + d * (a + e); if (q.z < rough(q.xy)) break; a += e; }
        b = a + e;
        for (uint j = 0; j < 12; ++j) { float m = 0.5 * (a + b); float3 q = pos.xyz + d * m; if (q.z < rough(q.xy)) b = m; else a = m; }
        t = b < 900 ? b : 1e9;
        float2 q = pos.xy + d.xy * t;
        n = normalize(float3(rough(q - float2(0.01, 0)) - rough(q + float2(0.01, 0)), rough(q - float2(0, 0.01)) - rough(q + float2(0, 0.01)), 0.02));
    }
    for (uint i = 0; i < uint(mode.x); ++i) {
        float3 a = (box[i].centre.xyz - box[i].half_size.xyz - pos.xyz) / d, b = (box[i].centre.xyz + box[i].half_size.xyz - pos.xyz) / d;
        float3 lo = min(a, b), hi = max(a, b);
        float near = max(lo.x, max(lo.y, lo.z)), far = min(hi.x, min(hi.y, hi.z));
        if (near > 0.05 && near < far && near < t) {
            t = near; alb = box[i].colour.rgb; moved = box[i].moved.xyz; gloss = box[i].colour.w;
            n = near == lo.x ? float3(-sign(d.x), 0, 0) : near == lo.y ? float3(0, -sign(d.y), 0) : float3(0, 0, -sign(d.z));
        }
    }
    if (mode.w == 2 && d.y > 1e-4) for (uint k = 0; k < 14; ++k) {
        float at_ = (5 + 0.7 * k - pos.y) / d.y;
        float3 q = pos.xyz + d * at_;
        if (at_ > 0 && at_ < t && leaf(q.xz, k)) { t = at_; n = normalize(float3(0, -0.6, 0.8)); alb = float3(0.08, 0.16, 0.05); moved = 0; gloss = 0; }
    }
    float kind = 0;   // for the test: 0.1 leaves, 0.2 far away
    if (mode.w == 7 && d.y > 1e-4) for (uint k = 0; k < 16; ++k) {   // a wood along the road, from 9 m to 150 m away
        float at_ = (forest_y(k) - pos.y) / d.y;
        float3 q = pos.xyz + d * at_;
        if (at_ > 0.3 && at_ < t && abs(q.x) > 4 && leaf(q.xz, k)) { t = at_; n = normalize(float3(0, -0.6, 0.8)); alb = float3(0.08, 0.16, 0.05); moved = 0; gloss = 0; kind = 0.1; }
    }
    if (mode.w == 8) {
        if (d.z > 1e-4) { float up_ = (6 - pos.z) / d.z; if (up_ < t && pos.y + d.y * up_ < 45) { t = up_; n = float3(0, 0, -1); alb = float3(0.05, 0.1, 0.03); moved = 0; gloss = 0; } }
        for (int side = -1; side <= 1; side += 2) for (uint k = 0; k < 5; ++k) {
            float at_ = (side * (3.5 + 0.5 * k) - pos.x) / d.x; float3 q = pos.xyz + d * at_;
            if (at_ > 0.3 && at_ < t && q.y < 45 && (k == 4 || big_leaf(q.yz, k + 7 * (side + 1)))) { t = at_; n = normalize(float3(-side * 0.8, 0, 0.6)); alb = float3(0.08, 0.16, 0.05); moved = 0; gloss = 0; kind = k == 4 ? 0.3 : 0.1; }
        }
    }
    if (mode.w == 9) {
        for (int side = -1; side <= 1; side += 2) { float at_ = (side * 5 - pos.x) / d.x; if (at_ > 0.05 && at_ < t) { t = at_; n = float3(-side, 0, 0); alb = float3(0.32, 0.3, 0.25); moved = 0; gloss = 0; kind = side < 0 ? 0.1 : 0.2; } }
        float up_ = (5.5 - pos.z) / d.z, end_ = ((d.y > 0 ? 260 : -60) - pos.y) / d.y;
        if (up_ > 0.05 && up_ < t) { t = up_; n = float3(0, 0, -1); alb = float3(0.32, 0.3, 0.25); moved = 0; gloss = 0; kind = 0.3; }
        if (end_ > 0.05 && end_ < t) { t = end_; n = float3(0, -sign(d.y), 0); alb = 0.2; moved = 0; gloss = 0; }
        if (kind == 0 && d.z < 0 && abs(pos.z + d.z * t) < 1e-3) { alb = 0.12; kind = 0.4; }
        float3 q = pos.xyz + d * t;
        if (kind == 0.3 && abs(q.x) < 0.12 && frac(q.y / 8) < 0.31) { kind = 0; alb = -60; }
    }
    if (mode.w == 1 || mode.w == 7) {
        float a = 2, b = 2;
        for (uint k = 0; k < 400 && b < 1500; ++k) { float3 q = pos.xyz + d * b; if (q.z < ground(q.xy)) break; a = b; b += max(0.15, 0.4 * (q.z - ground(q.xy))) + b * 0.001; }
        float3 e = pos.xyz + d * b;
        if (mode.w == 7 && t > 60) kind = 0.2;
        if (b < t && b < 1500 && e.y < 1100 && e.z < ground(e.xy)) {
            for (uint j = 0; j < 14; ++j) { float m = 0.5 * (a + b); float3 q = pos.xyz + d * m; if (q.z < ground(q.xy)) b = m; else a = m; }
            t = b; e = pos.xyz + d * t; moved = 0; if (mode.w == 7) kind = 0.2; alb = sin(e.x * 0.11) * sin(e.y * 0.09) > 0.2 ? float3(0.05, 0.07, 0.03) : float3(0.25, 0.22, 0.18);   // woods and rock
            n = normalize(float3(ground(e.xy - float2(0.1, 0)) - ground(e.xy + float2(0.1, 0)), ground(e.xy - float2(0, 0.1)) - ground(e.xy + float2(0, 0.1)), 0.2));
        }
    }
    if (t > 1e8) {
        // The sky moves with the camera's rotation only.
        float w = dot(d, pfwd.xyz);
        float2 q = float2(0.5 + 0.5 * dot(d, pright.xyz) / w / pright.w, 0.5 - 0.5 * dot(d, pup.xyz) / w / pup.w);
        colour[p] = float4(sky(normalize(d)) * glow(normalize(d)), 1); depth[p] = 0; motion[p] = (q - uv) * size.xy * mode.y;
        return;
    }
    float3 at = pos.xyz + d * t, e = at - moved - ppos.xyz;
    float w = dot(e, pfwd.xyz);
    float2 q = float2(0.5 + 0.5 * dot(e, pright.xyz) / w / pright.w, 0.5 - 0.5 * dot(e, pup.xyz) / w / pup.w);
    float lit = 1;   // the mountain's own shadow, as the game would draw it
    if ((mode.w == 1 || mode.w == 7) && at.y > 60) for (float s = 0.6; s < 120 && lit > 0; s *= 1.12) { float3 q = at + n * 0.3 + sun.xyz * s; if (q.z < ground(q.xy)) lit = 0; }
    if ((mode.w == 8 && at.y < 45) || mode.w == 9) lit = 0;
    if ((mode.w == 3 || (mode.w == 5 || mode.w == 6)) && shaded(at, n)) lit = 0;
    if (mode.w == 6 && gloss == 0) {   // cloth and grained plastic: a pattern a few pixels wide
        float3 k = 420 * at;
        alb *= 1 + 0.5 * (abs(n.z) > 0.5 ? sin(k.x) * sin(k.y) : abs(n.y) > 0.5 ? sin(k.x) * sin(k.z) : sin(k.y) * sin(k.z));
    }
    float3 light = sky(float3(0, 0, 0.5)) * lerp(0.35, 1, 0.5 + 0.5 * n.z) * (mode.w == 3 ? 1.7 : mode.w >= 4 && mode.w < 7 ? 1.82 : 1);   // no game's ambient light is exactly what BeamRT takes it for
    if (mode.z == 0) light += 3 * lit * saturate(dot(n, sun.xyz));
    if (mode.w == 9) light = 0.05 + tunnel_light(at, n);
    float3 c = alb * light;
    if (gloss > 0) { float3 v = normalize(d), m = reflect(v, n); c += (0.04 + 0.96 * pow(1 - saturate(-dot(v, n)), 5)) * (m.z > 0 ? sky(m) : 0.2 * sky(float3(0, 0, 0.5))); }
    if (mode.z > 0 && alb.r > 5) c = alb;   // a lamp
    if (alb.r < 0) c = -alb * float3(1, 0.9, 0.7);
    colour[p] = float4(c, kind);   // w: sky, for the test
    depth[p] = (size.z / t - size.z / size.w) / (1 - size.z / size.w);   // reversed: 1 near, 0 far
    motion[p] = (q - uv) * size.xy * mode.y;
}

// A stand-in for a denoiser that takes texture for noise: the average of 7 x 7 pixels. colour is the noisy light here, depth's place is not used.
RWTexture2D<float4> clean : register(u2);
[numthreads(8, 8, 1)]
void blur(uint2 p : SV_DispatchThreadID) {
    uint2 dim; colour.GetDimensions(dim.x, dim.y);
    if (any(p >= dim)) return;
    float4 sum = 0;
    for (int y = -3; y <= 3; ++y) for (int x = -3; x <= 3; ++x) sum += colour[clamp(int2(p) + int2(x, y), 0, int2(dim) - 1)];
    clean[p] = sum / 49;
}
