#pragma once

#include <pebble.h>

// Pushes the app's first window and returns it. It shows the session the
// watch holds, the lifters as its title and under it each exercise with what
// each lifter is asked for; or, while the watch holds none, how to send one.
// Up and Down scroll the exercises; Select does nothing.
Window *session_window_push(void);

// Redraws the window from s_has_session and s_session, scrolled to the top:
// call it after state_session_arrived takes a session.
void session_window_reload(Window *window);
