#include "workout-log.h"

static void prv_add_line(WorkoutLog *log, LogLine line) {
  log->lines[log->line_count++] = line;
}

static void prv_add_choice(WorkoutLog *log, LogChoice choice) {
  log->choices[log->choice_count++] = choice;
}

static void prv_add_choice_of_kind(WorkoutLog *log, LogChoiceKind kind) {
  prv_add_choice(log, (LogChoice){ .kind = kind });
}

// The heading of exercise, unless the last line is already under it.
static void prv_add_heading(WorkoutLog *log, uint8_t exercise) {
  uint16_t heading;
  if (
    workout_log_heading_over(log, (uint16_t)(log->line_count - 1), &heading) &&
    log->lines[heading].exercise == exercise
  ) {
    return;
  }
  prv_add_line(log, (LogLine){ .kind = LineExercise, .exercise = exercise });
}

// Whether the lifters have got as far as an exercise: before that there is
// nothing to finish or cancel.
static bool prv_has_begun(const Session *session, const Workouts *workouts) {
  uint8_t exercise_under_way;
  Entry last_entry;
  return workouts->phase == WorkoutsUnderway &&
    (workouts_exercise_under_way(session, workouts, &exercise_under_way) ||
     workouts_last_entry(session, workouts, &last_entry));
}

static void prv_add_lines(const Session *session, const Workouts *workouts, WorkoutLog *log) {
  if (prv_has_begun(session, workouts)) {
    prv_add_line(log, (LogLine){ .kind = LineCancelWorkout });
  }
  log->plan_line = (uint8_t)log->line_count;
  prv_add_line(log, (LogLine){ .kind = LinePlan });
  if (workouts->phase == WorkoutsNotStarted) {
    return;
  }
  if (session->lifter_count > 1) {
    prv_add_line(log, (LogLine){ .kind = LineWearer });
  }
  EntriesPassed passed = { 0 };
  Entry entry;
  while (workouts_next_entry(session, workouts, &passed, &entry)) {
    prv_add_heading(log, entry.exercise);
    prv_add_line(log, (LogLine){ .kind = LineEntry, .entry = entry });
  }
  uint8_t exercise_under_way;
  if (workouts_exercise_under_way(session, workouts, &exercise_under_way)) {
    prv_add_heading(log, exercise_under_way);
  }
  if (workouts->phase == WorkoutsFinished) {
    prv_add_line(log, (LogLine){ .kind = LineFinished });
  }
}

static LogEnd prv_end_of_underway(
  const Session *session,
  const Workouts *workouts,
  LogAsked asked,
  bool has_waiting_session
) {
  Turn turn;
  StartedSet started_set;
  uint8_t exercise;
  if (workouts_started_set(session, workouts, &started_set)) {
    return started_set.is_warm_up ? EndHasWarmUpUnderWay : EndHasSetUnderWay;
  }
  if (asked == AskedToCancel && prv_has_begun(session, workouts)) {
    return EndAsksToCancel;
  }
  if (asked == AskedToTakeNewPlan && has_waiting_session) {
    return EndAsksToTakeNewPlan;
  }
  if (!workouts_turn(session, workouts, &turn)) {
    return EndIsAllDone;
  }
  if (asked == AskedToFinish) {
    return EndAsksToFinish;
  }
  return workouts_exercise_under_way(session, workouts, &exercise) ? EndOffersSet : EndAsksExercise;
}

static LogEnd prv_end(const HeldWorkouts *held, LogAsked asked) {
  if (held->session == NULL) {
    return EndWaitsForPlan;
  }
  switch (held->workouts->phase) {
    case WorkoutsNotStarted:
      return asked == AskedToStart && held->session->lifter_count > 1 ? EndAsksWearer
                                                                      : EndShowsPlan;
    case WorkoutsUnderway:
      return prv_end_of_underway(
        held->session,
        held->workouts,
        asked,
        held->waiting_session != NULL
      );
    case WorkoutsFinished:
      if (workouts_all_received_by_phone(held->workouts)) {
        return EndIsOnPhone;
      }
      return asked == AskedToDiscard ? EndAsksToDiscard : EndIsSending;
  }
  return EndWaitsForPlan;
}

static bool prv_some_lifter_has_sets_left(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise
) {
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    if (workouts_lifter_standing(session, workouts, exercise, lifter) == LifterHasSetsLeft) {
      return true;
    }
  }
  return false;
}

