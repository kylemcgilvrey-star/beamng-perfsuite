#include "../rt/d3d_calls.h"
#include "buffers.h"
#include "log.hpp"
#include <map>

namespace brt::buffers {
namespace {

struct Entry { Target t; unsigned order = 0; bool left_target = false, bad = false; NormalScore score; };
std::mutex g_mutex;
std::map<ID3D12Resource*, Entry> g_all;
unsigned g_order = 0;
Roles g_roles;
ID3D12Resource* g_normal = nullptr;

float3 decode(f4 t, NormalCode k, const Camera& c) {
    const bool unorm = k == NormalCode::world_unorm || k == NormalCode::view_unorm || k == NormalCode::view_yup_unorm;
    float3 v = unorm ? float3{t.x * 2 - 1, t.y * 2 - 1, t.z * 2 - 1} : float3{t.x, t.y, t.z};
    if (k == NormalCode::world_oct || k == NormalCode::view_oct) {
        const float x = t.x * 2 - 1, y = t.y * 2 - 1;
        v = {x, y, 1 - std::fabs(x) - std::fabs(y)};
        const float f = std::clamp(-v.z, 0.f, 1.f);
        v.x += v.x >= 0 ? -f : f;
        v.y += v.y >= 0 ? -f : f;
    }
    if (k == NormalCode::view_unorm || k == NormalCode::view_snorm || k == NormalCode::view_oct) v = c.right * v.x + c.fwd * v.y + c.up * v.z;
    if (k == NormalCode::view_yup_unorm) v = c.right * v.x + c.up * v.y - c.fwd * v.z;
    return normalize(v);
}

// A normal needs three channels, or two for the octahedral kind.
bool could_be_normal(DXGI_FORMAT f) {
    switch (f) {
    case DXGI_FORMAT_R8G8B8A8_UNORM: case DXGI_FORMAT_R8G8B8A8_SNORM: case DXGI_FORMAT_R8G8B8A8_TYPELESS: case DXGI_FORMAT_B8G8R8A8_UNORM:
    case DXGI_FORMAT_R10G10B10A2_UNORM: case DXGI_FORMAT_R10G10B10A2_TYPELESS: case DXGI_FORMAT_R16G16B16A16_FLOAT: case DXGI_FORMAT_R16G16B16A16_SNORM:
    case DXGI_FORMAT_R16G16B16A16_UNORM: case DXGI_FORMAT_R16G16_UNORM: case DXGI_FORMAT_R16G16_SNORM: case DXGI_FORMAT_R16G16_FLOAT: case DXGI_FORMAT_R11G11B10_FLOAT:
        return true;
    default: return false;
    }
}

void number() {
    std::map<std::string, unsigned> n;
    std::vector<Entry*> v;
    for (auto& [r, e] : g_all) v.push_back(&e);
    std::sort(v.begin(), v.end(), [](Entry* a, Entry* b) { return a->order < b->order; });
    for (auto* e : v) { e->t.ordinal = 0; e->t.ordinal = n[e->t.id() + std::to_string(e->t.width) + "x" + std::to_string(e->t.height)]++; }
}

}  // namespace

std::string Target::id() const { return std::string(format_name(format)) + "#" + std::to_string(ordinal); }

const char* format_name(DXGI_FORMAT f) {
    switch (f) {
#define F(x) case DXGI_FORMAT_##x: return #x;
    F(R8G8B8A8_UNORM) F(R8G8B8A8_UNORM_SRGB) F(R8G8B8A8_SNORM) F(R8G8B8A8_TYPELESS) F(B8G8R8A8_UNORM) F(R10G10B10A2_UNORM) F(R10G10B10A2_TYPELESS)
    F(R16G16B16A16_FLOAT) F(R16G16B16A16_SNORM) F(R16G16B16A16_UNORM) F(R16G16B16A16_TYPELESS) F(R16G16_FLOAT) F(R16G16_UNORM) F(R16G16_SNORM) F(R11G11B10_FLOAT)
    F(R8_UNORM) F(R8G8_UNORM) F(R16_FLOAT) F(R32_FLOAT) F(R32_TYPELESS) F(D32_FLOAT) F(R32G32B32A32_FLOAT) F(R24G8_TYPELESS) F(D24_UNORM_S8_UINT) F(R32G8X24_TYPELESS)
#undef F
    default: { static thread_local char b[16]; std::snprintf(b, sizeof(b), "format%d", int(f)); return b; }
    }
}

void created(ID3D12Resource* r) {
    if (!r) return;
    const auto d = desc_of(r);
    if (d.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D || !(d.Flags & D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET) || d.SampleDesc.Count != 1 || d.DepthOrArraySize != 1 || d.Width < 640 || d.Height < 360) return;
    std::lock_guard<std::mutex> lock(g_mutex);
    Entry e;
    e.t.res = r; e.t.format = d.Format; e.t.width = unsigned(d.Width); e.t.height = d.Height;
    e.order = g_order++;
    g_all[r] = e;
    number();
}
void destroyed(ID3D12Resource* r) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_normal == r) g_normal = nullptr;
    if (g_all.erase(r)) number();
}
void barrier(ID3D12Resource* r, bool from_target, bool readable, bool to_target) {
    if (to_target || (!from_target && readable)) return;   // nothing new, and a frame has thousands of these
    std::lock_guard<std::mutex> lock(g_mutex);
    const auto i = g_all.find(r);
    if (i == g_all.end()) return;
    Entry& e = i->second;
    if (from_target) e.left_target = true;
    if (!readable) e.bad = true;   // one path that leaves it in another state is enough not to touch it
    e.t.readable = e.left_target && !e.bad;
}

