// The ray tracing. DXR 1.1 ray queries: every ray below walks an acceleration structure on the RT cores.
#include "common.hlsli"

struct Hit { bool ok, car, plate; float t; float3 radiance, normal, albedo, incoming; };   // incoming: indirect light arriving there, negative when unknown

// Whether the current ray starts on scenery. On a car, the discs of one panel stick out past its edge and would shade the next.
static bool FromScenery = false;
// Shadow rays shrink the discs by a random amount, so their round edges become a soft blur instead of a row of circles.
static float DiscScale = 1;

// A disc of the cache. The first stretch of a ray belongs to the exact screen mesh, or a surface would shadow itself.
bool disc(uint slot, float3 o, float3 d, float tmin, float tmax, out float t) {
    UBUF(Geom, BRT_B_GEOM); UBUF(Lit, BRT_B_LIGHT);
    Geom g = b_BRT_B_GEOM[slot];
    float r = unpack_rgbr(b_BRT_B_LIGHT[slot].rgb_radius).w;
    float edge = r * DiscScale;
    float3 n = unpack_oct(g.normal);
    float dn = dot(d, n);
    t = dot(g.pos - o, n) / (abs(dn) > 1e-5 ? dn : 1e-5);
    float3 e = o + d * t - g.pos;
    // A ray leaving rough ground passes the neighbouring discs from close by, mostly from behind where they stick out:
    // they are pieces of the surface it started on. On hillsides these were taken for shadow casters.
    float plane = abs(t * dn);
    if (slot < BRT_WORLD_SLOTS && plane < (dn > 0 ? 2 : 0.5) * r) return false;
    // Seen from the road, a car's panel close by is another surface: that keeps the contact under bumpers and sills.
    // The scenery's own discs are too coarse for that.
    float skip = FromScenery && slot >= BRT_WORLD_SLOTS && plane > 0.35 * r ? 0 : 2 * r;
    return t > max(tmin, skip) && t < tmax && dot(e, e) < edge * edge;
}

// The underside of a car is hardly ever seen. Without it, rays from the road went into the body and found the lit roof
// from inside. A plate at the height of the sills stands in for it: 13% of the height, or 18 cm for a normal car.
// Karts and crawlers are open between body and wheels. Where the picture shows something behind the plate there is none.
bool see_through(uint i, float3 l) {   // l: a place on the plate, in the car's space
    SRV2(float, BRT_T_LINEAR);
    float3 q = to_screen(F.veh_pos[i].xyz - F.cam_pos.xyz + veh_dir_out(i, l));
    if (q.z < 0.05 || any(q.xy <= 0) || any(q.xy >= 1)) return false;
    return t_BRT_T_LINEAR.Load(int3(q.xy * F.size.xy, 0)) > q.z * 1.01 + 0.02;
}
bool underbody(float3 o, float3 d, float tmax, out float t, out uint car) {
    t = tmax; car = 0;
    for (uint i = 0; i < F.counts.x; ++i) {
        float3 h = F.veh_half[i].xyz;
        if (F.veh_half[i].w == 0) continue;
        float dz = veh_dir_in(i, d).z, oz = to_vehicle(i, o).z, plate = clamp(0.26 * h.z, 0.12, 0.5) - h.z;
        if (dz <= 1e-4 || oz >= plate) continue;
        float at = (plate - oz) / dz;
        float3 l = to_vehicle(i, o + d * at);
        if (at >= t || abs(l.x) >= 0.9 * h.x || abs(l.y) >= 0.92 * h.y) continue;
        // Only from above: a low camera looks in under the sill of any car. The change is random per ray, so nothing pops. What hides one side of a car, a seat or a wheel, is
        // often not in the way of the other side, and cars are the same on both.
        float3 from = to_vehicle(i, 0) - l;
        uint s = asuint(d.x) ^ asuint(d.y) * 31u; pcg(s);
        if (from.z > lerp(0.15, 0.25, rnd(s)) * length(from) && (see_through(i, l) || see_through(i, float3(-l.x, l.yz)))) continue;
        t = at; car = i + 1;
    }
    return car != 0;
}

#define WALK(q) while (q.Proceed()) if (q.CandidateType() == CANDIDATE_PROCEDURAL_PRIMITIVE) { float t; \
    if (disc(q.CandidateInstanceID() + q.CandidatePrimitiveIndex(), q.CandidateObjectRayOrigin(), q.CandidateObjectRayDirection(), q.RayTMin(), q.CommittedRayT(), t)) q.CommitProceduralPrimitiveHit(t); }

