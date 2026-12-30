#pragma once

#include <pebble.h>

#include "../rest.h"

// The line across the top: the time, or in its place how long rest has run at
// now unless that is NULL, a blue mark after it when has_new_plan,
// and at its right the heart rate. Draws it over the first LOG_TOP_LINE_HEIGHT
// of ctx's layer, as wide as width.
// SKETCH (#1936). warm_up, unless NULL, is in the time's place before either.
void top_line_draw(
  GContext *ctx,
  int width,
  const Rest *rest,
  const char *warm_up,
  bool has_new_plan,
  uint32_t now
);

// Whether the heart rate subscription is set up. While it isn't, the line says
// "Error" in place of the heart rate. Starts out true.
void top_line_set_heart_rate_available(bool available);

// Draws the window again: the time or the heart rate has changed.
void top_line_refresh(void);
