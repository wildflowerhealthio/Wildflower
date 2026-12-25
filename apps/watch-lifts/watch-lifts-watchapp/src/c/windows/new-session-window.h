#pragma once

#include <pebble.h>

// Shows the question the waiting session (s_waiting_session) asks while
// workouts are under way, over whatever window is up: "New session from the
// phone. Keep entering this one?" Select, or Back, keeps the session held and
// its workouts, and the waiting session is not asked about again; Select held
// discards them and takes it. While the question is already up, it is about
// whichever session is waiting when it is answered.
void new_session_window_show(void);
