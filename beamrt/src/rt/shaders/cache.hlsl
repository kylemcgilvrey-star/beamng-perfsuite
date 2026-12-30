// Surfaces seen before, kept as small discs in a hash table, so rays that leave the screen still find something.
// One table for the scenery in world space and one per vehicle in its own space.
#include "common.hlsli"

static const float NEVER = asfloat(0x7fc00000);   // a box starting with NaN is left out of the acceleration structure

// Mixed after each number: with a plain XOR of the three, two cells could share both their place and their key.
uint hash3(int3 c, uint salt) { uint s = salt; pcg(s); s ^= uint(c.x); s = pcg(s); s ^= uint(c.y); s = pcg(s); s ^= uint(c.z); return pcg(s); }

[numthreads(8, 8, 1)]
void insert(uint2 block : SV_DispatchThreadID) {
    // One random pixel of every 4 x 4 each frame.
    uint s = seed_of(block, 11);
    uint2 p = block * 4 + uint2(rnd2(s) * 4);
    if (any(p >= F.size.xy)) return;
    SRV2(uint, BRT_T_MASK); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE);
    uint mask = t_BRT_T_MASK.Load(int3(p, 0));
    if (mask >= 254) return;   // sky, and movers without a box of their own: they would leave ghosts behind
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    float3 rel = view_ray(pixel_uv(p)) * w, n = t_BRT_T_NORMAL.Load(int3(p, 0)).xyz;
    float dist = length(rel);
    if (dist > F.strength.w || dot(n, -rel / dist) < 0.08) return;   // too flat an angle to place a disc well

    float cell; float3 at, nn; uint base, count, salt;
    if (mask == 0) {
        float level = clamp(floor(log2(max(dist / 18, 1))), 0, 4);
        // Leaves have no surface to follow, and thousands of small pieces in the air cost every ray that passes. A few large ones do.
        if (dist > 14 && softness(p, w, mask) > 0.5) level = min(level + 1, 4);
        cell = 0.25 * exp2(level); at = rel + F.cam_pos.xyz; nn = n; base = 0; count = BRT_WORLD_SLOTS; salt = uint(level);
    } else {
        bool close = (mask == 1 && in_cabin(rel) && dist < 2.5) || (mask >= 1 && F.veh_half[mask - 1].x < 0.55 && dist < 20);   // 12 cm pieces stick out over every edge of a dashboard, and make a motorbike a wall
        cell = close ? 0.05 : 0.12; at = to_vehicle(mask - 1, rel); nn = veh_dir_in(mask - 1, n);
        base = BRT_WORLD_SLOTS + (mask - 1) * BRT_VEHICLE_SLOTS; count = BRT_VEHICLE_SLOTS; salt = (close ? 40 : 7) + mask;
    }
    // The two sides of a thin wall must not share a disc.
    float3 m = abs(nn);
    uint side = m.x > m.y && m.x > m.z ? (nn.x > 0 ? 1 : 2) : m.y > m.z ? (nn.y > 0 ? 3 : 4) : (nn.z > 0 ? 5 : 6);
    uint h = hash3(int3(floor(at / cell)), salt * 8 + side), key = hash3(int3(floor(at / cell)), salt * 8 + side + 977) | 1;

    UBUF(uint, BRT_B_KEYS); UBUF(Geom, BRT_B_GEOM); UBUF(Lit, BRT_B_LIGHT);
    uint slot = ~0u, oldest = 0, age = 0, old_key = 0; bool fresh = false;
    for (uint i = 0; i < 6 && slot == ~0u; ++i) {
        uint k = base + (h + i) % count, was;
        InterlockedCompareExchange(b_BRT_B_KEYS[k], 0, key, was);
        if (was == 0 || was == key) { slot = k; fresh = was == 0; }
        else { uint a = F.size.z + 1 - b_BRT_B_LIGHT[k].stamp; if (a > age) { age = a; oldest = k; old_key = was; } }
    }
    if (slot == ~0u) {
        if (age < 120) return;
        slot = oldest; fresh = true;
        uint was; InterlockedCompareExchange(b_BRT_B_KEYS[slot], old_key, key, was);
        if (was != old_key) return;   // another pixel took it this frame: with its key and our surface, a disc would hang in the air
    }
    // The first pixel this frame writes the disc; the others leave it alone.
    uint before;
    InterlockedExchange(b_BRT_B_LIGHT[slot].stamp, F.size.z + 1, before);
    if (before == F.size.z + 1) return;
    fresh = fresh || before == 0;
    float3 rgb = scene(p);
    float radius = cell * 0.75, blend = fresh ? 1 : mask ? 0.5 : 0.15;
    if (!fresh) {
        Geom g = b_BRT_B_GEOM[slot];
        if (distance(g.pos, at) > 2 * cell) { g.pos = at; g.normal = pack_oct(nn); blend = 1; }   // never blend two places
        at = lerp(g.pos, at, blend);
        nn = normalize(lerp(unpack_oct(g.normal), nn, blend) + 1e-5);
        rgb = lerp(unpack_rgbr(b_BRT_B_LIGHT[slot].rgb_radius).rgb, rgb, blend);
    }
    Geom o; o.pos = at; o.normal = pack_oct(nn);
    b_BRT_B_GEOM[slot] = o;
    b_BRT_B_LIGHT[slot].rgb_radius = pack_rgbr(rgb, radius);
    float3 in_ = 0;
    uint2 kept = b_BRT_B_LIGHT[slot].incoming;
    if (remembered(p, w, in_)) {
        float4 had = unpack_rgbr(kept);
        kept = pack_rgbr(fresh || had.w == 0 ? in_ : lerp(had.rgb, in_, 0.2), 1);
    } else if (fresh) kept = 0;
    b_BRT_B_LIGHT[slot].incoming = kept;
    b_BRT_B_LIGHT[slot].albedo = pack_rgb8(t_BRT_T_DIFFUSE.Load(int3(p, 0)).rgb);
}

