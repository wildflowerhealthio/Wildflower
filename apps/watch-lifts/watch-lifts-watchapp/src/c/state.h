#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// Whether the watch holds a session: the phone has sent one this build
// decodes, now or in an earlier run.
extern bool s_has_session;
// Only meaningful when s_has_session. Filled by state_load; change it only
// through state_session_arrived and state_replace_session, which persist it.
extern Session s_session;
// The workouts entered in s_session; only meaningful when s_has_session.
// Filled by state_load; change it only through the state_* functions below,
// which persist what they change.
extern Workouts s_workouts;

// Fills s_has_session, s_session and s_workouts from what is persisted: no
// session when none is, or what is there doesn't decode; workouts not started
// unless what is persisted is this session's workouts, whole.
void state_load(void);

// What the watch does with a session the phone sends.
typedef enum {
  // It replaced the one held, or there was none: it is now s_session, with
  // workouts not started, and persisted. The one held had workouts not
  // started or finished.
  SessionTaken = 0,
  // It is the session already held, sent again; nothing changes.
  SessionAlreadyHeld = 1,
  // Workouts are under way in the session held. Nothing changes until the
  // lifter answers on the wrist (state_replace_session).
  SessionWaitsOnWorkoutsUnderway = 2,
} SessionArrival;

SessionArrival state_session_arrived(const Session *session);

// Takes session whatever is held, discarding its workouts.
void state_replace_session(const Session *session);

// Each of these does to s_workouts what the workouts_* function it is named
// for does, and persists what that changed: an entry writes the one lifter's
// workout it is in. The ones returning bool return what that function does.
void state_start_workouts(uint32_t now);
bool state_enter_set(uint8_t reps, uint32_t now);
bool state_sit_out(uint8_t lifter, uint32_t now);
bool state_take_back_last_entry(void);
void state_finish_workouts(void);

// Finishes workouts that workouts_timed_out at now, and returns whether it
// did.
bool state_finish_timed_out_workouts(uint32_t now);

// SKETCH (docs/Watch Session Explanation.md): what this header gains with the
// rest vibration (#1902) and the finished workouts sent to the phone (#1903).
// Declarations only; nothing defines them yet.

// The persist key after state.c's.
enum {
  // The WakeupId of the rest vibration scheduled, so any change to the
  // workouts, in this run or the next, can cancel it.
  PersistKeyRestWakeup = 6,
};

// Every change to s_workouts (a set entered, a sit-out, an entry taken back,
// start, finish, a time-out, a session replaced) also cancels the rest wakeup
// and schedules the one rest_vibration_at now gives, if any.

// SessionArrival gains a case, and SessionTaken then means of finished
// workouts that every one was with the phone.
//   SessionWaitsOnPhone: finished workouts are still waiting for the phone.
//     Nothing changes; the phone sends the session again after it confirms
//     them.

// Marks lifter's finished workout as kept by the phone, and persists it in
// the progress, which gains received_by_phone.
void state_finished_workout_received(uint8_t lifter);
