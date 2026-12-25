#pragma once

#include <pebble.h>

// Pushes the window the lifters are on from the session's arrival until the
// workouts are finished: the workouts as one line of stops (timeline.h), the
// stop they are at on a card, one row of the stop before above it and the next
// ones below. timeline-view.h says what each press does. Whatever is asked is
// asked on the card, so no press is lost to a window opening, and a press while
// the stops slide counts as any other.
Window *timeline_window_push(void);
