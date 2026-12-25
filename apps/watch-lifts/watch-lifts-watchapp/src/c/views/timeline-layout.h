#pragma once

#include <pebble.h>

#include "../timeline.h"
#include "../ui-constants.h"

// The measures and colours the parts of the timeline window share.

#define SIDE_BAR_WIDTH 30
#define TIMELINE_ROW_HEIGHT 25
// From the top line down: a row, the card, then rows to the bottom.
#define TIMELINE_CARD_TOP (TOP_LINE_HEIGHT + TIMELINE_ROW_HEIGHT)
#define TIMELINE_CARD_HEIGHT 128

// How much of the right end of a line the side bar's notch points into.
#define NOTCH_WIDTH 10

// The reps of a set that fell short.
#define SHORT_SET_COLOR GColorDarkCandyAppleRed

// The side bar and a question's card: yellow for past, green for now, blue
// for to come.
GColor timeline_place_color(StopPlace place);

// Text and icons on that colour.
GColor timeline_color_on_place(StopPlace place);

// A lifter's name on white.
GColor timeline_name_color(StopPlace place);

// A line of the card or of a row, from its margin to the side bar's, with the
// top of its capitals at cap_top.
GRect timeline_line(GRect area, int cap_top);