// Drops what is no longer there and writes the boxes for the acceleration structures. P.a: vehicles whose slots start over.
[numthreads(64, 1, 1)]
void maintain(uint slot : SV_DispatchThreadID) {
    slot += P.b;   // a part of the scenery or one vehicle per dispatch
    if (slot >= BRT_SLOTS) return;
    UBUF(uint, BRT_B_KEYS); UBUF(Geom, BRT_B_GEOM); UBUF(Lit, BRT_B_LIGHT); UBUF(float, BRT_B_AABB);
    SRV2(float, BRT_T_LINEAR);
    uint veh = slot < BRT_WORLD_SLOTS ? 0 : 1 + (slot - BRT_WORLD_SLOTS) / BRT_VEHICLE_SLOTS;
#ifdef BRT_PARK_EMPTY   // Mesa's software driver tests every NaN box against every ray; a point under the ground does no harm there
    float3 lo = veh ? float3(0, 0, -4) : F.cam_pos.xyz - float3(0, 0, 40), hi = lo;
#else
    // NaN in min.x alone, as the DXR spec words it: with NaN in all six, Microsoft's WARP lost the valid boxes as well.
    float3 lo = float3(NEVER, 0, 0), hi = 0;
#endif
    if (b_BRT_B_KEYS[slot] != 0) {
        Geom g = b_BRT_B_GEOM[slot]; Lit l = b_BRT_B_LIGHT[slot];
        float3 n = unpack_oct(g.normal), pos = g.pos;
        float r = unpack_rgbr(l.rgb_radius).w;
        float3 rel = veh ? F.veh_pos[veh - 1].xyz - F.cam_pos.xyz + veh_dir_out(veh - 1, pos) : pos - F.cam_pos.xyz;
        bool gone = flag(BRT_F_RESET) || l.stamp == 0 || length(rel) > F.strength.w * 1.25;
        if (veh) gone = gone || (P.a >> (veh - 1) & 1) || (F.size.z + 1 - l.stamp > 600 && !(veh == 1 && flag(BRT_F_INSIDE)));   // from inside, the roof and the outside are only remembered
        // Pieces up to 6 m across, taken from far away, stick out of rough ground once the camera is near. Finer ones are there by then.
        gone = gone || (!veh && r > 0.2 && length(rel) < 6 * (r / 0.1875));
        float3 q = to_screen(rel);
        // Looking straight through where the disc should be: a car drove off, or a panel moved.
        if (!gone && q.z > 0.3 && all(q.xy > 0.002) && all(q.xy < 0.998)) {
            uint2 px = uint2(q.xy * F.size.xy);
            float seen = t_BRT_T_LINEAR.Load(int3(px, 0));
            float3 wn = veh ? veh_dir_out(veh - 1, n) : n;
            gone = seen > q.z + 2 * r + 0.03 * q.z && dot(wn, -normalize(rel)) > 0.15;
        }
        // The coarse pieces make room where the camera sees the place from inside: fine ones follow.
        if (veh == 1 && r > 0.05 && in_cabin(rel) && length(rel) < 2.3 && q.z > 0.05 && all(q.xy > 0) && all(q.xy < 1))
            gone = gone || abs(t_BRT_T_LINEAR.Load(int3(q.xy * F.size.xy, 0)) - q.z) < 0.04 + r * 0.5;
        if (gone) { b_BRT_B_KEYS[slot] = 0; b_BRT_B_LIGHT[slot].stamp = 0; }
        else { float3 e = r * sqrt(saturate(1 - n * n)) + 0.004; lo = pos - e; hi = pos + e; }
    }
    b_BRT_B_AABB[slot * 6 + 0] = lo.x; b_BRT_B_AABB[slot * 6 + 1] = lo.y; b_BRT_B_AABB[slot * 6 + 2] = lo.z;
    b_BRT_B_AABB[slot * 6 + 3] = hi.x; b_BRT_B_AABB[slot * 6 + 4] = hi.y; b_BRT_B_AABB[slot * 6 + 5] = hi.z;
}
