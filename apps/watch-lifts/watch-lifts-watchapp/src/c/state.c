#include <pebble.h>

#include "rest-vibration.h"
#include "session-wire.h"
#include "state.h"
#include "workouts-persisted.h"

// Persist keys. Never renumber one, and never reuse 1: an installed watch
// still holds the weights table an earlier build kept under it.
enum {
  // s_session, as its SESSION_WIRE_SIZE wire bytes (session-wire.h): one
  // layout on arrival and at start. A value that doesn't decode is no session.
  PersistKeySession = 2,
  // Whose workouts the next keys hold and how far they are, as
  // workouts-persisted.h lays the progress out. Absent while workouts are not
  // started.
  PersistKeyWorkoutsProgress = 3,
  // Each lifter's Workout, as workouts-persisted.h lays it out: this key for
  // the first lifter, the next for the second. Written for the one lifter an
  // entry changes.
  PersistKeyWorkoutOfFirstLifter = 4,
  PersistKeyWorkoutOfSecondLifter = 5,
  // 6 is PersistKeyRestWakeup (state.h).
  // The SESSION_ID_SIZE id of the session the lifter refused for the workouts
  // under way. Absent when none is refused.
  PersistKeyRefusedSessionId = 7,
  // The name of the lifter last said to have the watch on, as Session's
  // lifter_names holds one, SESSION_LIFTER_NAME_SIZE bytes. It outlives its
  // session: the next one is offered the same person (state_wearer_to_offer).
  PersistKeyLastWearerName = 8,
};

bool s_has_session;
Session s_session;
Workouts s_workouts;
bool s_has_waiting_session;
Session s_waiting_session;

// The session the lifter refused for the workouts held, by its id.
static bool s_has_refused_session_id;
static uint8_t s_refused_session_id[SESSION_ID_SIZE];

// Whether a set's start was cancelled and what is persisted still has it.
static bool s_has_cancel_to_confirm;

// A write that fails leaves the watch showing what a restart would not: say
// so in the log.
static void prv_persist(uint32_t key, const uint8_t *bytes, size_t size) {
  int written = persist_write_data(key, bytes, size);
  if (written != (int)size) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Persist key %u not written: %d", (unsigned)key, written);
  }
}

// The progress as this build persists it, or as an earlier one did
// (workouts-persisted.h).
static bool prv_load_progress(void) {
  uint8_t bytes[WORKOUTS_PROGRESS_PERSISTED_SIZE];
  int size = persist_get_size(PersistKeyWorkoutsProgress);
  return size > 0 && size <= (int)sizeof(bytes) &&
    persist_read_data(PersistKeyWorkoutsProgress, bytes, (size_t)size) == size &&
    workouts_progress_persisted_decode(&s_session, bytes, (size_t)size, &s_workouts);
}

// A workout as this build persists it, or as an earlier one did.
static bool prv_load_workout(uint8_t lifter) {
  uint32_t key = PersistKeyWorkoutOfFirstLifter + lifter;
  uint8_t bytes[WORKOUT_PERSISTED_SIZE];
  int size = persist_get_size(key);
  return size > 0 && size <= (int)sizeof(bytes) &&
    persist_read_data(key, bytes, (size_t)size) == size &&
    workout_persisted_decode(&s_session, lifter, bytes, (size_t)size, &s_workouts.workouts[lifter]);
}

static bool prv_load_workouts(void) {
  if (!prv_load_progress()) {
    return false;
  }
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    if (!prv_load_workout(lifter)) {
      // The workouts are whole or not at all, so every lifter's sets go with
      // this one's: say so in the log.
      APP_LOG(
        APP_LOG_LEVEL_ERROR,
        "Workouts started, but lifter %u's is not persisted whole: none kept",
        (unsigned)lifter
      );
      return false;
    }
  }
  return true;
}

void state_load(void) {
  uint8_t bytes[SESSION_WIRE_SIZE];
  s_has_session = persist_get_size(PersistKeySession) == SESSION_WIRE_SIZE &&
    persist_read_data(PersistKeySession, bytes, sizeof(bytes)) == SESSION_WIRE_SIZE &&
    session_wire_decode(bytes, sizeof(bytes), &s_session);
  workouts_reset(&s_workouts);
  if (s_has_session && !prv_load_workouts()) {
    workouts_reset(&s_workouts);
  }
  s_has_waiting_session = false;
  s_has_cancel_to_confirm = false;
  // A session is refused for workouts: without them none is.
  s_has_refused_session_id = s_workouts.phase != WorkoutsNotStarted &&
    persist_get_size(PersistKeyRefusedSessionId) == SESSION_ID_SIZE &&
    persist_read_data(PersistKeyRefusedSessionId, s_refused_session_id, SESSION_ID_SIZE) ==
      SESSION_ID_SIZE;
}

