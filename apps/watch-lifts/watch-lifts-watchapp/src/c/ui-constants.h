#pragma once

#include <pebble.h>

extern const int title_bar_height;
extern const int stats_bar_height;
// The margin left and right of everything between the two bars.
extern const int side_margin;

// Text that is a label for what is beside it, and the rule between rows.
#define QUIET_TEXT_COLOR GColorDarkGray
#define RULE_COLOR GColorLightGray
// The half of the lifter whose turn it is, and the row a menu is on.
#define TURN_FILL_COLOR GColorBlue
#define TURN_TEXT_COLOR GColorWhite
