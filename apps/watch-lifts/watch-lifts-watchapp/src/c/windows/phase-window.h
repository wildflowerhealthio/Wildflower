#pragma once

#include <stdbool.h>

// Replaces every window with the one for where the workouts are: the session
// window while they are not started or the watch holds no session, the
// exercise window while they are under way (with the finish window over it
// when no set is left), and the finished window after. Back on any of the
// three leaves the app.
void phase_window_show(void);

// Finishes workouts still under way more than 12 hours after their start,
// and then shows the finished window. Returns whether it did: every press
// that would change the workouts or finish them begins with it, and does
// nothing more when it returns true.
bool phase_window_show_if_timed_out(void);