static void prv_persist_progress(void) {
  s_has_cancel_to_confirm = false;
  uint8_t bytes[WORKOUTS_PROGRESS_PERSISTED_SIZE];
  workouts_progress_persisted_encode(&s_session, &s_workouts, bytes);
  prv_persist(PersistKeyWorkoutsProgress, bytes, sizeof(bytes));
}

static void prv_persist_workout(uint8_t lifter) {
  uint8_t bytes[WORKOUT_PERSISTED_SIZE];
  workout_persisted_encode(&s_workouts.workouts[lifter], bytes);
  prv_persist(PersistKeyWorkoutOfFirstLifter + lifter, bytes, sizeof(bytes));
}

// Workouts not started are not persisted, no session is refused for them,
// and nobody is resting.
static void prv_reset_workouts(void) {
  workouts_reset(&s_workouts);
  rest_vibration_cancel();
  s_has_cancel_to_confirm = false;
  s_has_refused_session_id = false;
  persist_delete(PersistKeyWorkoutsProgress);
  persist_delete(PersistKeyWorkoutOfFirstLifter);
  persist_delete(PersistKeyWorkoutOfSecondLifter);
  persist_delete(PersistKeyRefusedSessionId);
}

// Takes session whatever is held, discarding its workouts. session may be
// s_waiting_session.
static void prv_replace_session(const Session *session) {
  // The workouts go first: a restart between the two finds the session held
  // with workouts not started, never another session's workouts.
  prv_reset_workouts();
  s_session = *session;
  s_has_session = true;
  s_has_waiting_session = false;
  uint8_t bytes[SESSION_WIRE_SIZE];
  session_wire_encode(&s_session, bytes);
  prv_persist(PersistKeySession, bytes, sizeof(bytes));
}

SessionArrival state_session_arrived(const Session *session) {
  if (s_has_session && session_has_id(&s_session, session->id)) {
    s_has_waiting_session = false;
    return SessionAlreadyHeld;
  }
  if (
    !s_has_session || s_workouts.phase == WorkoutsNotStarted ||
    workouts_all_received_by_phone(&s_workouts)
  ) {
    prv_replace_session(session);
    return SessionTaken;
  }
  if (s_workouts.phase == WorkoutsFinished) {
    return SessionLeftForUnconfirmedWorkouts;
  }
  s_waiting_session = *session;
  s_has_waiting_session = true;
  bool is_refused = s_has_refused_session_id && session_has_id(session, s_refused_session_id);
  return is_refused ? SessionWaits : SessionAsksToReplaceWorkouts;
}

void state_take_waiting_session(void) {
  if (s_has_waiting_session && s_workouts.phase == WorkoutsUnderway) {
    prv_replace_session(&s_waiting_session);
  }
}

void state_refuse_waiting_session(void) {
  if (!s_has_waiting_session) {
    return;
  }
  memcpy(s_refused_session_id, s_waiting_session.id, SESSION_ID_SIZE);
  s_has_refused_session_id = true;
  prv_persist(PersistKeyRefusedSessionId, s_refused_session_id, SESSION_ID_SIZE);
}

static void prv_persist_last_wearer(uint8_t wearer) {
  prv_persist(
    PersistKeyLastWearerName,
    (const uint8_t *)s_session.lifter_names[wearer],
    SESSION_LIFTER_NAME_SIZE
  );
}

void state_start_workouts(uint8_t wearer, uint32_t now) {
  if (!s_has_session || s_workouts.phase != WorkoutsNotStarted) {
    return;
  }
  workouts_start(&s_workouts, wearer, now);
  // The progress goes last: until it is there, a restart finds workouts not
  // started.
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    prv_persist_workout(lifter);
  }
  prv_persist_progress();
  prv_persist_last_wearer(wearer);
  rest_vibration_schedule(&s_session, &s_workouts, now);
}

bool state_change_wearer(uint8_t wearer, uint32_t now) {
  if (!workouts_change_wearer(&s_session, &s_workouts, wearer, now)) {
    return false;
  }
  prv_persist_progress();
  prv_persist_last_wearer(wearer);
  return true;
}

WearerAnswer state_wearer_to_offer(void) {
  WearerAnswer offered = { .has_lifter = false };
  if (workouts_wearer(&s_session, &s_workouts, &offered.lifter)) {
    offered.has_lifter = true;
    return offered;
  }
  char name[SESSION_LIFTER_NAME_SIZE];
  offered.has_lifter =
    persist_read_data(PersistKeyLastWearerName, name, sizeof(name)) == sizeof(name) &&
    session_lifter_named(&s_session, name, &offered.lifter);
  return offered;
}

