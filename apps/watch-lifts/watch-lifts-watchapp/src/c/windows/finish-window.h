#pragma once

#include <pebble.h>

// Pushes the summary shown before the workouts are finished, over the
// exercise window: under each exercise, the reps of each set each lifter
// entered, with a dash for a set asked for and not entered. It has no
// heart-rate and clock bar, so three exercises of two lifters fit without
// scrolling. Select finishes the workouts, but for the moment after the window
// appears, when it would be the second half of a double press; Up and Down scroll an exercise at
// a time when there are more than fit; Back returns to the exercise window,
// where the menu can still take an entry back.
Window *finish_window_push(void);
