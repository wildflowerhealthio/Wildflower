#pragma once

#include <pebble.h>

// Pushes the window shown once the workouts are finished: when they started
// and ended, and for each lifter whether their finished workout is waiting
// for the phone or on it. While one waits, Select held asks "Discard these
// workouts?", and only Select held again discards them
// (state_discard_finished_workouts): the way out when the phone is never
// coming back. Select keeps them. For a second after the window is pushed,
// and after that question appears, Select does nothing, pressed or held.
// Nothing else but Back does anything.
Window *finished_window_push(void);

// Draws the window again, when it is up: the phone has confirmed a workout.
void finished_window_refresh(void);
