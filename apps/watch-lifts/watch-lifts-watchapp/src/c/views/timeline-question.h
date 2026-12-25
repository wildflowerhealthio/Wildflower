#pragma once

#include <pebble.h>

#include "../timeline-view.h"
#include "../timeline.h"

// Draws what view asks about its stop, in place of timeline_card_draw's card
// and filled with the side bar's colour: the answer so far as the largest type,
// and for the set under way, how long it has taken at now.
void timeline_question_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
);
