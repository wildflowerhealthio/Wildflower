#include <pebble.h>

#include "phase-window.h"
#include "exercise-window.h"
#include "finish-window.h"
#include "finished-window.h"
#include "session-window.h"
#include "../finished-workout-sender.h"
#include "../state.h"

void phase_window_show(void) {
  window_stack_pop_all(false);
  if (!s_has_session || s_workouts.phase == WorkoutsNotStarted) {
    session_window_push();
  } else if (s_workouts.phase == WorkoutsFinished) {
    finished_window_push();
  } else {
    exercise_window_push();
    Turn turn;
    if (!workouts_turn(&s_session, &s_workouts, &turn)) {
      finish_window_push();
    }
  }
}

bool phase_window_show_if_timed_out(void) {
  if (!state_finish_timed_out_workouts((uint32_t)time(NULL))) {
    return false;
  }
  finished_workout_sender_send_unconfirmed();
  phase_window_show();
  return true;
}
