#include <string.h>

#include "workouts.h"

void workouts_reset(Workouts *workouts) {
  memset(workouts, 0, sizeof(*workouts));
  workouts->phase = WorkoutsNotStarted;
}

void workouts_start(Workouts *workouts, uint32_t now) {
  if (workouts->phase != WorkoutsNotStarted) {
    return;
  }
  workouts->phase = WorkoutsUnderway;
  workouts->started_at = now;
}

// What a lifter has entered at an exercise, with one set more counted for the
// turn in ahead when there is one: how workouts_turn_after looks past the
// current turn without entering it.
static uint8_t prv_entered_set_count(
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter,
  const Turn *ahead
) {
  uint8_t count = workouts->workouts[lifter].exercises[exercise].entered_set_count;
  if (ahead != NULL && ahead->exercise == exercise && ahead->lifter == lifter) {
    count++;
  }
  return count;
}

static LifterStanding prv_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter,
  const Turn *ahead
) {
  uint8_t sets_asked_for = session->exercises[exercise].planned[lifter].sets;
  if (sets_asked_for == 0) {
    return LifterNotAsked;
  }
  if (workouts->workouts[lifter].exercises[exercise].sat_out) {
    return LifterSatOut;
  }
  return prv_entered_set_count(workouts, exercise, lifter, ahead) < sets_asked_for
    ? LifterHasSetsLeft
    : LifterEnteredEverySet;
}

LifterStanding workouts_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
) {
  return prv_lifter_standing(session, workouts, exercise, lifter, NULL);
}

static bool prv_turn(
  const Session *session,
  const Workouts *workouts,
  const Turn *ahead,
  Turn *turn
) {
  if (workouts->phase != WorkoutsUnderway) {
    return false;
  }
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    bool some_lifter_has_sets_left = false;
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      if (prv_lifter_standing(session, workouts, exercise, lifter, ahead) != LifterHasSetsLeft) {
        continue;
      }
      uint8_t entered = prv_entered_set_count(workouts, exercise, lifter, ahead);
      // Only fewer sets take the turn from an earlier lifter: a tie is the
      // first lifter's.
      if (!some_lifter_has_sets_left || entered < turn->set) {
        *turn = (Turn){ .exercise = exercise, .lifter = lifter, .set = entered };
        some_lifter_has_sets_left = true;
      }
    }
    if (some_lifter_has_sets_left) {
      return true;
    }
  }
  return false;
}

bool workouts_turn(const Session *session, const Workouts *workouts, Turn *turn) {
  return prv_turn(session, workouts, NULL, turn);
}

bool workouts_turn_after(const Session *session, const Workouts *workouts, Turn *turn) {
  Turn current;
  return prv_turn(session, workouts, NULL, &current) && prv_turn(session, workouts, &current, turn);
}

// The latest entry and when it was entered, in seconds after the start.
static bool prv_last_entry(
  const Session *session,
  const Workouts *workouts,
  Entry *entry,
  uint16_t *entered_after_seconds
) {
  bool found = false;
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
      // A lifter's sets at an exercise are in order, and nothing is entered
      // after sitting out, so the sit-out or else the last set is the latest
      // there.
      if (at_exercise->sat_out) {
        if (!found || at_exercise->sat_out_after_seconds > *entered_after_seconds) {
          *entry = (Entry){ .kind = EntrySitOut, .exercise = exercise, .lifter = lifter };
          *entered_after_seconds = at_exercise->sat_out_after_seconds;
          found = true;
        }
      } else if (at_exercise->entered_set_count > 0) {
        uint8_t set = (uint8_t)(at_exercise->entered_set_count - 1);
        const EnteredSet *entered_set = &at_exercise->entered_sets[set];
        if (!found || entered_set->entered_after_seconds > *entered_after_seconds) {
          *entry = (Entry){
            .kind = EntrySet,
            .exercise = exercise,
            .lifter = lifter,
            .set = set,
            .reps = entered_set->reps,
          };
          *entered_after_seconds = entered_set->entered_after_seconds;
          found = true;
        }
      }
    }
  }
  return found;
}

bool workouts_last_entry(const Session *session, const Workouts *workouts, Entry *entry) {
  uint16_t entered_after_seconds;
  return prv_last_entry(session, workouts, entry, &entered_after_seconds);
}

bool workouts_last_entered_at(
  const Session *session,
  const Workouts *workouts,
  uint32_t *entered_at
) {
  Entry entry;
  uint16_t entered_after_seconds;
  if (!prv_last_entry(session, workouts, &entry, &entered_after_seconds)) {
    return false;
  }
  *entered_at = workouts->started_at + entered_after_seconds;
  return true;
}

