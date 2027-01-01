#include <string.h>

#include "workouts.h"

void workouts_reset(Workouts *workouts) {
  memset(workouts, 0, sizeof(*workouts));
  workouts->phase = WorkoutsNotStarted;
}

void workouts_start(Workouts *workouts, uint8_t wearer, uint32_t now) {
  if (workouts->phase != WorkoutsNotStarted) {
    return;
  }
  workouts->phase = WorkoutsUnderway;
  workouts->started_at = now;
  workouts->has_wearer = true;
  workouts->wearer = wearer;
}

bool workouts_wearer(const Session *session, const Workouts *workouts, uint8_t *wearer) {
  if (session->lifter_count == 1) {
    *wearer = 0;
    return true;
  }
  *wearer = workouts->wearer;
  return workouts->has_wearer;
}

LifterStanding workouts_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
) {
  uint8_t sets_asked_for = session->exercises[exercise].planned[lifter].sets;
  const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
  if (sets_asked_for == 0) {
    return LifterNotAsked;
  }
  if (at_exercise->sat_out) {
    return LifterSatOut;
  }
  return at_exercise->entered_set_count < sets_asked_for ? LifterHasSetsLeft
                                                         : LifterEnteredEverySet;
}

// Whoever entered the first set at exercise, or with is_by_warm_up the first
// warm-up. Returns false when nobody has.
static bool prv_lifter_who_entered_first(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  bool is_by_warm_up,
  uint8_t *lifter
) {
  bool found = false;
  uint16_t first_entered_after_seconds = 0;
  for (uint8_t other = 0; other < session->lifter_count; other++) {
    const WorkoutExercise *at_exercise = &workouts->workouts[other].exercises[exercise];
    bool has_entered =
      is_by_warm_up ? at_exercise->warm_up.is_entered : at_exercise->entered_set_count > 0;
    if (!has_entered) {
      continue;
    }
    uint16_t entered_after_seconds = is_by_warm_up
      ? at_exercise->warm_up.entered_after_seconds
      : at_exercise->entered_sets[0].entered_after_seconds;
    if (!found || entered_after_seconds < first_entered_after_seconds) {
      found = true;
      first_entered_after_seconds = entered_after_seconds;
      *lifter = other;
    }
  }
  return found;
}

// Whoever entered the first set at exercise, and before any set the first
// warm-up. Returns false when nobody has entered either.
static bool prv_lifter_who_went_first(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t *lifter
) {
  return prv_lifter_who_entered_first(session, workouts, exercise, false, lifter) ||
    prv_lifter_who_entered_first(session, workouts, exercise, true, lifter);
}

// The exercise of the last set entered. Returns false when none is.
static bool prv_exercise_done_last(
  const Session *session,
  const Workouts *workouts,
  uint8_t *exercise
) {
  bool found = false;
  uint16_t last_entered_after_seconds = 0;
  for (uint8_t other = 0; other < session->exercise_count; other++) {
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[other];
      if (at_exercise->entered_set_count == 0) {
        continue;
      }
      uint16_t entered_after_seconds =
        at_exercise->entered_sets[at_exercise->entered_set_count - 1].entered_after_seconds;
      if (!found || entered_after_seconds > last_entered_after_seconds) {
        found = true;
        last_entered_after_seconds = entered_after_seconds;
        *exercise = other;
      }
    }
  }
  return found;
}

// Whose turn it is at exercise when both lifters have entered as many sets
// there.
static uint8_t prv_lifter_on_a_tie(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise
) {
  uint8_t lifter;
  if (prv_lifter_who_went_first(session, workouts, exercise, &lifter)) {
    return lifter;
  }
  uint8_t exercise_before;
  if (
    prv_exercise_done_last(session, workouts, &exercise_before) &&
    prv_lifter_who_went_first(session, workouts, exercise_before, &lifter)
  ) {
    return lifter;
  }
  return 0;
}

// How far a lifter has got at an exercise, in halves of a set: two for each
// set entered, and one for a warm-up before any.
static uint16_t prv_halves_entered(const WorkoutExercise *at_exercise) {
  bool counts_warm_up = at_exercise->entered_set_count == 0 && at_exercise->warm_up.is_entered;
  return (uint16_t)(2 * at_exercise->entered_set_count + (counts_warm_up ? 1 : 0));
}