RayDesc make_ray(float3 o, float3 d, float tmax) { RayDesc r; r.Origin = o; r.Direction = d; r.TMin = 0.001; r.TMax = tmax; return r; }

// Foliage around this place of the picture, 0 to 1. Its shadows are left to the game's shadow maps.
float frayed(float2 uv) {
    SRV2(uint, BRT_T_MASK); SRV2(float, BRT_T_FRAY);
    uint m = t_BRT_T_MASK.Load(int3(min(uint2(saturate(uv) * F.size.xy), F.size.xy - 1), 0));
    if (m >= 1 && m <= BRT_VEHICLES) return 0;
    float2 q = saturate(uv) * F.size.xy / 8 - 0.5, f = frac(q);
    int2 a = int2(floor(q)), last = int2((F.size.xy + 7) / 8) - 1;
    float4 v = float4(t_BRT_T_FRAY.Load(int3(clamp(a, 0, last), 0)), t_BRT_T_FRAY.Load(int3(clamp(a + int2(1, 0), 0, last), 0)),
                      t_BRT_T_FRAY.Load(int3(clamp(a + int2(0, 1), 0, last), 0)), t_BRT_T_FRAY.Load(int3(clamp(a + 1, 0, last), 0)));
    return lerp(lerp(v.x, v.y, f.x), lerp(v.z, v.w, f.x), f.y);
}

// chance: as in visible_on_screen. Behind foliage the discs decide, which are averages over time and hold still.
bool visible(float3 o, float3 d, float tmax, uint mask, float chance) {
    float under; uint car;
    if (underbody(o, d, tmax, under, car)) return false;
    RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_SKIP_CLOSEST_HIT_SHADER> q;
    q.TraceRayInline(Scene, RAY_FLAG_NONE, mask, make_ray(o, d, tmax));
    WALK(q)
    if (q.CommittedStatus() == COMMITTED_NOTHING) return true;
    if (q.CommittedStatus() != COMMITTED_TRIANGLE_HIT || frayed(to_screen(o + d * q.CommittedRayT()).xy) <= chance) return false;
    RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_SKIP_CLOSEST_HIT_SHADER | RAY_FLAG_SKIP_TRIANGLES> again;
    again.TraceRayInline(Scene, RAY_FLAG_NONE, mask & ~BRT_MASK_SCREEN, make_ray(o, d, tmax));
    WALK(again)
    return again.CommittedStatus() == COMMITTED_NOTHING;
}

// Against the screen mesh alone. It has no discs, so the RT cores finish the ray without asking the shader in between.
// Only a ray stopped by foliage goes again and passes it by. chance: random, so that the border between the two is soft.
// Gives the distance to what is in the way, tmax when nothing is. Without the plate under cars: the game's shadow has the real shape.
float blocked_on_screen(float3 o, float3 d, float tmax, float chance) {
    RayQuery<RAY_FLAG_SKIP_CLOSEST_HIT_SHADER | RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_SKIP_PROCEDURAL_PRIMITIVES> q;
    q.TraceRayInline(Scene, RAY_FLAG_NONE, BRT_MASK_SCREEN, make_ray(o, d, tmax));
    q.Proceed();
    if (q.CommittedStatus() == COMMITTED_NOTHING) return tmax;
    if (frayed(to_screen(o + d * q.CommittedRayT()).xy) <= chance) return q.CommittedRayT();
    RayQuery<RAY_FLAG_SKIP_CLOSEST_HIT_SHADER | RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_SKIP_PROCEDURAL_PRIMITIVES> again;
    again.TraceRayInline(Scene, RAY_FLAG_NONE, BRT_MASK_SCREEN, make_ray(o, d, tmax));
    while (again.Proceed())
        if (again.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE && frayed(to_screen(o + d * again.CandidateTriangleRayT()).xy) <= chance) again.CommitNonOpaqueTriangleHit();
    return again.CommittedStatus() == COMMITTED_NOTHING ? tmax : again.CommittedRayT();
}

