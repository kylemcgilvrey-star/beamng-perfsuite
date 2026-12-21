// BeamNG opens small extra windows with a swap chain of their own (its floating tool windows). Only the game's window counts.
#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <atomic>

#include "window_choice.hpp"

namespace pfs {

inline long long window_area(HWND w) {
    RECT r = {};
    return w && GetClientRect(w, &r) ? static_cast<long long>(r.right) * r.bottom : 0;
}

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