// The turn while exercise is the one under way and no set is. Returns false,
// leaving turn as it was, when no lifter has sets left there.
static bool prv_turn_at_exercise(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  Turn *turn
) {
  bool some_lifter_has_sets_left = false;
  uint16_t fewest_halves = 0;
  uint8_t lifter_on_a_tie = prv_lifter_on_a_tie(session, workouts, exercise);
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    if (workouts_lifter_standing(session, workouts, exercise, lifter) != LifterHasSetsLeft) {
      continue;
    }
    const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
    uint16_t halves = prv_halves_entered(at_exercise);
    if (
      !some_lifter_has_sets_left || halves < fewest_halves ||
      (halves == fewest_halves && lifter == lifter_on_a_tie)
    ) {
      *turn =
        (Turn){ .exercise = exercise, .lifter = lifter, .set = at_exercise->entered_set_count };
      fewest_halves = halves;
      some_lifter_has_sets_left = true;
    }
  }
  return some_lifter_has_sets_left;
}

// The turn by who has entered what, whatever set is under way.
static bool prv_turn_by_entries(const Session *session, const Workouts *workouts, Turn *turn) {
  if (
    workouts->has_chosen_exercise &&
    prv_turn_at_exercise(session, workouts, workouts->chosen_exercise, turn)
  ) {
    return true;
  }
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    if (prv_turn_at_exercise(session, workouts, exercise, turn)) {
      return true;
    }
  }
  return false;
}

bool workouts_turn(const Session *session, const Workouts *workouts, Turn *turn) {
  StartedSet started_set;
  if (workouts_started_set(session, workouts, &started_set)) {
    *turn = started_set.turn;
    return true;
  }
  return workouts->phase == WorkoutsUnderway && prv_turn_by_entries(session, workouts, turn);
}

bool workouts_turn_of_lifter(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  Turn *turn
) {
  Turn turn_by_entries;
  if (
    workouts->phase != WorkoutsUnderway || lifter >= session->lifter_count ||
    !prv_turn_by_entries(session, workouts, &turn_by_entries) ||
    workouts_lifter_standing(session, workouts, turn_by_entries.exercise, lifter) !=
      LifterHasSetsLeft
  ) {
    return false;
  }
  *turn = (Turn){
    .exercise = turn_by_entries.exercise,
    .lifter = lifter,
    .set = workouts->workouts[lifter].exercises[turn_by_entries.exercise].entered_set_count,
  };
  return true;
}

static bool prv_is_same_turn(const Turn *one, const Turn *other) {
  return one->exercise == other->exercise && one->lifter == other->lifter && one->set == other->set;
}

static const EnteredWarmUp *prv_warm_up_of(const Workouts *workouts, const Turn *turn) {
  return &workouts->workouts[turn->lifter].exercises[turn->exercise].warm_up;
}

bool workouts_started_set(
  const Session *session,
  const Workouts *workouts,
  StartedSet *started_set
) {
  Turn next_of_its_lifter;
  *started_set = workouts->started_set;
  return workouts->has_started_set &&
    workouts_turn_of_lifter(session, workouts, started_set->turn.lifter, &next_of_its_lifter) &&
    prv_is_same_turn(&next_of_its_lifter, &started_set->turn) &&
    !(started_set->is_warm_up && prv_warm_up_of(workouts, &started_set->turn)->is_entered);
}

bool workouts_can_warm_up(const Session *session, const Workouts *workouts, uint8_t lifter) {
  Turn turn;
  return workouts_turn_of_lifter(session, workouts, lifter, &turn) && turn.set == 0 &&
    !prv_warm_up_of(workouts, &turn)->is_entered;
}

static void prv_forget_started_set(Workouts *workouts) {
  workouts->has_started_set = false;
  workouts->started_set = (StartedSet){ 0 };
}

// lifter starts their next set at the exercise under way, or with is_warm_up
// their warm-up before it.
static bool prv_start(
  const Session *session,
  Workouts *workouts,
  uint8_t lifter,
  bool is_warm_up,
  uint32_t now
) {
  Turn turn;
  StartedSet started_set;
  if (
    workouts_timed_out(workouts, now) ||
    !workouts_turn_of_lifter(session, workouts, lifter, &turn) ||
    (is_warm_up && !workouts_can_warm_up(session, workouts, lifter)) ||
    workouts_started_set(session, workouts, &started_set)
  ) {
    return false;
  }
  workouts->has_started_set = true;
  workouts->started_set = (StartedSet){ .turn = turn, .started_at = now, .is_warm_up = is_warm_up };
  return true;
}

bool workouts_start_set(const Session *session, Workouts *workouts, uint8_t lifter, uint32_t now) {
  return prv_start(session, workouts, lifter, false, now);
}

