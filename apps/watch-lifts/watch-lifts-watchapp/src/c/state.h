#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "heart-rate-trace.h"
#include "session.h"
#include "log-view.h"
#include "workouts.h"

// A persist key beside state.c's, which lists them all.
enum {
  // The WakeupId of the rest vibration scheduled (rest-vibration.c), so any
  // change to the workouts, in this run or a later one, can cancel it. Absent
  // when none is.
  PersistKeyRestWakeup = 6,
};

// Whether the watch holds a session: the phone has sent one this build
// decodes, now or in an earlier run.
extern bool s_has_session;
// Only meaningful when s_has_session. Filled by state_load; change it only
// through state_session_arrived and state_take_waiting_session, which persist
// it.
extern Session s_session;
// When s_session arrived from the phone, in seconds since the epoch; 0 for one
// an earlier build kept, which did not say.
extern uint32_t s_session_arrived_at;
// The workouts entered in s_session; only meaningful when s_has_session.
// Filled by state_load; change it only through the state_* functions below,
// which persist what they change.
extern Workouts s_workouts;
// The heart rate measured in s_workouts, whoever had the watch on.
extern HeartRateTrace s_heart_rate_trace;

// Whether another session than the one held has arrived since its workouts
// were started, and is waiting on them: it replaces nothing until the lifter
// says so (state_take_waiting_session). Not persisted: the phone
// sends its session again at every start of the watchapp.
extern bool s_has_waiting_session;
// Only meaningful when s_has_waiting_session.
extern Session s_waiting_session;

// Fills s_has_session, s_session and s_workouts from what is persisted: no
// session when none is, or what is there doesn't decode; workouts not started
// unless what is persisted is this session's workouts, whole. No session is
// waiting.
void state_load(void);

// What the watch does with a session the phone sends. Workouts the watch
// holds the only copy of are never replaced without a press: those under
// way, and finished ones the phone has not confirmed it keeps.
typedef enum {
  // It replaced the one held, or there was none: it is now s_session, with
  // workouts not started, and persisted. The one held had workouts not
  // started, or finished ones that are all with the phone
  // (workouts_all_received_by_phone).
  SessionTaken = 0,
  // It is the session already held, sent again: the phone's session is the
  // one held, so no session is waiting any more. Nothing else changes.
  SessionAlreadyHeld = 1,
  // Workouts are under way in the session held: it is now the waiting
  // session, and the lifter is to be told.
  SessionAsksToReplaceWorkouts = 2,
  // It is now the waiting session, and the lifter is told nothing: the
  // workouts are under way and the lifter has already refused this session.
  SessionWaits = 3,
  // Finished workouts wait for the phone to confirm them: nothing changes,
  // and no press takes this session but discarding them
  // (state_discard_finished_workouts takes the waiting session, if one
  // arrived while they were under way). The phone sends it again at the
  // watchapp's next start, when it may have confirmed them.
  SessionLeftForUnconfirmedWorkouts = 4,
} SessionArrival;

SessionArrival state_session_arrived(const Session *session, uint32_t now);

// Whether a session is waiting on workouts under way that the lifter has not
// refused.
bool state_has_unanswered_session(void);

// What the log is read from (workout-log.h).
HeldWorkouts state_held_workouts(void);

// Takes the waiting session, discarding the workouts under way in the one
// held. Does nothing when none is waiting, and once the workouts are
// finished, which state_discard_finished_workouts discards.
void state_take_waiting_session(void);

// The lifter keeps entering the workouts under way: the waiting session
// stays waiting, and its id is persisted, so neither it nor its arriving again
// is unanswered (state_has_unanswered_session) until the workouts are
// discarded.
void state_refuse_waiting_session(void);

// Each of these does to s_workouts what the workouts_* function it is named
// for does, and persists what that changed: an entry writes the one lifter's
// workout it is in, and an exercise chosen, the watch's wearer or a set's start
// the progress. The ones returning bool return what that function does.
// Each also leaves the rest vibration scheduled that the workouts now give
// (rest-vibration.h), as every other change to s_workouts here does.
void state_start_workouts(uint8_t wearer, uint32_t now);
bool state_change_wearer(uint8_t wearer, uint32_t now);
bool state_start_set(uint8_t lifter, uint32_t now);
bool state_start_warm_up(uint8_t lifter, uint32_t now);
// Not persisted until state_confirm_set_start_cancelled, or the next change to
// the workouts: holding Back to leave the app is first a press of Back, which
// cancels the start, and the app is then closed before it is confirmed. The
// next run finds the set still under way.
// The rest vibration due again is scheduled at once, but for its wakeup, which
// waits too.
bool state_cancel_set_start(uint32_t now);
// Persists a start cancelled, and schedules the wakeup of the rest vibration.
// Does nothing when none waits for it.
void state_confirm_set_start_cancelled(uint32_t now);
// Keeps a heart rate reading as that of whoever has the watch on, while
// workouts are under way and somebody is known to (workouts_wearer). It is
// persisted once a minute, and by state_persist_heart_rate: a write for every
// sample would wear the storage for no more than a minute's readings.
void state_add_heart_rate(int32_t beats_per_minute, uint32_t now);
// Persists the readings not persisted yet. Main does as the app closes.
void state_persist_heart_rate(void);
bool state_enter_set(uint8_t reps, uint32_t now);
bool state_enter_warm_up(uint32_t now);
bool state_sit_out(uint8_t lifter, uint32_t now);
bool state_choose_exercise(uint8_t exercise, uint32_t now);
bool state_change_reps(const Entry *entry, uint8_t reps, uint32_t now);
bool state_take_back_entry(const Entry *entry, uint32_t now);
// With no set entered there are no workouts to keep, and a waiting session is
// taken.
void state_finish_workouts(void);
// Drops the workouts under way, every entry and whatever is under way, keeping
// and sending nothing: a waiting session is taken, and otherwise the session
// held is left with its workouts not started, as finishing with no set
// entered leaves it. Does nothing unless workouts are under way.
void state_cancel_workouts(void);

// Does act through the functions above, in the workouts it was made for.
// ActNone and ActLeaveApp do nothing. Returns false once the workouts have timed
// out: it then finishes and keeps them instead, whatever the act, so nothing is
// entered in them and none are dropped.
bool state_do(const LogAct *act, uint32_t now);

// Who to offer when asking who has the watch on: the one who has it, or when
// nobody has said, the lifter named as the last wearer in any session. Nobody
// when neither is: a set is kept as worn by its lifter only on somebody's word.
WearerAnswer state_wearer_to_offer(void);

// Finishes workouts that workouts_timed_out at now, and returns whether it
// did.
bool state_finish_timed_out_workouts(uint32_t now);

// Marks lifter's finished workout as one the phone has confirmed it keeps
// (workouts_mark_received_by_phone), and persists it in the progress. Returns
// what that function does.
bool state_finished_workout_received(uint8_t lifter);

// Discards finished workouts, the phone's confirmation or not. The waiting
// session is taken when there is one. Otherwise the watch holds no session
// any more: the phone may have the workouts with only its answer lost, and
// the same session started again would be finished under the same workouts'
// ids, so whether the session comes back is the phone's to decide, which
// sends it again only while it holds no finished workout of it. Does nothing
// unless workouts are finished.
void state_discard_finished_workouts(void);
