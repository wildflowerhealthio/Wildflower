#pragma once

#include <pebble.h>

#include "../log-view.h"

// Draws the line of view's log at index in area, the space it has now, over
// what is behind it: in full where the cursor is on it, and with the answer so
// far while it is changed.
void log_line_draw(GContext *ctx, const LogView *view, uint16_t index, GRect area);

// Draws exercise's heading at the top of area, as its line in the log is.
void log_line_draw_heading(GContext *ctx, GRect area, uint8_t exercise);
