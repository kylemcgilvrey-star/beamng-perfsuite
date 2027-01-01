#pragma once
// BeamNG Performance Suite link: the game's camera from the Lua mod (UDP on localhost), settings from the F3 menu and a
// status file for it. Files: <user folder>\settings\perfsuite\framewarp_request.json and framewarp_status.json.
#include "camera.h"

namespace r2w::link {

void start();
void abandon();  // when the game quits
void stop();  // outside the loader lock, before the add-on can be unloaded

// The camera the game last committed, for the picture DLSS is working on. False without a fresh one.
bool game_camera(camera::FrameCam& out, float aspect);

// Settings from the menu, applied on the present thread.
void apply_settings();

// A warp was aimed `lead` QPC ticks past its picture's camera; `kept` of it was left after the limits.
void note_lead(int64_t lead, float kept, float uncovered);

}  // namespace r2w::link
