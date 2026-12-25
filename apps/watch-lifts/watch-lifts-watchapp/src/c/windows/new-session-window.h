#pragma once

#include <pebble.h>

// Shows the question the waiting session (s_waiting_session) asks while
// workouts are under way, over whatever window is up: "New session from the
// phone. Keep entering this one?" Select, or Back, keeps the session held and
// its workouts, and the waiting session is not asked about again. Select held
// asks once more, "Discard these workouts?", and only Select held again
// discards them and takes the waiting session. For a second after either
// question appears Select does nothing, pressed or held: the first appears
// unasked, and the press may be meant for the window under it. While the
// question is already up, it is about whichever session is waiting when it is
// answered.
void new_session_window_show(void);

// Takes the question down, when it is up, answering nothing: the session it
// asked about is no longer waiting.
void new_session_window_hide(void);
