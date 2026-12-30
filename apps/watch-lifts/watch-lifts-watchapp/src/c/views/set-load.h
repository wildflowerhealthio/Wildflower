#pragma once

#include <pebble.h>

#include "../session.h"

// Draws how the bar is loaded for load, in the first of these that fits line's
// width: in full, "52.5 a side", then in short, "52.5/side", then that in
// smaller type.
void set_load_draw_bar_loading(GContext *ctx, GRect line, const Session *session, Load load);

// Draws a set to load and lift in the largest type of the card, "60 lb x 5".
// Where that is too wide for line the load's number stays as large, and its
// unit and the reps after it are as large as what is left of line allows.
void set_load_draw_large(
  GContext *ctx,
  GRect line,
  const Session *session,
  const PlannedExercise *planned
);