Hit closest(float3 o, float3 d, float tmax) {
    Hit h = (Hit)0;
    RayQuery<RAY_FLAG_NONE> q;
    q.TraceRayInline(Scene, RAY_FLAG_NONE, 0xff, make_ray(o, d, tmax));
    WALK(q)
    float under; uint car; bool inside = false;
    bool plate = underbody(o, d, tmax, under, car), any_ = q.CommittedStatus() != COMMITTED_NOTHING;
    // Something really seen near the plate, a low bumper or the underside itself, is better than the plate.
    if (plate && (!any_ || q.CommittedRayT() > under + 0.3)) {
        h.ok = h.car = true; h.t = under; h.normal = -veh_z(car - 1); h.albedo = 0.08; h.radiance = 0; h.plate = true;   // its light comes with the next bounce
        return h;
    }
    if (!any_) { h.t = SKY_DISTANCE; return h; }
    h.ok = true; h.t = q.CommittedRayT(); h.incoming = -1;
    if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {   // on screen: the picture itself has the light
        SRV2(float4, BRT_T_HDR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(uint, BRT_T_MASK);
        uint2 p = min(uint2(saturate(to_screen(o + d * h.t).xy) * F.size.xy), F.size.xy - 1);
        h.radiance = t_BRT_T_HDR.Load(int3(p, 0)).rgb;
        h.normal = t_BRT_T_NORMAL.Load(int3(p, 0)).xyz;
        h.albedo = t_BRT_T_DIFFUSE.Load(int3(p, 0)).rgb;
        uint m = t_BRT_T_MASK.Load(int3(p, 0)); inside = m > 0 && m < 254;
        float3 in_;
        if (remembered(p, dot(o + d * h.t, F.cam_fwd.xyz), in_)) h.incoming = in_;
    } else {
        UBUF(Geom, BRT_B_GEOM); UBUF(Lit, BRT_B_LIGHT);
        uint slot = q.CommittedInstanceID() + q.CommittedPrimitiveIndex();
        Lit l = b_BRT_B_LIGHT[slot];
        h.radiance = unpack_rgbr(l.rgb_radius).rgb; h.albedo = unpack_rgb8(l.albedo); h.normal = unpack_oct(b_BRT_B_GEOM[slot].normal);
        inside = slot >= BRT_WORLD_SLOTS;
        float4 in_ = unpack_rgbr(l.incoming);
        if (in_.w > 0) h.incoming = in_.rgb;
        if (inside) h.normal = veh_dir_out((slot - BRT_WORLD_SLOTS) / BRT_VEHICLE_SLOTS, h.normal);
    }
    h.car = inside;
    // Only the lit side was ever seen. From behind, scenery is taken to be half as bright; the inside of a car is dark.
    if (dot(h.normal, d) > 0) { h.normal = -h.normal; h.radiance *= inside ? 0.05 : 0.5; if (inside) { h.albedo = min(h.albedo, 0.1); h.incoming *= 0.05; } }
    return h;
}

struct Surface { bool sky; float3 rel, normal, view; float dist, rough; float3 diffuse, spec; bool coat; uint mask; float3 lit; };
Surface surface(uint2 p) {
    SRV2(float4, BRT_T_HDR); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_NORMAL); SRV2(float4, BRT_T_DIFFUSE); SRV2(float4, BRT_T_SPECULAR); SRV2(uint, BRT_T_MASK);
    Surface s;
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    float4 n = t_BRT_T_NORMAL.Load(int3(p, 0)), d = t_BRT_T_DIFFUSE.Load(int3(p, 0)), c = t_BRT_T_HDR.Load(int3(p, 0));
    s.sky = c.a > 0.5; s.lit = c.rgb; s.rel = view_ray(pixel_uv(p)) * w; s.dist = length(s.rel); s.view = -s.rel / max(s.dist, 1e-4);
    s.normal = n.xyz; s.rough = n.w; s.diffuse = d.rgb; s.coat = d.a > 0.5; s.spec = t_BRT_T_SPECULAR.Load(int3(p, 0)).rgb; s.mask = t_BRT_T_MASK.Load(int3(p, 0));
    return s;
}
// The screen mesh is coarser than the pixels, so rays start about one of its cells above the surface.
float3 lift(Surface s) { return s.rel + s.normal * (0.004 + s.dist * F.cam_up.w * F.trace.w / F.size.y * 1.5) + s.view * 0.002; }

