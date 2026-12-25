#pragma once

#include <pebble.h>

#include "../timeline-view.h"
#include "../timeline.h"

// Draws the bar beside the timeline, in the colour of the stop on the card:
// a notch pointing at the card, and level with Select an icon of what Select
// does, or none where it does nothing. While something is asked the notch goes,
// the icon is a tick, once there is an answer to give, and an arrow by Up and
// by Down says each changes the answer.
void side_bar_draw(GContext *ctx, const Timeline *timeline, const TimelineView *view, GRect bar);
