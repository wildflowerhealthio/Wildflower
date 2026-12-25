#pragma once

#include <pebble.h>

// Pushes the window sets are entered on while workouts are under way: the
// exercise under way as its title and, under it, a half for each lifter, the
// half of the lifter whose turn it is filled; a lifter alone has the whole of
// it. Select enters the turn's set at the reps shown and the turn passes,
// but for a second after the window is pushed, so a double press of start is
// not a set; Down takes one off the reps to enter and Up puts one back, up to
// the reps asked for; Select held opens the menu. When the last set is entered the
// finish window opens over it, and with no set left Select opens it again.
Window *exercise_window_push(void);