// Whether the game has this place in the sun, 0 to 1. A pixel alone can't tell: pale stone in shade is as bright as asphalt in
// the sun. Next to sunlit ground of its kind it can. Drawing a shadow where there is one already makes darker patches in it.
float sunlit(uint2 p, Surface s) {
    SRV2(float4, BRT_T_HDR); SRV2(float4, BRT_T_NORMAL); SRV2(float, BRT_T_LINEAR); SRV2(uint, BRT_T_MASK);
    float here = luminance(s.lit) / dot(s.normal, F.sun.xyz), most = here;
    float3 t, b; basis(s.normal, t, b);
    for (uint i = 0; i < 32; ++i) {   // rings of 0.5, 1.4, 3.7 and 10 m on the surface
        float a = i * 0.785398 + (i / 8) * 0.39, r = 0.5 * pow(2.72, i / 8);
        float3 q = to_screen(s.rel + (t * cos(a) + b * sin(a)) * r);
        if (q.z < 0.05 || any(q.xy < 0) || any(q.xy >= 1)) continue;
        int3 at = int3(q.xy * F.size.xy, 0);
        [branch] if (abs(t_BRT_T_LINEAR.Load(at) - q.z) > 0.1 * q.z + 0.1) continue;   // another surface
        float3 n = t_BRT_T_NORMAL.Load(at).xyz;
        [branch] if (dot(n, s.normal) < 0.7 || t_BRT_T_MASK.Load(at) != s.mask) continue;
        most = max(most, luminance(t_BRT_T_HDR.Load(at).rgb) / max(dot(n, F.sun.xyz), 0.2));
    }
    return smoothstep(0.4, 0.65, here / max(most, 1e-5));
}

// ---- shadows: one ray per pixel towards the sun or one of the lamps, picked by how much light each is likely to give
[numthreads(8, 8, 1)]
void shadows(uint2 p : SV_DispatchThreadID) {
    if (any(p >= F.size.xy)) return;
    UAV2(float2, BRT_T_SHADOW);
    u_BRT_T_SHADOW[p] = float2(1, 0);
    Surface s = surface(p);
    if (s.sky) return;
    FromScenery = s.mask == 0;
    uint seed = seed_of(p, 1);
    float total = 0, reach = 0; float3 dir = 0; bool sun = false;
    if (flag(BRT_F_SUN) && F.sun_color.w > 0 && s.dist < F.ranges.w) {
        float w = luminance(F.sun_color.rgb) * saturate(dot(s.normal, F.sun.xyz));
        if (w > 0) { total = w; sun = true; dir = cone_dir(F.sun.xyz, F.sun.w, rnd2(seed)); reach = 500; }
    }
    bool local = flag(BRT_F_LOCAL) && (F.counts.z == 2 || (F.counts.z == 1 && s.mask == 1));
    for (uint i = 0; local && i < F.counts.y; ++i) {
        float3 l = F.light_pos[i].xyz - F.cam_pos.xyz - s.rel;
        float d2 = max(dot(l, l), 0.01), d = sqrt(d2);
        if (d > F.light_pos[i].w) continue;
        l /= d;
        float cone = F.light_dir[i].w <= -1 ? 1 : smoothstep(F.light_dir[i].w, lerp(F.light_dir[i].w, 1, 0.3), dot(-l, F.light_dir[i].xyz));
        float fade = saturate(1 - d2 / (F.light_pos[i].w * F.light_pos[i].w));
        float w = luminance(F.light_col[i].rgb) * saturate(dot(s.normal, l)) * cone * fade * fade / d2;
        float pick = rnd(seed); float2 r = rnd2(seed);
        if (w <= 0) continue;
        total += w;
        if (pick * total < w) { sun = false; float size = 0.08; dir = cone_dir(l, d / sqrt(d2 + size * size), r); reach = max(d - 0.15, 0.02); }   // a lamp 16 cm wide gives the penumbra
    }
    if (total <= 0) return;
    // The sun: the game's shadow maps know all sides of everything, the screen mesh only the ones in view. Long shadows from it
    // have holes that move with the camera, and lie as darker patches inside the game's own. So the rays add what shadow maps
    // lack, contact and fine detail, and fade with the distance to what is in the way. Lamps often cast no shadow in the game, so they use the
    // discs too, except those of the car the ray starts on.
    uint mask = 0xff;
    if (s.mask >= 1 && s.mask <= BRT_VEHICLES) mask &= ~BRT_MASK_VEHICLE(s.mask - 1);
    DiscScale = lerp(0.45, 1.1, rnd(seed));
    float v = 1; bool open = true;   // open: nothing in the way at any distance
    if (dot(dir, s.normal) > 0) {
        float3 o = lift(s);
        float chance = rnd(seed);
        if (frayed(pixel_uv(p)) > chance) v = 1;
        else if (sun) {
            float t = blocked_on_screen(o, dir, reach, chance), len = F.rays.w * 0.001 * clamp(s.dist / 25, 1, 4);   // longer far off, where shadow maps are coarse and pixels large
            open = t >= reach;
            v = open ? 1 : smoothstep(0.35 * len, len, t);
            // Where one cell of the mesh spans much of that length along the ground, or the light only grazes the surface,
            // the mesh shadows itself, differently every frame.
            float cell = 2 * s.dist * F.cam_up.w * F.trace.w / F.size.y / max(dot(s.normal, s.view), 0.02);
            v = lerp(v, 1, max(smoothstep(0.4, 1.5, cell / len), 1 - smoothstep(0.05, 0.2, dot(s.normal, F.sun.xyz))));
            if (v < 1) v = lerp(1, v, sunlit(p, s));
        }
        else if (!visible(o, dir, reach, mask, chance)) { v = 0; open = false; }
    }
    if (sun) v = lerp(v, 1, smoothstep(0.5, 1, s.dist / F.ranges.w));   // the game's own cascades take over here
    u_BRT_T_SHADOW[p] = float2(v, open ? 1 : 0.5);
}

