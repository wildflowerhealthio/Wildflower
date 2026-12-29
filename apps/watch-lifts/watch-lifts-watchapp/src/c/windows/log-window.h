#pragma once

// The app's one window: the workouts as a log that unfolds (workout-log.h). The
// app closes with it.

void log_window_push(void);

// Shows the log from its end again: what the watch holds is something else.
void log_window_open_log(void);

// Shows what changed around the lifters, who stay where they are in the log
// (log_view_refresh).
void log_window_refresh(void);

// Finishes workouts that have timed out, sends them and shows them finished.
void log_window_finish_if_timed_out(void);
