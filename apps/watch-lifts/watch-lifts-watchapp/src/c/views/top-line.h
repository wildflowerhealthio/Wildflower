#pragma once

#include <pebble.h>

// The line across the top of every window: the time, or rest in its
// place unless that is NULL, and at its right the heart rate. Draws it over the
// first TOP_LINE_HEIGHT of ctx's layer, as wide as width.
void top_line_draw(GContext *ctx, int width, const char *rest);

// Whether the heart rate subscription is set up. While it isn't, the line says
// "Error" in place of the heart rate. Starts out true.
void top_line_set_heart_rate_available(bool available);

// Draws the window on top again: the time or the heart rate has changed. A
// window under it draws both afresh as it comes back.
void top_line_refresh(void);