// Which pixel of a reduced-rate cell is traced this frame. The combine pass repeats this.
uint2 pick_pixel(uint2 cell, uint scale, uint salt) {
    if (scale == 1) return cell;
    uint s = seed_of(cell, salt);
    return min(cell * scale + uint2(rnd2(s) * scale), F.size.xy - 1);
}

float3 radiance_or_sky(Hit h, float3 d) { return h.ok ? h.radiance : sky(d); }

[numthreads(8, 8, 1)]
void reflections(uint2 cell : SV_DispatchThreadID) {
    uint scale = F.trace.x;
    if (any(cell * scale >= F.size.xy)) return;
    UAV2(float4, BRT_T_REFLECT);
    uint2 p = pick_pixel(cell, scale, 2);
    Surface s = surface(p);
    u_BRT_T_REFLECT[cell] = float4(0, 0, 0, -1);
    if (s.sky || (s.rough > F.strength.z && !s.coat)) return;   // -1: the combine pass takes the diffuse light instead
    FromScenery = s.mask == 0;
    uint seed = seed_of(p, 3);
    float3 o = lift(s), got = 0; float dist = 0;
    // Coated paint has two layers. Either both are traced, or one is picked by how much it reflects.
    float base_rough = s.coat ? 0.4 : s.rough, top = s.coat ? saturate(EnvBRDFApprox2(0.04, s.rough * s.rough, dot(s.normal, s.view)).g / max(s.spec.g, 1e-4)) : 1;
    bool both = s.coat && flag(BRT_F_BOTH_LOBES);
    bool first_is_top = both || rnd(seed) < top;
    for (uint i = 0; i < (both ? 2u : 1u); ++i) {
        bool is_top = i == 0 && first_is_top;
        float rough = is_top ? s.rough : base_rough, weight = both ? (is_top ? top : 1 - top) : 1;
        float3 h = ggx_half(s.normal, s.view, rough * rough, rnd2(seed)), d = reflect(-s.view, h);
        if (dot(d, s.normal) <= 0.01) d = normalize(d - s.normal * (dot(d, s.normal) - 0.02));
        // A wide lobe blurs far things away anyway, so its rays are shorter.
        Hit r = closest(o, d, lerp(F.ranges.x, min(F.ranges.x, 60), saturate(rough / max(F.strength.z, 0.05))));
        got += radiance_or_sky(r, d) * weight;
        if (i == 0) dist = r.t;
    }
    u_BRT_T_REFLECT[cell] = float4(got, dist);
}