bool workouts_start_warm_up(
  const Session *session,
  Workouts *workouts,
  uint8_t lifter,
  uint32_t now
) {
  return prv_start(session, workouts, lifter, true, now);
}

bool workouts_cancel_set_start(const Session *session, Workouts *workouts) {
  StartedSet started_set;
  if (!workouts_started_set(session, workouts, &started_set)) {
    return false;
  }
  prv_forget_started_set(workouts);
  return true;
}

// How many entries a lifter has made at an exercise: the warm-up, the sets,
// then the sit-out, after which nothing is entered there.
static uint8_t prv_entry_count(const WorkoutExercise *at_exercise) {
  return (uint8_t)((at_exercise->warm_up.is_entered ? 1 : 0) + at_exercise->entered_set_count +
                   (at_exercise->sat_out ? 1 : 0));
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
  if (at_exercise->warm_up.is_entered) {
    if (index == 0) {
      return (Entry){
        .kind = EntryWarmUp,
        .exercise = exercise,
        .lifter = lifter,
        .took_seconds = at_exercise->warm_up.took_seconds,
        .entered_after_seconds = at_exercise->warm_up.entered_after_seconds,
      };
    }
    index--;
  }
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
    .took_seconds = entered_set->took_seconds,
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

bool workouts_exercise_under_way(
  const Session *session,
  const Workouts *workouts,
  uint8_t *exercise
) {
  Turn turn;
  if (!workouts_turn(session, workouts, &turn)) {
    return false;
  }
  *exercise = turn.exercise;
  // Workouts an earlier build started can have a set under way at an exercise
  // nobody chose.
  StartedSet started_set;
  Entry last_entry;
  bool is_chosen = workouts->has_chosen_exercise && workouts->chosen_exercise == turn.exercise;
  return is_chosen || workouts_started_set(session, workouts, &started_set) ||
    (workouts_last_entry(session, workouts, &last_entry) && last_entry.exercise == turn.exercise);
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

// When the latest set or warm-up standing was entered, in seconds since the
// epoch: the end of the last time either lifter was timed, as far as a set or
// warm-up can have been. started_at when none is.
static uint32_t prv_last_set_or_warm_up_entered_at(const Workouts *workouts) {
  uint16_t last_after_seconds = 0;
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
      const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
      if (
        at_exercise->warm_up.is_entered &&
        at_exercise->warm_up.entered_after_seconds > last_after_seconds
      ) {
        last_after_seconds = at_exercise->warm_up.entered_after_seconds;
      }
    }
  }
  uint32_t last_set_entered_at = workouts_ended_at(workouts);
  uint32_t last_warm_up_entered_at = workouts->started_at + last_after_seconds;
  return last_warm_up_entered_at > last_set_entered_at ? last_warm_up_entered_at
                                                       : last_set_entered_at;
}

// How long started_set, a set or a warm-up ended at now, took, entered at
// entered_after_seconds, or 0 for one whose time is not known:
// SET_MIN_TOOK_SECONDS and max_took_seconds say which. So does an entry moved
// to later than now, because another was made in the same second or the clock
// was set back, and a clock set back that leaves it ended before its start or
// started before the last set or warm-up before it was entered: to keep how
// long it took would then say it was done when it wasn't, over time another
// was.
static uint16_t prv_took_seconds(
  const Workouts *workouts,
  const StartedSet *started_set,
  uint16_t entered_after_seconds,
  uint32_t now
) {
  uint32_t started_at = started_set->started_at;
  uint32_t seconds = now > started_at ? now - started_at : 0;
  uint32_t max_took_seconds =
    started_set->is_warm_up ? WARM_UP_MAX_TOOK_SECONDS : SET_MAX_TOOK_SECONDS;
  bool is_entered_now = workouts->started_at + entered_after_seconds == now;
  bool is_known = is_entered_now && started_at >= prv_last_set_or_warm_up_entered_at(workouts) &&
    seconds >= SET_MIN_TOOK_SECONDS && seconds <= max_took_seconds;
  return is_known ? (uint16_t)seconds : 0;
}

static SetWearer prv_set_wearer(const Session *session, const Workouts *workouts, uint8_t lifter) {
  uint8_t wearer;
  if (!workouts_wearer(session, workouts, &wearer)) {
    return SetWearerNotKnown;
  }
  return wearer == lifter ? SetWearerWasItsLifter : SetWearerWasTheOther;
}

