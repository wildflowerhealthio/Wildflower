#pragma once

#include <pebble.h>

#include "../session.h"

// Draws the plates that go on each side of the bar for load, in the first of
// these that fits line's width: in full, then in short, then in smaller type.
// When none does, the weight a side, "158.75/side", so no plate is ever cut off
// unseen.
void set_load_draw_plates(GContext *ctx, GRect line, const Session *session, Load load);

// Draws a set to load and lift in the largest type of the card, "60 lb x 5".
// Where that is too wide for line the load's number stays as large, and its
// unit and the reps after it are as large as what is left of line allows.
void set_load_draw_large(
  GContext *ctx,
  GRect line,
  const Session *session,
  const PlannedExercise *planned
);
