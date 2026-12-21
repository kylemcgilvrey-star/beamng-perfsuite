// Which of two windows is the game's. Pure, tested on its own; used by game_window.hpp.
#pragma once

namespace pfs {

// The one known so far stays, unless it is gone or the other one is larger.
inline bool takes_over(bool known_alive, long long known_area, long long area) { return !known_alive || area > known_area; }

}  // namespace pfs
