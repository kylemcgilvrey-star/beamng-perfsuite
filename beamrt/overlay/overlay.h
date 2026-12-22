#pragma once
namespace reshade::api { struct effect_runtime; }
namespace brt::overlay {
void draw(reshade::api::effect_runtime* rt);       // every frame: keys, the window, the one-line error
void draw_tab(reshade::api::effect_runtime* rt);   // the same pages as a tab in ReShade's own menu
}
