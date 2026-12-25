#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// Whether the watch holds a session: the phone has sent one this build
// decodes, now or in an earlier run.
extern bool s_has_session;
// Only meaningful when s_has_session. Filled by state_load; change it only
// through state_session_arrived and state_take_waiting_session, which persist
// it.
extern Session s_session;
// The workouts entered in s_session; only meaningful when s_has_session.
// Filled by state_load; change it only through the state_* functions below,
// which persist what they change.
extern Workouts s_workouts;

// Whether another session than the one held has arrived since its workouts
// were started, and is waiting on them: it replaces nothing until the lifter
// says so with a press (state_take_waiting_session). Not persisted: the phone
// sends its session again at every start of the watchapp.
extern bool s_has_waiting_session;
// Only meaningful when s_has_waiting_session.
extern Session s_waiting_session;

// Fills s_has_session, s_session and s_workouts from what is persisted: no
// session when none is, or what is there doesn't decode; workouts not started
// unless what is persisted is this session's workouts, whole. No session is
// waiting.
void state_load(void);

// What the watch does with a session the phone sends. Once workouts are
// started, another session never replaces them without a press.
typedef enum {
  // It replaced the one held, or there was none: it is now s_session, with
  // workouts not started, and persisted. The one held had workouts not
  // started.
  SessionTaken = 0,
  // It is the session already held, sent again: the phone's session is the
  // one held, so no session is waiting any more. Nothing else changes.
  SessionAlreadyHeld = 1,
  // Workouts are under way in the session held: it is now the waiting
  // session, and the lifter is to be asked whether to keep entering them.
  SessionAsksToReplaceWorkouts = 2,
  // It is now the waiting session, and nothing is asked: the workouts are
  // finished, and the finished window says a session is waiting; or they are
  // under way and the lifter has already refused this session.
  SessionWaits = 3,
} SessionArrival;

SessionArrival state_session_arrived(const Session *session);

// Takes the waiting session, discarding the workouts of the one held. Does
// nothing when none is waiting.
void state_take_waiting_session(void);

// The lifter keeps entering the workouts under way: the waiting session
// stays waiting, and its id is persisted, so it arriving again asks nothing
// until the workouts are discarded.
void state_refuse_waiting_session(void);

// Each of these does to s_workouts what the workouts_* function it is named
// for does, and persists what that changed: an entry writes the one lifter's
// workout it is in. The ones returning bool return what that function does.
void state_start_workouts(uint32_t now);
bool state_enter_set(uint8_t reps, uint32_t now);
bool state_sit_out(uint8_t lifter, uint32_t now);
bool state_take_back_last_entry(void);
// With no set entered there are no workouts to keep, and a waiting session is
// taken.
void state_finish_workouts(void);

// Finishes workouts that workouts_timed_out at now, and returns whether it
// did.
bool state_finish_timed_out_workouts(uint32_t now);

// SKETCH (docs/Watch Session Explanation.md): what this header gains with the
// rest vibration (#1902) and the finished workouts sent to the phone (#1903).
// Declarations only; nothing defines them yet.

// A persist key beside state.c's.
enum {
  // The WakeupId of the rest vibration scheduled, so any change to the
  // workouts, in this run or the next, can cancel it.
  PersistKeyRestWakeup = 6,
};

// Every change to s_workouts (a set entered, a sit-out, an entry taken back,
// start, finish, a time-out, a session replaced) also cancels the rest wakeup
// and schedules the one rest_vibration_at now gives, if any.

// Finished workouts that are all with the phone no longer hold a session
// back: SessionTaken then also covers them, and only finished workouts the
// phone has not confirmed leave another session waiting.

// Marks lifter's finished workout as kept by the phone, and persists it in
// the progress, which gains received_by_phone.
void state_finished_workout_received(uint8_t lifter);
