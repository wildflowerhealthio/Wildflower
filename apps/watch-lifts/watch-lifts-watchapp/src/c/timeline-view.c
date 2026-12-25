#include "timeline-view.h"

uint8_t timeline_view_reps_asked_for(const Session *session, const Stop *stop) {
  return stop->kind == StopEntry
    ? session->exercises[stop->entry.exercise].planned[stop->entry.lifter].reps
    : session->exercises[stop->turn.exercise].planned[stop->turn.lifter].reps;
}

static void prv_ask_reps(TimelineView *view, TimelineQuestion question, uint8_t reps) {
  view->question = question;
  view->reps = reps;
  view->answers_other_than_reps = false;
}

TimelineView timeline_view_make(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline
) {
  TimelineView view = { .cursor = timeline->now, .question = QuestionNone };
  StartedSet started_set;
  if (workouts_started_set(session, workouts, &started_set)) {
    uint8_t reps_asked_for = timeline_view_reps_asked_for(session, &timeline->stops[timeline->now]);
    prv_ask_reps(&view, QuestionRepsOfStartedSet, reps_asked_for);
  }
  return view;
}

// What Select does at a stop to come of exercise.
static TimelineSelect prv_select_exercise(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise
) {
  if (workouts->phase == WorkoutsNotStarted) {
    return SelectStartsWorkouts;
  }
  Turn turn;
  bool is_under_way = workouts_turn(session, workouts, &turn) && turn.exercise == exercise;
  return is_under_way ? SelectDoesNothing : SelectChoosesExercise;
}

TimelineSelect timeline_view_select(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  const TimelineView *view
) {
  const Stop *stop = &timeline->stops[view->cursor];
  switch (stop->kind) {
    case StopStart:
      if (workouts->phase == WorkoutsNotStarted) {
        return SelectStartsWorkouts;
      }
      return session->lifter_count > 1 ? SelectChangesWearer : SelectDoesNothing;
    case StopExercise:
      return view->cursor < timeline->now ? SelectDoesNothing
                                          : prv_select_exercise(session, workouts, stop->exercise);
    case StopEntry:
      return SelectChangesEntry;
    case StopTurn:
      return view->cursor == timeline->now
        ? SelectStartsSet
        : prv_select_exercise(session, workouts, stop->turn.exercise);
    case StopFinish:
      return workouts->phase == WorkoutsNotStarted ? SelectDoesNothing : SelectFinishes;
  }
  return SelectDoesNothing;
}

// Starting the workouts with the watch on wearer, from stop: the start, or a
// stop of the exercise to start with.
static TimelineAct prv_start_workouts(const Stop *stop, uint8_t wearer) {
  TimelineAct act = { .kind = ActStartWorkouts, .wearer = wearer };
  act.has_exercise = timeline_stop_exercise(stop, &act.exercise);
  return act;
}

static void prv_ask_wearer(TimelineView *view, uint8_t wearer_offered) {
  view->question = QuestionWearer;
  view->wearer = wearer_offered;
}

static TimelineAct prv_press_select(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  uint8_t wearer_offered,
  TimelineView *view
) {
  const Stop *stop = &timeline->stops[view->cursor];
  switch (timeline_view_select(session, workouts, timeline, view)) {
    case SelectDoesNothing:
      break;
    case SelectStartsWorkouts:
      if (session->lifter_count == 1) {
        return prv_start_workouts(stop, 0);
      }
      prv_ask_wearer(view, wearer_offered);
      break;
    case SelectChangesWearer:
      prv_ask_wearer(view, wearer_offered);
      break;
    case SelectStartsSet:
      return (TimelineAct){ .kind = ActStartSet };
    case SelectChoosesExercise: {
      TimelineAct act = { .kind = ActChooseExercise };
      timeline_stop_exercise(stop, &act.exercise);
      return act;
    }
    case SelectChangesEntry:
      if (stop->entry.kind == EntrySitOut) {
        view->question = QuestionTakeBackSitOut;
      } else {
        prv_ask_reps(view, QuestionRepsOfEnteredSet, stop->entry.reps);
      }
      break;
    case SelectFinishes:
      view->question = QuestionFinish;
      break;
  }
  return (TimelineAct){ .kind = ActNone };
}

