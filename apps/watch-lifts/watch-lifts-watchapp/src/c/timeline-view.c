#include "timeline-view.h"

uint8_t timeline_view_reps_asked_for(const Session *session, const Stop *stop) {
  return stop->kind == StopEntry
    ? session->exercises[stop->entry.exercise].planned[stop->entry.lifter].reps
    : session->exercises[stop->turn.exercise].planned[stop->turn.lifter].reps;
}

// Where a question of reps starts: at those entered, and for a set under way
// at those asked for, so two quick presses enter a set done as asked.
static uint8_t prv_starting_reps(const Session *session, const Stop *stop) {
  return stop->kind == StopEntry ? stop->entry.reps : timeline_view_reps_asked_for(session, stop);
}

static void prv_ignore_select(TimelineView *view) {
  view->ignores_select = true;
  view->starts_ignoring_select = true;
}

static void prv_ask_reps(TimelineView *view, TimelineQuestion question, uint8_t reps) {
  view->question = question;
  view->reps = reps;
  view->answers_other_than_reps = false;
}

bool timeline_view_has_answer(const TimelineView *view) {
  return view->question != QuestionWearer || view->wearer.has_lifter;
}

TimelineView timeline_view_make(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline
) {
  TimelineView view = { .cursor = timeline->now, .question = QuestionNone };
  StartedSet started_set;
  if (workouts_started_set(session, workouts, &started_set)) {
    const Stop *stop = &timeline->stops[timeline->now];
    prv_ask_reps(&view, QuestionRepsOfStartedSet, prv_starting_reps(session, stop));
  }
  if (timeline->stops[timeline->now].kind == StopFinish) {
    prv_ignore_select(&view);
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

static void prv_ask_wearer(TimelineView *view, WearerAnswer wearer_offered) {
  view->question = QuestionWearer;
  view->wearer = wearer_offered;
  if (wearer_offered.has_lifter) {
    prv_ignore_select(view);
  }
}

static TimelineAct prv_press_select(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  WearerAnswer wearer_offered,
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
      return (TimelineAct){ .kind = ActStartSet, .lifter = stop->turn.lifter };
    case SelectChoosesExercise: {
      TimelineAct act = { .kind = ActChooseExercise };
      timeline_stop_exercise(stop, &act.exercise);
      return act;
    }
    case SelectChangesEntry:
      if (stop->entry.kind == EntrySitOut) {
        view->question = QuestionTakeBackSitOut;
      } else {
        prv_ask_reps(view, QuestionRepsOfEnteredSet, prv_starting_reps(session, stop));
      }
      break;
    case SelectFinishes:
      view->question = QuestionFinish;
      prv_ignore_select(view);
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
        ? prv_start_workouts(stop, view->wearer.lifter)
        : (TimelineAct){ .kind = ActChangeWearer, .wearer = view->wearer.lifter };
    case QuestionFinish:
      return (TimelineAct){ .kind = ActFinishWorkouts };
  }
  return (TimelineAct){ .kind = ActNone };
}

// The answer goes below 0, to something other than reps. A Select close behind
// was meant for the reps before it: for one fewer, say, when Down was held a
// little too long.
static void prv_answer_other_than_reps(TimelineView *view) {
  if (!view->answers_other_than_reps) {
    view->reps = 0;
    view->answers_other_than_reps = true;
    prv_ignore_select(view);
  }
}

static void prv_answer_reps(TimelineView *view, uint8_t reps) {
  view->reps = reps;
  view->answers_other_than_reps = false;
  view->ignores_select = false;
}

static void prv_change_reps(TimelineView *view, bool is_up) {
  if (is_up && view->answers_other_than_reps) {
    prv_answer_reps(view, 0);
  } else if (is_up && view->reps < SESSION_MAX_REPS) {
    view->reps++;
  } else if (!is_up && view->reps == 0) {
    prv_answer_other_than_reps(view);
  } else if (!is_up) {
    view->reps--;
  }
}

// A held Down or Up in a question of reps, whose first answer was
// starting_reps.
static void prv_jump_reps(TimelineView *view, uint8_t starting_reps, bool is_up) {
  if (!is_up) {
    prv_answer_other_than_reps(view);
  } else if (view->answers_other_than_reps) {
    prv_answer_reps(view, starting_reps);
  } else {
    prv_change_reps(view, is_up);
  }
}

static void prv_change_answer(
  const Session *session,
  const Stop *stop,
  bool is_up,
  bool is_held,
  TimelineView *view
) {
  switch (view->question) {
    case QuestionRepsOfStartedSet:
    case QuestionRepsOfEnteredSet:
      if (is_held) {
        prv_jump_reps(view, prv_starting_reps(session, stop), is_up);
      } else {
        prv_change_reps(view, is_up);
      }
      break;
    case QuestionWearer:
      // The first lifter's name is above the second's.
      view->wearer = (WearerAnswer){ .has_lifter = true, .lifter = is_up ? 0 : 1 };
      view->ignores_select = false;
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
      if (timeline_view_has_answer(view)) {
        return prv_answer(workouts, timeline, view);
      }
      break;
    case PressUp:
    case HoldUp:
      prv_change_answer(session, stop, true, press == HoldUp, view);
      break;
    case PressDown:
    case HoldDown:
      prv_change_answer(session, stop, false, press == HoldDown, view);
      break;
    case PressBack:
      if (view->question == QuestionRepsOfStartedSet) {
        return (TimelineAct){ .kind = ActCancelSetStart };
      }
      view->question = QuestionNone;
      view->ignores_select = false;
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

static void prv_move_to(TimelineView *view, uint16_t cursor) {
  if (cursor != view->cursor) {
    view->cursor = cursor;
    view->ignores_select = false;
  }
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
  WearerAnswer wearer_offered,
  TimelinePress press,
  TimelineView *view
) {
  view->starts_ignoring_select = false;
  if (press == PressSelect && view->ignores_select) {
    prv_ignore_select(view);
    return (TimelineAct){ .kind = ActNone };
  }
  if (view->question != QuestionNone) {
    return prv_press_while_asked(session, workouts, timeline, press, view);
  }
  switch (press) {
    case PressSelect:
      return prv_press_select(session, workouts, timeline, wearer_offered, view);
    case PressUp:
    case PressDown:
      prv_move_to(view, prv_stop_beside(timeline, view->cursor, press == PressUp));
      break;
    case HoldUp:
    case HoldDown:
      prv_move_to(view, prv_landmark_beside(timeline, view->cursor, press == HoldUp));
      break;
    case PressBack:
      if (view->cursor == timeline->now) {
        return (TimelineAct){ .kind = ActLeaveApp };
      }
      prv_move_to(view, timeline->now);
      break;
  }
  return (TimelineAct){ .kind = ActNone };
}
