// ReShade events that are only listened to while something needs them. ReShade translates every draw, barrier and binding of the
// game for its listeners, on the game's own recording threads, so an idle listener costs frame rate too.
#pragma once
#include <reshade.hpp>

namespace pfs {

// open() while the add-on loads, close() while it unloads, listen() only on the present thread.
// Changing ReShade's list while other threads walk through it is safe for two reasons (ReShade 6.9.1, addon_manager): a walk
// takes its length once at the start, and the list never moves in memory, because open() already made it as long as it gets.
// A walk during a change can call a listener twice or once more, so callbacks have to take that.
template <reshade::addon_event ev> struct LiveEvent {
    using Callback = typename reshade::addon_event_traits<ev>::decl;
    Callback callback;
    bool on = false;
    void open() { reshade::register_event<ev>(callback); on = true; }
    void close() { if (on) reshade::unregister_event<ev>(callback); on = false; }
    void listen(bool wanted) {
        if (wanted == on) return;
        if (wanted) reshade::register_event<ev>(callback); else reshade::unregister_event<ev>(callback);
        on = wanted;
    }
};

}  // namespace pfs