std::vector<Target> list(unsigned w, unsigned h) {
    std::lock_guard<std::mutex> lock(g_mutex);
    std::vector<std::pair<unsigned, Target>> v;
    for (auto& [r, e] : g_all) if (e.t.width == w && e.t.height == h) v.push_back({e.order, e.t});
    std::sort(v.begin(), v.end(), [](auto& a, auto& b) { return a.first < b.first; });
    std::vector<Target> out;
    for (auto& p : v) out.push_back(p.second);
    return out;
}

Pick pick(unsigned w, unsigned h) {
    std::lock_guard<std::mutex> lock(g_mutex);
    Pick p;
    Entry* next = nullptr;
    for (auto& [r, e] : g_all) {
        if (e.t.width != w || e.t.height != h || !e.t.readable) continue;
        const std::string id = g_roles.albedo.empty() && g_roles.material.empty() ? std::string() : e.t.id();   // every frame, for dozens of buffers
        if (!g_roles.albedo.empty() && id == g_roles.albedo) p.albedo = r;
        if (!g_roles.material.empty() && id == g_roles.material) { p.material = r; p.roughness = g_roles.roughness; p.metal = g_roles.metal; }
        if (r == g_normal) { p.normal = r; p.code = e.t.code; }
        else if (could_be_normal(e.t.format) && e.t.judged < 90 && (!next || e.t.judged > next->t.judged)) next = &e;
    }
    if (!g_roles.auto_normals) { p.normal = nullptr; p.code = NormalCode::none; return p; }
    if (!p.normal && next) { p.normal = next->t.res; p.judging = true; }
    return p;
}

void judge(ID3D12Resource* r, const std::vector<Sample>& s, const std::vector<f4>& raw, const Camera& cam) {
    std::lock_guard<std::mutex> lock(g_mutex);
    const auto i = g_all.find(r);
    if (i == g_all.end()) return;
    Entry& e = i->second;
    for (size_t k = 0; k < s.size() && k < raw.size(); ++k) {
        if (length(s[k].normal) < 0.5f) continue;
        e.score.n += 1;
        for (size_t c = 1; c < size_t(NormalCode::count); ++c) { const float a = dot(decode(raw[k], NormalCode(c), cam), s[k].normal); if (std::isfinite(a)) e.score.sum[c] += a; }
    }
    ++e.t.judged;
    const NormalCode best = e.score.best(&e.t.agreement);
    if (best != NormalCode::none && !g_normal) {
        e.t.code = best;
        g_normal = r;
        info("normal buffer found: %s %ux%u, encoding %d, agreement %.3f", e.t.id().c_str(), e.t.width, e.t.height, int(best), double(e.t.agreement));
    }
}

Roles roles() { std::lock_guard<std::mutex> lock(g_mutex); return g_roles; }
void set_roles(const Roles& r) { std::lock_guard<std::mutex> lock(g_mutex); g_roles = r; }

}  // namespace brt::buffers
