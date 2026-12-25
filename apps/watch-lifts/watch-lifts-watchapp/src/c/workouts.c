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

// passed's turns count as entered, which is how workouts_next_turn looks past
// a turn without entering it.
static uint8_t prv_entered_set_count(
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter,
  const TurnsPassed *passed
) {
  return (uint8_t)(workouts->workouts[lifter].exercises[exercise].entered_set_count +
                   passed->turn_counts[lifter][exercise]);
}

static LifterStanding prv_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter,
  const TurnsPassed *passed
) {
  uint8_t sets_asked_for = session->exercises[exercise].planned[lifter].sets;
  if (sets_asked_for == 0) {
    return LifterNotAsked;
  }
  if (workouts->workouts[lifter].exercises[exercise].sat_out) {
    return LifterSatOut;
  }
  return prv_entered_set_count(workouts, exercise, lifter, passed) < sets_asked_for
    ? LifterHasSetsLeft
    : LifterEnteredEverySet;
}

LifterStanding workouts_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
) {
  TurnsPassed none_passed = { 0 };
  return prv_lifter_standing(session, workouts, exercise, lifter, &none_passed);
}

// The turn while exercise is the one under way. Returns false, leaving turn as
// it was, when no lifter has sets left there.
static bool prv_turn_at_exercise(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  const TurnsPassed *passed,
  Turn *turn
) {
  bool some_lifter_has_sets_left = false;
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    if (prv_lifter_standing(session, workouts, exercise, lifter, passed) != LifterHasSetsLeft) {
      continue;
    }
    uint8_t entered = prv_entered_set_count(workouts, exercise, lifter, passed);
    // Only fewer sets take the turn from an earlier lifter: a tie is the
    // first lifter's.
    if (!some_lifter_has_sets_left || entered < turn->set) {
      *turn = (Turn){ .exercise = exercise, .lifter = lifter, .set = entered };
      some_lifter_has_sets_left = true;
    }
  }
  return some_lifter_has_sets_left;
}

static bool prv_turn(
  const Session *session,
  const Workouts *workouts,
  const TurnsPassed *passed,
  Turn *turn
) {
  if (
    workouts->has_chosen_exercise &&
    prv_turn_at_exercise(session, workouts, workouts->chosen_exercise, passed, turn)
  ) {
    return true;
  }
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    if (prv_turn_at_exercise(session, workouts, exercise, passed, turn)) {
      return true;
    }
  }
  return false;
}

bool workouts_next_turn(
  const Session *session,
  const Workouts *workouts,
  TurnsPassed *passed,
  Turn *turn
) {
  if (workouts->phase == WorkoutsFinished || !prv_turn(session, workouts, passed, turn)) {
    return false;
  }
  passed->turn_counts[turn->lifter][turn->exercise]++;
  return true;
}

bool workouts_turn(const Session *session, const Workouts *workouts, Turn *turn) {
  TurnsPassed passed = { 0 };
  return workouts->phase == WorkoutsUnderway &&
    workouts_next_turn(session, workouts, &passed, turn);
}

bool workouts_turn_after(const Session *session, const Workouts *workouts, Turn *turn) {
  TurnsPassed passed = { 0 };
  Turn current;
  return workouts->phase == WorkoutsUnderway &&
    workouts_next_turn(session, workouts, &passed, &current) &&
    workouts_next_turn(session, workouts, &passed, turn);
}

// How many entries a lifter has made at an exercise: the sets, then the
// sit-out, after which nothing is entered there.
static uint8_t prv_entry_count(const WorkoutExercise *at_exercise) {
  return (uint8_t)(at_exercise->entered_set_count + (at_exercise->sat_out ? 1 : 0));
}

// The lifter's entry at the exercise at index, from 0 in the order made and
// below prv_entry_count.
static Entry prv_entry_at_index(
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter,
  uint8_t index
) {
  const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
  if (index == at_exercise->entered_set_count) {
    return (Entry){
      .kind = EntrySitOut,
      .exercise = exercise,
      .lifter = lifter,
      .entered_after_seconds = at_exercise->sat_out_after_seconds,
    };
  }
  const EnteredSet *entered_set = &at_exercise->entered_sets[index];
  return (Entry){
    .kind = EntrySet,
    .exercise = exercise,
    .lifter = lifter,
    .set = index,
    .reps = entered_set->reps,
    .entered_after_seconds = entered_set->entered_after_seconds,
  };
}

bool workouts_next_entry(
  const Session *session,
  const Workouts *workouts,
  EntriesPassed *passed,
  Entry *entry
) {
  // A lifter's entries at one exercise are in order, so the next of all is the
  // earliest of the next at each.
  bool found = false;
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      uint8_t index = passed->entry_counts[lifter][exercise];
      if (index >= prv_entry_count(&workouts->workouts[lifter].exercises[exercise])) {
        continue;
      }
      Entry next = prv_entry_at_index(workouts, exercise, lifter, index);
      if (!found || next.entered_after_seconds < entry->entered_after_seconds) {
        *entry = next;
        found = true;
      }
    }
  }
  if (found) {
    passed->entry_counts[entry->lifter][entry->exercise]++;
  }
  return found;
}