// lifter's warm-up, when they can take one, then their next set.
static void prv_add_choices_of_lifter(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  WorkoutLog *log
) {
  if (workouts_can_warm_up(session, workouts, lifter)) {
    prv_add_choice(log, (LogChoice){ .kind = ChoiceWarmUp, .lifter = lifter });
  }
  prv_add_choice(log, (LogChoice){ .kind = ChoiceSet, .lifter = lifter });
}

// What the workouts under way go on to: the warm-up and set of whoever's turn
// it is, the other lifter's, then every other exercise with sets left.
static void prv_add_choices_of_what_is_next(
  const Session *session,
  const Workouts *workouts,
  WorkoutLog *log
) {
  uint8_t exercise_under_way = 0;
  Turn turn;
  bool offers_set = log->end == EndOffersSet &&
    workouts_exercise_under_way(session, workouts, &exercise_under_way) &&
    workouts_turn(session, workouts, &turn);
  if (offers_set) {
    prv_add_choices_of_lifter(session, workouts, turn.lifter, log);
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      Turn turn_of_other;
      if (
        lifter != turn.lifter && workouts_turn_of_lifter(session, workouts, lifter, &turn_of_other)
      ) {
        prv_add_choices_of_lifter(session, workouts, lifter, log);
        log->asks_who_goes_first = turn.set == 0 && turn_of_other.set == 0;
      }
    }
  }
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    if (
      !(offers_set && exercise == exercise_under_way) &&
      prv_some_lifter_has_sets_left(session, workouts, exercise)
    ) {
      prv_add_choice(log, (LogChoice){ .kind = ChoiceExercise, .exercise = exercise });
    }
  }
}

bool workout_log_offers_warm_up_again(
  const Session *session,
  const Workouts *workouts,
  const Entry *entry
) {
  const WorkoutExercise *at_exercise =
    &workouts->workouts[entry->lifter].exercises[entry->exercise];
  if (at_exercise->entered_set_count > 0 || at_exercise->sat_out) {
    return false;
  }
  Entry last_entry;
  uint8_t exercise_under_way;
  bool is_last_entry = workouts_last_entry(session, workouts, &last_entry) &&
    last_entry.entered_after_seconds == entry->entered_after_seconds;
  return is_last_entry || !workouts_exercise_under_way(session, workouts, &exercise_under_way) ||
    exercise_under_way == entry->exercise;
}

static void prv_add_choices(const HeldWorkouts *held, WorkoutLog *log) {
  switch (log->end) {
    case EndWaitsForPlan:
    case EndHasSetUnderWay:
    case EndHasWarmUpUnderWay:
    case EndIsOnPhone:
      return;
    case EndShowsPlan:
      prv_add_choice_of_kind(log, ChoiceStart);
      return;
    case EndAsksWearer:
      for (uint8_t lifter = 0; lifter < held->session->lifter_count; lifter++) {
        prv_add_choice(log, (LogChoice){ .kind = ChoiceWearer, .lifter = lifter });
      }
      return;
    case EndAsksToFinish:
      prv_add_choice_of_kind(log, ChoiceKeepLifting);
      prv_add_choice_of_kind(log, ChoiceFinish);
      prv_add_choice_of_kind(log, ChoiceCancelWorkout);
      return;
    case EndAsksToCancel:
      prv_add_choice_of_kind(log, ChoiceKeepLifting);
      prv_add_choice_of_kind(log, ChoiceCancelForGood);
      return;
    case EndAsksToTakeNewPlan:
      prv_add_choice_of_kind(log, ChoiceKeepLifting);
      prv_add_choice_of_kind(log, ChoiceTakeNewPlan);
      return;
    case EndIsSending:
      prv_add_choice_of_kind(log, ChoiceDiscard);
      return;
    case EndAsksToDiscard:
      prv_add_choice_of_kind(log, ChoiceKeepWorkouts);
      prv_add_choice_of_kind(log, ChoiceDiscardForGood);
      return;
    case EndAsksExercise:
    case EndOffersSet:
      prv_add_choices_of_what_is_next(held->session, held->workouts, log);
      if (prv_has_begun(held->session, held->workouts)) {
        prv_add_choice_of_kind(log, ChoiceFinishEarly);
      }
      break;
    case EndIsAllDone:
      prv_add_choice_of_kind(log, ChoiceFinish);
      break;
  }
  if (held->waiting_session != NULL) {
    prv_add_choice_of_kind(log, ChoiceNewPlan);
  }
}