bool state_start_set(uint32_t now) {
  if (!workouts_start_set(&s_session, &s_workouts, now)) {
    return false;
  }
  prv_persist_progress();
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

bool state_cancel_set_start(uint32_t now) {
  if (!workouts_cancel_set_start(&s_session, &s_workouts)) {
    return false;
  }
  s_has_cancel_to_confirm = true;
  rest_vibration_schedule_in_app(&s_session, &s_workouts, now);
  return true;
}

void state_confirm_set_start_cancelled(uint32_t now) {
  if (!s_has_cancel_to_confirm) {
    return;
  }
  prv_persist_progress();
  rest_vibration_schedule(&s_session, &s_workouts, now);
}

// Persists the progress when it held the start of a set that is no longer
// under way. Last, after the entry that ended the set: a restart between the
// two finds the set entered and passes over its start (workouts_started_set).
static void prv_persist_end_of_started_set(bool had_started_set) {
  if (had_started_set && !s_workouts.has_started_set) {
    prv_persist_progress();
  }
}

bool state_enter_set(uint8_t reps, uint32_t now) {
  bool had_started_set = s_workouts.has_started_set;
  Turn turn;
  if (
    !workouts_turn(&s_session, &s_workouts, &turn) ||
    !workouts_enter_set(&s_session, &s_workouts, reps, now)
  ) {
    return false;
  }
  prv_persist_workout(turn.lifter);
  prv_persist_end_of_started_set(had_started_set);
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

bool state_sit_out(uint8_t lifter, uint32_t now) {
  bool had_started_set = s_workouts.has_started_set;
  if (!workouts_sit_out(&s_session, &s_workouts, lifter, now)) {
    return false;
  }
  prv_persist_workout(lifter);
  prv_persist_end_of_started_set(had_started_set);
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

bool state_choose_exercise(uint8_t exercise, uint32_t now) {
  if (!workouts_choose_exercise(&s_session, &s_workouts, exercise, now)) {
    return false;
  }
  prv_persist_progress();
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

bool state_change_reps(const Entry *entry, uint8_t reps, uint32_t now) {
  if (!workouts_change_reps(&s_session, &s_workouts, entry, reps, now)) {
    return false;
  }
  prv_persist_workout(entry->lifter);
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

bool state_take_back_entry(const Entry *entry, uint32_t now) {
  bool had_chosen_exercise = s_workouts.has_chosen_exercise;
  uint8_t chosen_exercise_before = s_workouts.chosen_exercise;
  bool had_started_set = s_workouts.has_started_set;
  if (!workouts_take_back_entry(&s_session, &s_workouts, entry, now)) {
    return false;
  }
  prv_persist_workout(entry->lifter);
  if (
    s_workouts.has_chosen_exercise != had_chosen_exercise ||
    s_workouts.chosen_exercise != chosen_exercise_before || had_started_set
  ) {
    prv_persist_progress();
  }
  rest_vibration_schedule(&s_session, &s_workouts, now);
  return true;
}

void state_finish_workouts(void) {
  if (s_workouts.phase != WorkoutsUnderway) {
    return;
  }
  workouts_finish(&s_workouts);
  if (s_workouts.phase == WorkoutsFinished) {
    prv_persist_progress();
    rest_vibration_cancel();
  } else if (s_has_waiting_session) {
    prv_replace_session(&s_waiting_session);
  } else {
    prv_reset_workouts();
  }
}

void state_do(const TimelineAct *act, uint32_t now) {
  switch (act->kind) {
    case ActNone:
    case ActLeaveApp:
      break;
    case ActStartWorkouts:
      state_start_workouts(act->wearer, now);
      if (act->has_exercise) {
        state_choose_exercise(act->exercise, now);
      }
      break;
    case ActChangeWearer:
      state_change_wearer(act->wearer, now);
      break;
    case ActChooseExercise:
      state_choose_exercise(act->exercise, now);
      break;
    case ActStartSet:
      state_start_set(now);
      break;
    case ActCancelSetStart:
      state_cancel_set_start(now);
      break;
    case ActEnterSet:
      state_enter_set(act->reps, now);
      break;
    case ActSitOut:
      state_sit_out(act->lifter, now);
      break;
    case ActChangeReps:
      state_change_reps(&act->entry, act->reps, now);
      break;
    case ActTakeBackEntry:
      state_take_back_entry(&act->entry, now);
      break;
    case ActFinishWorkouts:
      state_finish_workouts();
      break;
  }
}

bool state_finish_timed_out_workouts(uint32_t now) {
  if (!workouts_timed_out(&s_workouts, now)) {
    return false;
  }
  state_finish_workouts();
  return true;
}

bool state_finished_workout_received(uint8_t lifter) {
  if (!workouts_mark_received_by_phone(&s_workouts, lifter)) {
    return false;
  }
  prv_persist_progress();
  return true;
}

void state_discard_finished_workouts(void) {
  if (s_workouts.phase != WorkoutsFinished) {
    return;
  }
  if (s_has_waiting_session) {
    prv_replace_session(&s_waiting_session);
    return;
  }
  // The workouts go first, as when a session is replaced.
  prv_reset_workouts();
  s_has_session = false;
  persist_delete(PersistKeySession);
}