bool workouts_last_entry(const Session *session, const Workouts *workouts, Entry *entry) {
  bool found = false;
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      uint8_t count = prv_entry_count(&workouts->workouts[lifter].exercises[exercise]);
      if (count == 0) {
        continue;
      }
      Entry last = prv_entry_at_index(workouts, exercise, lifter, (uint8_t)(count - 1));
      if (!found || last.entered_after_seconds > entry->entered_after_seconds) {
        *entry = last;
        found = true;
      }
    }
  }
  return found;
}

bool workouts_last_entered_at(
  const Session *session,
  const Workouts *workouts,
  uint32_t *entered_at
) {
  Entry last_entry;
  if (!workouts_last_entry(session, workouts, &last_entry)) {
    return false;
  }
  *entered_at = workouts->started_at + last_entry.entered_after_seconds;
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
  if (
    workouts_last_entry(session, workouts, &last_entry) &&
    after_start <= last_entry.entered_after_seconds
  ) {
    return (uint16_t)(last_entry.entered_after_seconds + 1);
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

// Whether what is entered can change at now.
static bool prv_takes_changes(const Workouts *workouts, uint32_t now) {
  return workouts->phase == WorkoutsUnderway && !workouts_timed_out(workouts, now);
}

static void prv_choose_exercise(Workouts *workouts, uint8_t exercise) {
  workouts->has_chosen_exercise = true;
  workouts->chosen_exercise = exercise;
}

bool workouts_choose_exercise(
  const Session *session,
  Workouts *workouts,
  uint8_t exercise,
  uint32_t now
) {
  TurnsPassed none_passed = { 0 };
  Turn turn;
  if (
    !prv_takes_changes(workouts, now) || exercise >= session->exercise_count ||
    !prv_turn_at_exercise(session, workouts, exercise, &none_passed, &turn)
  ) {
    return false;
  }
  prv_choose_exercise(workouts, exercise);
  return true;
}

// Whether entry is one entered: its kind, exercise, lifter, set and time are.
// The set alone is not enough, since taking one back moves the sets after it
// into its place.
static bool prv_is_entered(const Session *session, const Workouts *workouts, const Entry *entry) {
  if (entry->exercise >= session->exercise_count || entry->lifter >= session->lifter_count) {
    return false;
  }
  const WorkoutExercise *at_exercise =
    &workouts->workouts[entry->lifter].exercises[entry->exercise];
  if (entry->kind == EntrySitOut) {
    return at_exercise->sat_out &&
      at_exercise->sat_out_after_seconds == entry->entered_after_seconds;
  }
  return entry->set < at_exercise->entered_set_count &&
    at_exercise->entered_sets[entry->set].entered_after_seconds == entry->entered_after_seconds;
}

bool workouts_change_reps(
  const Session *session,
  Workouts *workouts,
  const Entry *entry,
  uint8_t reps,
  uint32_t now
) {
  if (
    !prv_takes_changes(workouts, now) || entry->kind != EntrySet ||
    !prv_is_entered(session, workouts, entry) ||
    reps > session->exercises[entry->exercise].planned[entry->lifter].reps
  ) {
    return false;
  }
  workouts->workouts[entry->lifter].exercises[entry->exercise].entered_sets[entry->set].reps = reps;
  return true;
}

static void prv_remove_entry(WorkoutExercise *at_exercise, const Entry *entry) {
  if (entry->kind == EntrySitOut) {
    at_exercise->sat_out = false;
    at_exercise->sat_out_after_seconds = 0;
    return;
  }
  at_exercise->entered_set_count--;
  for (uint8_t set = entry->set; set < at_exercise->entered_set_count; set++) {
    at_exercise->entered_sets[set] = at_exercise->entered_sets[set + 1];
  }
  at_exercise->entered_sets[at_exercise->entered_set_count] = (EnteredSet){ 0 };
}

bool workouts_take_back_entry(
  const Session *session,
  Workouts *workouts,
  const Entry *entry,
  uint32_t now
) {
  Entry last_entry;
  if (
    !prv_takes_changes(workouts, now) || !prv_is_entered(session, workouts, entry) ||
    !workouts_last_entry(session, workouts, &last_entry)
  ) {
    return false;
  }
  Turn turn;
  // No two entries have the same time.
  bool is_last_entry = entry->entered_after_seconds == last_entry.entered_after_seconds;
  bool leaves_exercise_under_way = workouts_turn(session, workouts, &turn) && !is_last_entry;
  uint8_t exercise_under_way = leaves_exercise_under_way ? turn.exercise : entry->exercise;
  prv_remove_entry(&workouts->workouts[entry->lifter].exercises[entry->exercise], entry);
  // The set given back can put another exercise under way: an earlier one in
  // the session's order, or the chosen one, done until now. Choosing the
  // exercise only then leaves the choice as it was wherever the rule already
  // gives it.
  if (workouts_turn(session, workouts, &turn) && turn.exercise != exercise_under_way) {
    prv_choose_exercise(workouts, exercise_under_way);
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
