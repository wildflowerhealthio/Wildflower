#pragma once

#include <pebble.h>

// Pushes the window shown until the workouts start. It shows the session the
// watch holds, the lifters as its title and under it each exercise with what
// each lifter is asked for; or, while the watch holds none, how to send one.
// Up and Down scroll the exercises; Select starts the workouts of the session
// held.
Window *session_window_push(void);
