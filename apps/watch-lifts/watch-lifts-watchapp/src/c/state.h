#pragma once

#define PEOPLE_COUNT 2
#define EXERCISE_COUNT 5

extern char *s_exercises[EXERCISE_COUNT];
extern char *s_people_names[PEOPLE_COUNT];

// Each person's weight in pounds at each exercise, [person][exercise]: what
// the phone's settings page last sent, or the defaults until it has. Filled
// by state_load; change it only through state_set_weights, which persists it.
extern int s_weights[PEOPLE_COUNT][EXERCISE_COUNT];

// The most sets any exercise has; sizes the inner dimension of rep_count.
#define MAX_SETS 5

extern int s_set_counts[EXERCISE_COUNT];
extern int s_rep_count[PEOPLE_COUNT][EXERCISE_COUNT][MAX_SETS];

// Fills s_weights with the weights last persisted, or the defaults when none
// are, or what is persisted isn't the size s_weights is.
void state_load(void);

// Replaces s_weights with weights and persists them.
void state_set_weights(const int weights[PEOPLE_COUNT][EXERCISE_COUNT]);

// SKETCH (docs/Watch Session Explanation.md): what this header holds once the
// session takes the weights' place. Declarations only; nothing defines them
// yet, and everything above goes.

#include "session.h"
#include "workouts.h"

// The new persist keys, state.c's once built. 1 stays PersistKeyWeights'
// number for good: an installed watch still holds weights under it.
enum {
  // The session, as its SESSION_WIRE_SIZE wire bytes (session-wire.h): one
  // layout on arrival and at start. A value that doesn't decode is no session.
  PersistKeySession = 2,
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

// Whether the phone has ever sent a session this build decodes.
extern bool s_has_session;
// Only meaningful when s_has_session. Change them only through the state_*
// functions below, which persist them.
extern Session s_session;
extern Workouts s_workouts;

// What the watch does with a session the phone sends.
typedef enum {
  // It replaced the one held, with workouts not started: there was none, or
  // nobody had pressed start, or every finished workout was with the phone.
  SessionTaken = 0,
  // It is the session already held, sent again; nothing changes.
  SessionAlreadyHeld = 1,
  // Workouts are under way in another session. Nothing changes until the
  // lifter answers on the wrist (state_replace_session).
  SessionWaitsOnWorkoutsUnderway = 2,
  // Finished workouts are still waiting for the phone. Nothing changes; the
  // phone sends the session again after it confirms them.
  SessionWaitsOnPhone = 3,
} SessionArrival;

SessionArrival state_session_arrived(const Session *session);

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