// The last bounce isn't traced: the light arriving there is remembered from earlier frames, on the screen or with the
// disc. That light holds all its own bounces, costs no ray, and being an average it adds no noise.
float3 gi_path(float3 o, float3 n, float2 start, inout uint seed, out float first) {
    float3 light = 0, carry = 1; first = SKY_DISTANCE;
    uint traced = max(F.trace.z, 2) - 1;
    for (uint b = 0; b < traced; ++b) {
        float3 d = cosine_dir(n, b == 0 ? start : rnd2(seed));
        Hit h = closest(o, d, b == 0 ? F.ranges.y : F.ranges.z);
        // What a hit shows already holds the game's direct light there, so each bounce adds the light arriving at the last hit.
        light += carry * radiance_or_sky(h, d);
        if (b == 0) first = h.t;
        if (!h.ok) break;
        carry *= h.albedo;
        if (h.plate && b + 1 == traced && traced < 5) ++traced;   // nothing is known about the plate: it needs its bounce
        else if (b + 1 == traced) {
            float3 flat_ = game_ambient(h.normal);
            if (F.trace.z > 1 && all(h.incoming >= 0)) light += carry * h.incoming - min(carry * flat_, light * 0.8);
            break;
        }
        if (b >= 1) {   // Russian roulette after the first bounce
            float q = clamp(max(carry.r, max(carry.g, carry.b)), 0.05, 0.95);
            if (rnd(seed) > q) break;
            carry /= q;
        }
        o = o + d * h.t + h.normal * (0.01 + 0.002 * h.t); n = h.normal; FromScenery = !h.car;
        // The light from further bounces replaces the ambient light the game had put there.
        light -= min(carry * game_ambient(n), light * 0.8);
    }
    return min(max(light, 0), 1000);
}

// More rays where light comes in through gaps: under and around cars, in shade, indoors, at night. The choice must not
// depend on what the rays find, or the average would lean to one side.
uint gi_rays(Surface s, uint2 p) {
    float open = luminance(s.lit) / max(luminance(s.diffuse * game_ambient(s.normal)), 1e-5);
    float dark = 1 - smoothstep(1.2, 2.5, open);
    // Black asphalt in the sun looks like something pale in shade. The sun's own ray, already traced, tells them apart.
    SRV2(float2, BRT_T_SHADOW);
    if (flag(BRT_F_SUN) && F.sun_color.w > 0 && dot(s.normal, F.sun.xyz) > 0.1 && s.dist < F.ranges.w * 0.8 && t_BRT_T_SHADOW.Load(int3(p, 0)).y > 0.75
        && luminance(s.lit) > 0.35 * luminance(game_ambient(s.normal))) dark = 0;
    // In shade but under an open sky, like the far side of a hill: earlier frames found as much light there as nothing in the way
    // would let through. One ray does, and a forest or a cloudy day no longer costs four times as much as a sunny field.
    float3 before;
    if (dark > 0 && remembered(p, dot(s.rel, F.cam_fwd.xyz), before)) {
        float r = luminance(before) / max(luminance(game_ambient(s.normal)), 1e-5);
        dark *= 1 - smoothstep(0.7, 0.9, r) * (1 - smoothstep(1.3, 2, r));
    }
    for (uint i = 0; i < F.counts.x; ++i) {
        if (F.veh_half[i].w == 0) continue;
        float3 h = F.veh_half[i].xyz, q = abs(to_vehicle(i, s.rel)) - h;
        if (q.x < 0.6 && q.y < 0.6 && q.z < 0.3 && to_vehicle(i, s.rel).z < 0.1 * h.z) dark = 1;
    }
    if (in_cabin(s.rel)) dark = 1;
    dark *= 1 - smoothstep(120, 300, s.dist);
    return max(uint(round(lerp(float(F.rays.x), float(F.rays.y), dark))), 1);
}

