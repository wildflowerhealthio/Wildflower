#include "rest.h"

// lifter's latest set, at whichever exercise, and the reps it was asked for.
// Returns false when the lifter has entered none.
static bool prv_last_set_of_lifter(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  EnteredSet *last_set,
  uint8_t *reps_asked_for
) {
  bool found = false;
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
    if (at_exercise->entered_set_count == 0) {
      continue;
    }
    // A lifter's sets at an exercise are in the order entered.
    const EnteredSet *entered_set = &at_exercise->entered_sets[at_exercise->entered_set_count - 1];
    if (!found || entered_set->entered_after_seconds > last_set->entered_after_seconds) {
      *last_set = *entered_set;
      *reps_asked_for = session->exercises[exercise].planned[lifter].reps;
      found = true;
    }
  }
  return found;
}

// lifter's latest warm-up, at whichever exercise. Returns false when the
// lifter has entered none.
static bool prv_last_warm_up_of_lifter(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  EnteredWarmUp *last_warm_up
) {
  bool found = false;
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    const EnteredWarmUp *warm_up = &workouts->workouts[lifter].exercises[exercise].warm_up;
    if (
      warm_up->is_entered &&
      (!found || warm_up->entered_after_seconds > last_warm_up->entered_after_seconds)
    ) {
      *last_warm_up = *warm_up;
      found = true;
    }
  }
  return found;
}

bool rest_of_lifter(const Session *session, const Workouts *workouts, uint8_t lifter, Rest *rest) {
  StartedSet started_set;
  EnteredSet last_set;
  uint8_t reps_asked_for;
  EnteredWarmUp last_warm_up;
  bool is_lifting =
    workouts_started_set(session, workouts, &started_set) && started_set.turn.lifter == lifter;
  if (workouts->phase != WorkoutsUnderway || is_lifting) {
    return false;
  }
  bool has_set = prv_last_set_of_lifter(session, workouts, lifter, &last_set, &reps_asked_for);
  bool has_warm_up = prv_last_warm_up_of_lifter(session, workouts, lifter, &last_warm_up);
  if (
    has_warm_up && (!has_set || last_warm_up.entered_after_seconds > last_set.entered_after_seconds)
  ) {
    *rest = (Rest){
      .lifter = lifter,
      .since = workouts->started_at + last_warm_up.entered_after_seconds,
      .is_after_warm_up = true,
    };
    return true;
  }
  if (!has_set) {
    return false;
  }
  *rest = (Rest){
    .lifter = lifter,
    .since = workouts->started_at + last_set.entered_after_seconds,
    .length_seconds =
      last_set.reps >= reps_asked_for ? REST_SECONDS_AFTER_MET_SET : REST_SECONDS_AFTER_SHORT_SET,
  };
  return true;
}

bool rest_before_turn(const Session *session, const Workouts *workouts, Rest *rest) {
  Turn turn;
  return workouts_turn(session, workouts, &turn) &&
    rest_of_lifter(session, workouts, turn.lifter, rest);
}

bool rest_before_entered_set(
  const Session *session,
  const Workouts *workouts,
  const Entry *entry,
  uint32_t *seconds
) {
  if (entry->kind == EntrySitOut || entry->took_seconds == 0) {
    return false;
  }
  bool has_entry_before = false;
  uint16_t entry_before_after_seconds = 0;
  EntriesPassed passed = { 0 };
  Entry earlier;
  while (workouts_next_entry(session, workouts, &passed, &earlier) &&
         earlier.entered_after_seconds < entry->entered_after_seconds) {
    if (earlier.kind != EntrySitOut && earlier.lifter == entry->lifter) {
      has_entry_before = true;
      entry_before_after_seconds = earlier.entered_after_seconds;
    }
  }
  // In workouts an earlier build kept, a clock set back can have put the start
  // before the set before it.
  uint16_t rested_to_end = entry->entered_after_seconds - entry_before_after_seconds;
  if (!has_entry_before || rested_to_end < entry->took_seconds) {
    return false;
  }
  *seconds = rested_to_end - entry->took_seconds;
  return true;
}

uint32_t rest_seconds_rested(const Rest *rest, uint32_t now) {
  return now > rest->since ? now - rest->since : 0;
}

bool rest_rested_enough(const Rest *rest, uint32_t now) {
  return !rest->is_after_warm_up && rest_seconds_rested(rest, now) >= rest->length_seconds;
}

bool rest_vibration_at(const Session *session, const Workouts *workouts, uint32_t *at) {
  Rest rest;
  uint32_t last_entered_at;
  if (
    !rest_before_turn(session, workouts, &rest) || rest.is_after_warm_up ||
    !workouts_last_entered_at(session, workouts, &last_entered_at)
  ) {
    return false;
  }
  uint32_t rested_enough_at = rest.since + rest.length_seconds;
  if (last_entered_at >= rested_enough_at) {
    return false;
  }
  *at = rested_enough_at;
  return true;
}
