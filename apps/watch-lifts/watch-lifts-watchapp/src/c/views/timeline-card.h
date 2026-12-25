#pragma once

#include <pebble.h>

#include "../timeline-view.h"
#include "../timeline.h"

// Draws the stop the lifters are at, while nothing is asked about it: a set's
// exercise with the rest before it, its lifter, its load or its reps; an
// exercise's name and each lifter's sets there; the start; or the finish.
void timeline_card_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
);
