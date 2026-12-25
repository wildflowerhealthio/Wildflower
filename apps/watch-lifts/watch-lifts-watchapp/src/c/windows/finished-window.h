#pragma once

#include <pebble.h>

// Pushes the window shown once the workouts are finished: when they started
// and ended, how many sets each lifter entered, and that they are kept on the
// watch until the phone sends another session. No button but Back does
// anything.
Window *finished_window_push(void);
