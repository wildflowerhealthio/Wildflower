#pragma once

#include <stdbool.h>

#include "session.h"

// Whether the watch holds a session: the phone has sent one this build
// decodes, now or in an earlier run.
extern bool s_has_session;
// Only meaningful when s_has_session. Filled by state_load; change it only
// through state_session_arrived, which persists it.
extern Session s_session;

// Fills s_has_session and s_session from what is persisted: no session when
// none is, or what is there doesn't decode.
void state_load(void);

// What the watch does with a session the phone sends.
typedef enum {
  // It replaced the one held, or there was none: it is now s_session, and
  // persisted.
  SessionTaken = 0,
  // It is the session already held, sent again; nothing changes.
  SessionAlreadyHeld = 1,
} SessionArrival;

SessionArrival state_session_arrived(const Session *session);

// SKETCH (docs/Watch Session Explanation.md): what this header gains once
// sets are entered on the wrist (#1901 to #1903). Declarations only; nothing
// defines them yet.

#include "workouts.h"

// The persist keys after the session's, state.c's once built.
enum {
  // Whose workouts the next keys hold and how far they are: the session's id,
  // the WorkoutsPhase, started_at and received_by_phone. Workouts under
  // another session's id are no workouts.
  PersistKeyWorkoutsProgress = 3,
  // Each lifter's Workout, 216 bytes: this key for the first lifter, the next
  // for the second. Written for the one lifter an entry changes.
  PersistKeyWorkoutOfFirstLifter = 4,
  PersistKeyWorkoutOfSecondLifter = 5,
  // The WakeupId of the rest vibration scheduled, so any change to the
  // workouts, in this run or the next, can cancel it.
  PersistKeyRestWakeup = 6,
};

// Only meaningful when s_has_session. Change it only through the state_*
// functions below, which persist it.
extern Workouts s_workouts;

// SessionArrival gains two cases, and SessionTaken then also means the
// workouts were not started: nobody had pressed start, or every finished
// workout was with the phone.
//   SessionWaitsOnWorkoutsUnderway: workouts are under way in another
//     session. Nothing changes until the lifter answers on the wrist
//     (state_replace_session).
//   SessionWaitsOnPhone: finished workouts are still waiting for the phone.
//     Nothing changes; the phone sends the session again after it confirms
//     them.

// Takes session whatever is held, discarding workouts under way or waiting,
// and with them the rest wakeup.
void state_replace_session(const Session *session);

// After any change to s_workouts (a set entered, a sit-out, an entry taken
// back, start, finish, a time-out, a discard): persists what changed, lifter's
// Workout and the progress, then cancels the rest wakeup and schedules the
// one rest_vibration_at now gives, if any.
void state_workouts_changed(uint8_t lifter);

// Marks lifter's finished workout as kept by the phone, and persists it.
void state_finished_workout_received(uint8_t lifter);
