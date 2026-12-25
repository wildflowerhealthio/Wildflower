#pragma once

#include <pebble.h>

// Pushes the window shown while the watch holds no session, which says how to
// send one. No button but Back does anything.
Window *no_session_window_push(void);
