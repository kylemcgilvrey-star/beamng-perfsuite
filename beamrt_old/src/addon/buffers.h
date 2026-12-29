#pragma once
// Which of the game's render targets hold normals, albedo and roughness isn't documented, so nothing is guessed: targets of
// the depth buffer's size are listed as they turn up, normals are only used after they have proven themselves against
// the normals worked out from depth, and albedo or roughness only when the user picks them in the overlay.
#include "../core/conventions.hpp"
#include "../rt/frame_constants.h"
#include <d3d12.h>
#include <string>
#include <vector>

namespace brt::buffers {

struct Target {
    ID3D12Resource* res = nullptr;
    DXGI_FORMAT format{};
    unsigned width = 0, height = 0, ordinal = 0;   // ordinal: among targets with the same format and size, in order of creation
    bool readable = false;   // the game itself always leaves it readable for compute shaders, so no barrier of ours is needed
    float agreement = -1;    // as normals, -1 not judged
    NormalCode code = NormalCode::none;
    int judged = 0;          // frames
    std::string id() const;
};

void created(ID3D12Resource* r);
void destroyed(ID3D12Resource* r);
void barrier(ID3D12Resource* r, bool from_target, bool to_compute_readable, bool to_target);
std::vector<Target> list(unsigned width, unsigned height);
const char* format_name(DXGI_FORMAT f);

// One frame's choice. `slot`: which candidate is being judged, for judge().
struct Pick { ID3D12Resource *normal = nullptr, *albedo = nullptr, *material = nullptr; NormalCode code = NormalCode::none; bool judging = false; int roughness = 0, metal = 0; };
Pick pick(unsigned width, unsigned height);
void judge(ID3D12Resource* candidate, const std::vector<Sample>& samples, const std::vector<f4>& raw, const Camera& cam);

struct Roles { std::string albedo, material; int roughness = 0, metal = 0; bool auto_normals = true; };
Roles roles();
void set_roles(const Roles& r);

}  // namespace brt::buffers