[numthreads(8, 8, 1)]
void diffuse(uint2 cell : SV_DispatchThreadID) {
    uint scale = F.trace.y;
    if (any(cell * scale >= F.size.xy)) return;
    UAV2(float4, BRT_T_GI); UAV2(float4, BRT_T_KEEP_NEW);
    u_BRT_T_KEEP_NEW[cell] = 0;
    uint2 p = pick_pixel(cell, scale, 4);
    Surface s = surface(p);
    if (s.sky || traced_share(s.dist) <= 0) { u_BRT_T_GI[cell] = float4(s.sky ? 0 : game_ambient(s.normal), SKY_DISTANCE); return; }
    uint seed = seed_of(p, 5), rays = gi_rays(s, p);
    bool cabin = in_cabin(s.rel), rest = scale == 1 && ((p.x + p.y + F.size.z) & 1) != 0;   // rest: the other pixels' turn
    // Far away the dark line where something meets the ground is only a pixel or two wide, and a neighbour's light would wash it out:
    // there every pixel is traced. The change is scattered over 50 to 80 m, so it doesn't draw a line on the ground.
    uint side = p.x * 7919u + p.y * 16381u; side = pcg(side);
    if (rest && !cabin && rays <= F.rays.x && dot(s.rel, F.cam_fwd.xyz) < 50 + 30 * float(side & 1023) / 1023) { u_BRT_T_GI[cell] = float4(0, 0, 0, -1); return; }   // the combine pass asks a neighbour
    float4 had = 0;
    if (cabin) {
        SRV2(float4, BRT_T_KEEP_OLD); SRV2(float4, BRT_T_LIGHT_OLD); SRV2(float2, BRT_T_MV);
        float w = dot(s.rel, F.cam_fwd.xyz); float2 q = float2(p) + 0.5 + t_BRT_T_MV.Load(int3(p, 0));
        if (F.rays.z == scale && all(q >= 0) && all(q < float2(F.size.xy))) {
            int3 c = int3(uint2(q) / scale, 0);
            if (abs(t_BRT_T_LIGHT_OLD.Load(c).w - w) < 0.03 * w + 0.01) had = t_BRT_T_KEEP_OLD.Load(c);
        }
        if (rest && had.w >= 4) { u_BRT_T_KEEP_NEW[cell] = had; u_BRT_T_GI[cell] = float4(had.rgb, 1); return; }
        if (had.w >= 4) rays = min(rays, 2);   // it holds enough of them already
    }
    float3 o = lift(s), sum = 0; float first = SKY_DISTANCE;
    float2 start = rnd2(seed);   // the rays of one pixel spread evenly (R2 sequence); from pixel to pixel it stays white noise
    // In a car few rays find a window. There each pixel goes on with its own sequence from frame to frame and keeps the last ones:
    // the same rays then show far more of the windows, which leaves Ray Reconstruction something to work with. Nothing is
    // mixed between pixels, that is its job.
    if (cabin) { uint h = p.x + p.y * 16381u; pcg(h); h ^= p.y * 0xC2B2AE35u; pcg(h); start = frac(rnd2(h) + ((F.size.z >> (scale == 1 ? 1 : 0)) & 1023) * rays * float2(0.7548776662, 0.5698402910)); }
    for (uint r = 0; r < rays; ++r) { float t; FromScenery = s.mask == 0; sum += gi_path(o, s.normal, frac(start + r * float2(0.7548776662, 0.5698402910)), seed, t); first = min(first, t); }
    sum /= rays;
    if (cabin) {
        float n = min(had.w + 1, 14);
        sum = lerp(had.rgb, sum, 1 / n);
        u_BRT_T_KEEP_NEW[cell] = float4(sum, n);
    }
    u_BRT_T_GI[cell] = float4(sum, first);
}

// Averages the light over time for the bounces of the next frame. The picture itself never shows this average, so what
// it is late with, or gets wrong at an edge, only reaches the picture weakened by one more bounce.
[numthreads(8, 8, 1)]
void remember(uint2 cell : SV_DispatchThreadID) {
    uint scale = F.trace.y;
    if (any(cell * scale >= F.size.xy)) return;
    UAV2(float4, BRT_T_LIGHT_NEW); SRV2(float4, BRT_T_GI); SRV2(float, BRT_T_LINEAR); SRV2(float4, BRT_T_HDR);
    uint2 p = pick_pixel(cell, scale, 4);
    float w = t_BRT_T_LINEAR.Load(int3(p, 0));
    if (t_BRT_T_HDR.Load(int3(p, 0)).a > 0.5) { u_BRT_T_LIGHT_NEW[cell] = 0; return; }
    float3 now = 0, before; float n = 0;
    int2 last = int2((F.size.xy + scale - 1) / scale) - 1;
    for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) {
        int2 c = int2(cell) + int2(x, y);
        if (any(c < 0) || any(c > last)) continue;
        if (abs(t_BRT_T_LINEAR.Load(int3(pick_pixel(c, scale, 4), 0)) - w) > 0.05 * w + 0.05) continue;
        float4 g = t_BRT_T_GI.Load(int3(c, 0));
        if (g.w < 0) continue;
        now += g.rgb; ++n;
    }
    bool known = remembered(p, w, before);
    if (n > 0) now = known ? lerp(before, now / n, 0.12) : now / n;
    else { SRV2(float4, BRT_T_NORMAL); now = known ? before : game_ambient(t_BRT_T_NORMAL.Load(int3(p, 0)).xyz); }
    u_BRT_T_LIGHT_NEW[cell] = float4(min(now, 1000), w);
}