// The act that gives view's answer to its question.
static TimelineAct prv_answer(
  const Workouts *workouts,
  const Timeline *timeline,
  const TimelineView *view
) {
  const Stop *stop = &timeline->stops[view->cursor];
  switch (view->question) {
    case QuestionNone:
      break;
    case QuestionRepsOfStartedSet:
      return view->answers_other_than_reps
        ? (TimelineAct){ .kind = ActSitOut, .lifter = stop->turn.lifter }
        : (TimelineAct){ .kind = ActEnterSet, .reps = view->reps };
    case QuestionRepsOfEnteredSet:
      return view->answers_other_than_reps
        ? (TimelineAct){ .kind = ActTakeBackEntry, .entry = stop->entry }
        : (TimelineAct){ .kind = ActChangeReps, .entry = stop->entry, .reps = view->reps };
    case QuestionTakeBackSitOut:
      return (TimelineAct){ .kind = ActTakeBackEntry, .entry = stop->entry };
    case QuestionWearer:
      return workouts->phase == WorkoutsNotStarted
        ? prv_start_workouts(stop, view->wearer)
        : (TimelineAct){ .kind = ActChangeWearer, .wearer = view->wearer };
    case QuestionFinish:
      return (TimelineAct){ .kind = ActFinishWorkouts };
  }
  return (TimelineAct){ .kind = ActNone };
}

static void prv_change_reps(TimelineView *view, uint8_t reps_asked_for, bool is_up) {
  if (is_up && view->reps == reps_asked_for) {
    view->answers_other_than_reps = true;
  } else if (is_up) {
    view->reps++;
  } else if (view->answers_other_than_reps) {
    view->answers_other_than_reps = false;
  } else if (view->reps > 0) {
    view->reps--;
  }
}

static void prv_change_answer(
  const Session *session,
  const Stop *stop,
  bool is_up,
  TimelineView *view
) {
  switch (view->question) {
    case QuestionRepsOfStartedSet:
    case QuestionRepsOfEnteredSet:
      prv_change_reps(view, timeline_view_reps_asked_for(session, stop), is_up);
      break;
    case QuestionWearer:
      // The first lifter's name is above the second's.
      view->wearer = is_up ? 0 : 1;
      break;
    case QuestionNone:
    case QuestionTakeBackSitOut:
    case QuestionFinish:
      break;
  }
}

static TimelineAct prv_press_while_asked(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  TimelinePress press,
  TimelineView *view
) {
  const Stop *stop = &timeline->stops[view->cursor];
  switch (press) {
    case PressSelect:
      return prv_answer(workouts, timeline, view);
    case PressUp:
    case HoldUp:
      prv_change_answer(session, stop, true, view);
      break;
    case PressDown:
    case HoldDown:
      prv_change_answer(session, stop, false, view);
      break;
    case PressBack:
      if (view->question == QuestionRepsOfStartedSet) {
        return (TimelineAct){ .kind = ActCancelSetStart };
      }
      view->question = QuestionNone;
      break;
  }
  return (TimelineAct){ .kind = ActNone };
}

// The stop before or after cursor; cursor itself at the ends.
static uint16_t prv_stop_beside(const Timeline *timeline, uint16_t cursor, bool is_back) {
  if (is_back) {
    return cursor > 0 ? cursor - 1 : cursor;
  }
  return cursor + 1 < timeline->stop_count ? cursor + 1 : cursor;
}

// Where a held Up or Down goes from cursor.
static uint16_t prv_landmark_beside(const Timeline *timeline, uint16_t cursor, bool is_back) {
  uint16_t last = timeline->stop_count - 1;
  uint16_t stop = prv_stop_beside(timeline, cursor, is_back);
  while (stop > 0 && stop < last && stop != timeline->now &&
         timeline->stops[stop].kind != StopExercise) {
    stop = prv_stop_beside(timeline, stop, is_back);
  }
  return stop;
}

TimelineAct timeline_view_press(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  uint8_t wearer_offered,
  TimelinePress press,
  TimelineView *view
) {
  if (view->question != QuestionNone) {
    return prv_press_while_asked(session, workouts, timeline, press, view);
  }
  switch (press) {
    case PressSelect:
      return prv_press_select(session, workouts, timeline, wearer_offered, view);
    case PressUp:
    case PressDown:
      view->cursor = prv_stop_beside(timeline, view->cursor, press == PressUp);
      break;
    case HoldUp:
    case HoldDown:
      view->cursor = prv_landmark_beside(timeline, view->cursor, press == HoldUp);
      break;
    case PressBack:
      if (view->cursor == timeline->now) {
        return (TimelineAct){ .kind = ActLeaveApp };
      }
      view->cursor = timeline->now;
      break;
  }
  return (TimelineAct){ .kind = ActNone };
}