// How many of the plan's exercises it takes one stop each to scroll past.
static uint8_t prv_exercises_past_the_screen(const HeldWorkouts *held) {
  if (
    held->session == NULL || held->session->exercise_count <= WORKOUT_LOG_PLAN_EXERCISES_AT_ONCE
  ) {
    return 0;
  }
  return (uint8_t)(held->session->exercise_count - WORKOUT_LOG_PLAN_EXERCISES_AT_ONCE);
}

void workout_log_make(const HeldWorkouts *held, LogAsked asked, WorkoutLog *log) {
  log->line_count = 0;
  log->plan_line = 0;
  log->choice_count = 0;
  log->plan_stop_count = 0;
  log->end_stop_count = 0;
  log->choice_offered = 0;
  log->asks_who_goes_first = false;
  log->takes_changes = held->session != NULL && held->workouts->phase == WorkoutsUnderway;
  if (held->session != NULL) {
    prv_add_lines(held->session, held->workouts, log);
  }
  log->end = prv_end(held, asked);
  prv_add_choices(held, log);
  uint8_t exercises_past_the_screen = prv_exercises_past_the_screen(held);
  if (log->end == EndShowsPlan) {
    log->end_stop_count = exercises_past_the_screen;
    return;
  }
  if (held->session != NULL) {
    log->plan_stop_count = (uint8_t)(1 + exercises_past_the_screen);
  }
  bool has_nobody_to_offer = log->end == EndAsksWearer && !held->wearer_offered.has_lifter;
  bool begins_on_no_choice =
    log->choice_count == 0 || log->end == EndIsSending || has_nobody_to_offer;
  log->end_stop_count = begins_on_no_choice ? 1 : 0;
  if (log->end == EndAsksWearer && !has_nobody_to_offer) {
    log->choice_offered = held->wearer_offered.lifter;
  }
}

bool workout_log_has_open_plan(const WorkoutLog *log) {
  return log->end == EndShowsPlan;
}

// The lines but the plan's, which has stops of its own: a stop each.
static uint16_t prv_lines_but_plan(const WorkoutLog *log) {
  return log->line_count > 0 ? (uint16_t)(log->line_count - 1) : 0;
}

uint16_t workout_log_first_stop_of_end(const WorkoutLog *log) {
  return (uint16_t)(log->plan_stop_count + prv_lines_but_plan(log));
}

uint16_t workout_log_stop_to_come_to(const WorkoutLog *log) {
  return (uint16_t)(workout_log_first_stop_of_end(log) + log->choice_offered);
}

uint16_t workout_log_stop_count(const WorkoutLog *log) {
  return (uint16_t)(workout_log_first_stop_of_end(log) + log->end_stop_count + log->choice_count);
}

uint16_t workout_log_stop_of_line(const WorkoutLog *log, uint16_t line) {
  if (line < log->plan_line) {
    return line;
  }
  return (uint16_t)(log->plan_stop_count + line - 1);
}

LogStop workout_log_stop(const WorkoutLog *log, uint16_t index) {
  uint16_t end = workout_log_first_stop_of_end(log);
  if (index < log->plan_line) {
    return (LogStop){ .kind = StopLine, .index = index };
  }
  if (index < log->plan_line + log->plan_stop_count) {
    return (LogStop){
      .kind = StopLine,
      .index = log->plan_line,
      .plan_exercise = (uint8_t)(index - log->plan_line),
    };
  }
  if (index < end) {
    return (LogStop){ .kind = StopLine, .index = (uint16_t)(index - log->plan_stop_count + 1) };
  }
  if (index < end + log->end_stop_count) {
    return (LogStop){ .kind = StopEnd, .plan_exercise = (uint8_t)(index - end) };
  }
  return (LogStop){
    .kind = StopChoice,
    .index = (uint16_t)(index - end - log->end_stop_count),
  };
}

bool workout_log_heading_over(const WorkoutLog *log, uint16_t line, uint16_t *heading) {
  for (uint16_t index = line; index > 0; index--) {
    if (log->lines[index].kind == LineExercise) {
      *heading = index;
      return true;
    }
  }
  return false;
}
