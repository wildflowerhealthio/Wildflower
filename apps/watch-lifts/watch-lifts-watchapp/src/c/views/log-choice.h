#pragma once

#include <pebble.h>

#include "../log-view.h"

// Draws the choice of view's log at index in area, the space it has now, over
// what is behind it. A set is its card once area is tall enough for one.
void log_choice_draw(GContext *ctx, const LogView *view, uint16_t index, GRect area, uint32_t now);
