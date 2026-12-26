#pragma once

#include <pebble.h>

#include "log-layout.h"

#define SIDE_BAR_WIDTH 28
// The margin left and right of everything beside the side bar.
#define SIDE_MARGIN 7

// Text that is a label for what is beside it, or past.
#define QUIET_TEXT_COLOR GColorDarkGray
// The reps of a set that fell short.
#define SHORT_SET_COLOR GColorDarkCandyAppleRed

// Behind what can be chosen, and behind a set under way.
#define CHOICE_COLOR GColorMintGreen
#define UNDER_WAY_COLOR GColorIslamicGreen
// Behind a line of the log the cursor is on, and one being changed.
#define PAST_COLOR GColorPastelYellow
#define CHANGED_COLOR GColorChromeYellow
// The plan that arrived while workouts are under way, by name and by its mark.
#define NEW_PLAN_COLOR GColorCobaltBlue
