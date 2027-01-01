#pragma once
// The game mod (mod/lua/ge/extensions/beamrt) sends camera, sun, cars and lamps over localhost UDP; the port goes to it
// through settings\beamrt\status.json in the user folder. Nothing ever leaves the PC.
#include "../core/scene_packet.hpp"
#include <string>

namespace brt::link {

void start();
void abandon();   // when the game quits
void stop();
// The packet `back` packets before the newest one; false when it isn't there any more. `newest` gets the newest number.
bool packet(unsigned back, ScenePacket& out, unsigned* newest = nullptr);
bool packet_number(unsigned n, ScenePacket& out);
bool wait_for(unsigned n, double ms);   // until packet n is here
double age();              // seconds since the last packet, 1e9 when none came
std::wstring user_folder(); // <user folder>\settings\beamrt\, empty until the mod has run
std::string mod_note();     // what the mod reports: Nova Overhaul, settings it changed
bool take_request(std::string& json);   // what the F3 menu asked for since the last call
void post_request(const std::string& json);
void set_status(const std::string& json_body);
void feed(const char* text); // for the tests

}  // namespace brt::link
