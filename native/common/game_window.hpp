// BeamNG opens small extra windows with a swap chain of their own (its floating tool windows). Only the game's window counts.
#pragma once
#include <windows.h>

#include <atomic>

namespace pfs {

inline long long window_area(HWND w) {
    RECT r = {};
    return w && GetClientRect(w, &r) ? static_cast<long long>(r.right) * r.bottom : 0;
}

// Which of two windows is the game's: the one known so far, unless it is gone or the other one is larger.
inline bool takes_over(bool known_alive, long long known_area, long long area) { return !known_alive || area > known_area; }

inline bool is_game_window(void* handle) {
    static std::atomic<HWND> known{nullptr};
    const HWND w = static_cast<HWND>(handle), k = known.load();
    if (w == k) return true;
    if (k && IsIconic(k)) return false;  // minimised: no size to compare
    if (!takes_over(k && IsWindow(k), window_area(k), window_area(w))) return false;
    known = w;
    return true;
}

}  // namespace pfs