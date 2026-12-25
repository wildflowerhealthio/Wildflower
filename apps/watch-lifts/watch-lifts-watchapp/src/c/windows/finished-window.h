#pragma once

#include <pebble.h>

// Pushes the window shown once the workouts are finished: when they started
// and ended, how many sets each lifter entered, and that they are kept on the
// watch. While another session is waiting (s_has_waiting_session) it says so
// instead. Select held then asks "Discard these workouts?", and only Select
// held again discards them and takes that session; Select keeps them. For a
// second after the window is pushed, and after that question appears, Select
// does nothing, pressed or held: the window can appear unasked. Nothing else
// but Back does anything.
Window *finished_window_push(void);