bool workouts_timed_out(const Workouts *workouts, uint32_t now) {
  return workouts->phase == WorkoutsUnderway && now > workouts->started_at &&
    now - workouts->started_at > WORKOUTS_MAX_SECONDS;
}

// When an entry made at now is entered: EnteredSet's entered_after_seconds.
// now is within WORKOUTS_MAX_SECONDS of the start.
static uint16_t prv_entered_after_seconds(
  const Session *session,
  const Workouts *workouts,
  uint32_t now
) {
  // A clock set back to before the start enters at the start.
  uint16_t after_start = now > workouts->started_at ? (uint16_t)(now - workouts->started_at) : 0;
  Entry last_entry;
  uint16_t last_entered_after_seconds;
  if (
    prv_last_entry(session, workouts, &last_entry, &last_entered_after_seconds) &&
    after_start <= last_entered_after_seconds
  ) {
    return (uint16_t)(last_entered_after_seconds + 1);
  }
  return after_start;
}

bool workouts_enter_set(const Session *session, Workouts *workouts, uint8_t reps, uint32_t now) {
  Turn turn;
  if (
    workouts_timed_out(workouts, now) || !workouts_turn(session, workouts, &turn) ||
    reps > session->exercises[turn.exercise].planned[turn.lifter].reps
  ) {
    return false;
  }
  WorkoutExercise *at_exercise = &workouts->workouts[turn.lifter].exercises[turn.exercise];
  at_exercise->entered_sets[turn.set] = (EnteredSet){
    .entered_after_seconds = prv_entered_after_seconds(session, workouts, now),
    .reps = reps,
  };
  at_exercise->entered_set_count++;
  return true;
}

bool workouts_sit_out(const Session *session, Workouts *workouts, uint8_t lifter, uint32_t now) {
  Turn turn;
  if (
    workouts_timed_out(workouts, now) || !workouts_turn(session, workouts, &turn) ||
    lifter >= session->lifter_count ||
    workouts_lifter_standing(session, workouts, turn.exercise, lifter) != LifterHasSetsLeft
  ) {
    return false;
  }
  WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[turn.exercise];
  at_exercise->sat_out_after_seconds = prv_entered_after_seconds(session, workouts, now);
  at_exercise->sat_out = true;
  return true;
}

bool workouts_take_back_last_entry(const Session *session, Workouts *workouts) {
  Entry entry;
  if (workouts->phase != WorkoutsUnderway || !workouts_last_entry(session, workouts, &entry)) {
    return false;
  }
  WorkoutExercise *at_exercise = &workouts->workouts[entry.lifter].exercises[entry.exercise];
  // What is taken back is zeroed, so workouts with the same entries are the
  // same bytes however they were reached.
  if (entry.kind == EntrySitOut) {
    at_exercise->sat_out = false;
    at_exercise->sat_out_after_seconds = 0;
  } else {
    at_exercise->entered_sets[entry.set] = (EnteredSet){ 0 };
    at_exercise->entered_set_count--;
  }
  return true;
}

uint8_t workouts_entered_set_count(const Workouts *workouts, uint8_t lifter) {
  uint8_t count = 0;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    count += workouts->workouts[lifter].exercises[exercise].entered_set_count;
  }
  return count;
}

void workouts_finish(Workouts *workouts) {
  if (workouts->phase != WorkoutsUnderway) {
    return;
  }
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    if (workouts_entered_set_count(workouts, lifter) > 0) {
      workouts->phase = WorkoutsFinished;
      return;
    }
  }
  workouts_reset(workouts);
}

uint32_t workouts_ended_at(const Workouts *workouts) {
  uint16_t last_set_entered_after_seconds = 0;
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
      const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
      if (at_exercise->entered_set_count == 0) {
        continue;
      }
      uint16_t entered_after_seconds =
        at_exercise->entered_sets[at_exercise->entered_set_count - 1].entered_after_seconds;
      if (entered_after_seconds > last_set_entered_after_seconds) {
        last_set_entered_after_seconds = entered_after_seconds;
      }
    }
  }
  return workouts->started_at + last_set_entered_after_seconds;
}

bool workouts_mark_received_by_phone(Workouts *workouts, uint8_t lifter) {
  if (
    workouts->phase != WorkoutsFinished || lifter >= SESSION_MAX_LIFTERS ||
    workouts_entered_set_count(workouts, lifter) == 0
  ) {
    return false;
  }
  workouts->received_by_phone[lifter] = true;
  return true;
}

bool workouts_all_received_by_phone(const Workouts *workouts) {
  if (workouts->phase != WorkoutsFinished) {
    return false;
  }
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    if (workouts_entered_set_count(workouts, lifter) > 0 && !workouts->received_by_phone[lifter]) {
      return false;
    }
  }
  return true;
}