bool workouts_enter_warm_up(const Session *session, Workouts *workouts, uint32_t now) {
  StartedSet started_set;
  if (
    workouts_timed_out(workouts, now) || !workouts_started_set(session, workouts, &started_set) ||
    !started_set.is_warm_up
  ) {
    return false;
  }
  uint16_t entered_after_seconds = prv_entered_after_seconds(session, workouts, now);
  workouts->workouts[started_set.turn.lifter].exercises[started_set.turn.exercise].warm_up =
    (EnteredWarmUp){
      .is_entered = true,
      .entered_after_seconds = entered_after_seconds,
      .took_seconds = prv_took_seconds(workouts, &started_set, entered_after_seconds, now),
    };
  prv_forget_started_set(workouts);
  return true;
}

bool workouts_enter_set(const Session *session, Workouts *workouts, uint8_t reps, uint32_t now) {
  Turn turn;
  StartedSet started_set;
  bool has_started_set = workouts_started_set(session, workouts, &started_set);
  if (
    workouts_timed_out(workouts, now) || !workouts_turn(session, workouts, &turn) ||
    reps > SESSION_MAX_REPS || (has_started_set && started_set.is_warm_up)
  ) {
    return false;
  }
  EnteredSet entered_set = {
    .entered_after_seconds = prv_entered_after_seconds(session, workouts, now),
    .reps = reps,
  };
  if (has_started_set) {
    entered_set.took_seconds =
      (uint8_t)prv_took_seconds(workouts, &started_set, entered_set.entered_after_seconds, now);
    entered_set.wearer = prv_set_wearer(session, workouts, turn.lifter);
  }
  WorkoutExercise *at_exercise = &workouts->workouts[turn.lifter].exercises[turn.exercise];
  at_exercise->entered_sets[turn.set] = entered_set;
  at_exercise->entered_set_count++;
  prv_forget_started_set(workouts);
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
  if (lifter == turn.lifter) {
    prv_forget_started_set(workouts);
  }
  return true;
}

// Whether anything but the set under way can change at now: that set is ended
// or cancelled first.
static bool prv_takes_changes(const Session *session, const Workouts *workouts, uint32_t now) {
  StartedSet started_set;
  return workouts->phase == WorkoutsUnderway && !workouts_timed_out(workouts, now) &&
    !workouts_started_set(session, workouts, &started_set);
}

bool workouts_change_wearer(
  const Session *session,
  Workouts *workouts,
  uint8_t wearer,
  uint32_t now
) {
  if (!prv_takes_changes(session, workouts, now) || wearer >= session->lifter_count) {
    return false;
  }
  workouts->has_wearer = true;
  workouts->wearer = wearer;
  return true;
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
  Turn turn;
  if (
    !prv_takes_changes(session, workouts, now) || exercise >= session->exercise_count ||
    !prv_turn_at_exercise(session, workouts, exercise, &turn)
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
  if (entry->kind == EntryWarmUp) {
    return at_exercise->warm_up.is_entered &&
      at_exercise->warm_up.entered_after_seconds == entry->entered_after_seconds;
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
    !prv_takes_changes(session, workouts, now) || entry->kind != EntrySet ||
    !prv_is_entered(session, workouts, entry) || reps > SESSION_MAX_REPS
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
  if (entry->kind == EntryWarmUp) {
    at_exercise->warm_up = (EnteredWarmUp){ 0 };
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
    !prv_takes_changes(session, workouts, now) || !prv_is_entered(session, workouts, entry) ||
    !workouts_last_entry(session, workouts, &last_entry)
  ) {
    return false;
  }
  // Were a start left over for the set taken back, that set would be under way
  // again.
  prv_forget_started_set(workouts);
  // No two entries have the same time.
  bool is_last_entry = entry->entered_after_seconds == last_entry.entered_after_seconds;
  uint8_t exercise_under_way;
  if (is_last_entry || !workouts_exercise_under_way(session, workouts, &exercise_under_way)) {
    exercise_under_way = entry->exercise;
  }
  prv_remove_entry(&workouts->workouts[entry->lifter].exercises[entry->exercise], entry);
  // The set given back can put none under way, or another: an earlier one in
  // the session's order, or the chosen one, done until now. Choosing the
  // exercise only then leaves the choice as it was wherever the rule already
  // gives it.
  uint8_t exercise_by_rule;
  if (
    !workouts_exercise_under_way(session, workouts, &exercise_by_rule) ||
    exercise_by_rule != exercise_under_way
  ) {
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
      prv_forget_started_set(workouts);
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
