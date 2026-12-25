#pragma once

#include <pebble.h>

#include "../timeline-view.h"
#include "../timeline.h"

// Draws the stops above and below the card, a row each. Below the turn that is
// now is the other lifter's next set, when theirs is the turn after, with
// their own rest counting up at now.
void timeline_rows_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
);
