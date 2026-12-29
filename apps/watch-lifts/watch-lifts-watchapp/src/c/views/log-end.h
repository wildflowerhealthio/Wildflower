#pragma once

#include <pebble.h>

#include "../log-view.h"

// Draws what the end of view's log has over its choices, in area: what is
// asked, the set under way with what the other lifter does meanwhile, or where
// there is nothing yet to choose, what the lifters wait for.
void log_end_draw(GContext *ctx, const LogView *view, GRect area, uint32_t now);
