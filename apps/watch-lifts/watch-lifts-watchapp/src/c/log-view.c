#include <string.h>

#include "log-view.h"

static LogAct prv_no_act(void) {
  return (LogAct){ .kind = ActNone };
}

static void prv_ignore_select(LogView *view) {
  view->ignores_select = true;
  view->starts_ignoring_select = true;
}

static void prv_answer_reps(LogView *view, uint8_t reps) {
  view->reps = reps;
  view->answers_other_than_reps = false;
}

static uint8_t prv_reps_asked_for(const Session *session, uint8_t exercise, uint8_t lifter) {
  return session->exercises[exercise].planned[lifter].reps;
}

// Where an answer of reps starts: at those entered, and for the set under way
// at those asked for, so two quick presses enter a set done as asked.
static uint8_t prv_starting_reps(const HeldWorkouts *held, const LogView *view) {
  if (view->log.end == EndHasSetUnderWay) {
    StartedSet started_set;
    workouts_started_set(held->session, held->workouts, &started_set);
    return prv_reps_asked_for(held->session, started_set.turn.exercise, started_set.turn.lifter);
  }
  return view->log.lines[log_view_stop(view).index].entry.reps;
}

// Finishing once every set is done takes one press and asks nothing, so a run of
// presses never gives it on the way past.
static bool prv_is_at_unasked_finish(const LogView *view) {
  LogStop stop = log_view_stop(view);
  return view->log.end == EndIsAllDone && stop.kind == StopChoice &&
    view->log.choices[stop.index].kind == ChoiceFinish;
}

// Whether the cursor is at the lifter the wearer question offers.
static bool prv_is_at_wearer_offered(const LogView *view) {
  return view->log.end == EndAsksWearer && log_view_stop(view).kind == StopChoice &&
    view->cursor == workout_log_stop_to_come_to(&view->log);
}

// Whether a set or a warm-up is under way: presses then answer it.
static bool prv_has_under_way(const LogView *view) {
  return view->log.end == EndHasSetUnderWay || view->log.end == EndHasWarmUpUnderWay;
}

// Goes to the end of the log with asked asked there, or nothing.
static void prv_go_to_end(const HeldWorkouts *held, LogAsked asked, LogView *view) {
  workout_log_make(held, asked, &view->log);
  view->asked = asked;
  if (asked == AskedToTakeNewPlan) {
    memcpy(view->asked_session_id, held->waiting_session->id, SESSION_ID_SIZE);
  }
  view->cursor = workout_log_stop_to_come_to(&view->log);
  view->is_asked_from_top = false;
  view->edit = EditNothing;
  view->ignores_select = false;
  // The wearer question with nobody to offer has nothing for Select to answer.
  bool has_an_answer = log_view_stop(view).kind == StopChoice;
  if (prv_is_at_unasked_finish(view) || (asked != AskedNothing && has_an_answer)) {
    prv_ignore_select(view);
  }
}

void log_view_open(const HeldWorkouts *held, LogView *view) {
  view->starts_ignoring_select = false;
  view->wearer = (WearerAnswer){ .has_lifter = false };
  prv_go_to_end(held, AskedNothing, view);
  prv_answer_reps(view, 0);
  if (view->log.end == EndHasSetUnderWay) {
    prv_answer_reps(view, prv_starting_reps(held, view));
  }
  if (view->log.end == EndHasWarmUpUnderWay) {
    prv_ignore_select(view);
  }
}

// Moves the cursor. Coming to the end of the log from its lines is coming to
// what is offered there.
static void prv_move_to(LogView *view, uint16_t cursor) {
  uint16_t end = workout_log_first_stop_of_end(&view->log);
  bool comes_to_end = view->cursor < end && cursor >= end;
  uint16_t stop = comes_to_end ? workout_log_stop_to_come_to(&view->log) : cursor;
  if (stop == view->cursor) {
    return;
  }
  view->cursor = stop;
  view->ignores_select = false;
  if (prv_is_at_unasked_finish(view) || (comes_to_end && prv_is_at_wearer_offered(view))) {
    prv_ignore_select(view);
  }
}

// Closes what is asked: to the end of the log with nothing asked, or to the
// line above the plan where cancelling was asked from there.
static void prv_close_question(const HeldWorkouts *held, LogView *view) {
  bool is_back_to_top = view->asked == AskedToCancel && view->is_asked_from_top;
  prv_go_to_end(held, AskedNothing, view);
  if (is_back_to_top) {
    prv_move_to(view, 0);
  }
}

// Whether the session waiting is the one the lifters are asked about.
static bool prv_waits_as_asked(const HeldWorkouts *held, const LogView *view) {
  return held->waiting_session != NULL &&
    session_has_id(held->waiting_session, view->asked_session_id);
}

void log_view_refresh(const HeldWorkouts *held, LogView *view) {
  LogEnd end_before = view->log.end;
  view->starts_ignoring_select = false;
  bool is_at_end = view->cursor >= workout_log_first_stop_of_end(&view->log);
  uint8_t plan_line_before = view->log.plan_line;
  if (view->asked == AskedToTakeNewPlan && !prv_waits_as_asked(held, view)) {
    view->asked = AskedNothing;
  }
  workout_log_make(held, view->asked, &view->log);
  // The line above the plan comes or goes, as when the workouts time out: the
  // cursor stays on its line, and from that one goes to the plan.
  if (!is_at_end && view->log.plan_line != plan_line_before) {
    view->cursor = view->cursor < plan_line_before
      ? view->log.plan_line
      : (uint16_t)(view->cursor - plan_line_before + view->log.plan_line);
  }
  if (view->log.end == end_before) {
    uint16_t last_stop = (uint16_t)(workout_log_stop_count(&view->log) - 1);
    if (view->cursor > last_stop) {
      prv_move_to(view, last_stop);
    }
    return;
  }
  // What was asked is no question any more.
  view->asked = AskedNothing;
  if (is_at_end) {
    prv_go_to_end(held, AskedNothing, view);
    // A press may be on its way to what was there.
    prv_ignore_select(view);
  }
}

LogStop log_view_stop(const LogView *view) {
  return workout_log_stop(&view->log, view->cursor);
}

bool log_view_changes_answer(const LogView *view) {
  return view->log.end == EndHasSetUnderWay || view->edit == EditReps || view->edit == EditWearer;
}

static LogSelect prv_select_of_choice(LogChoiceKind kind) {
  return kind == ChoiceStart || kind == ChoiceSet || kind == ChoiceWarmUp ? SelectStarts
                                                                          : SelectAnswers;
}

static LogSelect prv_select_of_line(const LogView *view, const LogLine *line) {
  if (line->kind == LineCancelWorkout) {
    return SelectAnswers;
  }
  bool can_change = line->kind == LineEntry || line->kind == LineWearer;
  return can_change && view->log.takes_changes ? SelectChanges : SelectDoesNothing;
}

LogSelect log_view_select(const LogView *view) {
  if (view->edit == EditWearer && !view->wearer.has_lifter) {
    return SelectDoesNothing;
  }
  if (prv_has_under_way(view) || view->edit != EditNothing) {
    return SelectAnswers;
  }
  LogStop stop = log_view_stop(view);
  switch (stop.kind) {
    case StopLine:
      return prv_select_of_line(view, &view->log.lines[stop.index]);
    case StopEnd:
      return SelectDoesNothing;
    case StopChoice:
      return prv_select_of_choice(view->log.choices[stop.index].kind);
  }
  return SelectDoesNothing;
}

static LogAct prv_choose(const HeldWorkouts *held, const LogChoice *choice, LogView *view) {
  switch (choice->kind) {
    case ChoiceStart:
      if (held->session->lifter_count == 1) {
        return (LogAct){ .kind = ActStartWorkouts, .wearer = 0 };
      }
      prv_go_to_end(held, AskedToStart, view);
      break;
    case ChoiceWearer:
      return (LogAct){ .kind = ActStartWorkouts, .wearer = choice->lifter };
    case ChoiceExercise:
      return (LogAct){ .kind = ActChooseExercise, .exercise = choice->exercise };
    case ChoiceSet:
      return (LogAct){ .kind = ActStartSet, .lifter = choice->lifter };
    case ChoiceWarmUp:
      return (LogAct){ .kind = ActStartWarmUp, .lifter = choice->lifter };
    case ChoiceFinishEarly:
      prv_go_to_end(held, AskedToFinish, view);
      break;
    case ChoiceFinish:
      return (LogAct){ .kind = ActFinishWorkouts };
    case ChoiceNewPlan:
      prv_go_to_end(held, AskedToTakeNewPlan, view);
      break;
    case ChoiceKeepLifting:
      if (view->asked == AskedToTakeNewPlan) {
        return (LogAct){ .kind = ActRefuseWaitingSession };
      }
      prv_close_question(held, view);
      break;
    case ChoiceCancelWorkout:
      prv_go_to_end(held, AskedToCancel, view);
      break;
    case ChoiceCancelForGood:
      return (LogAct){ .kind = ActCancelWorkouts };
    case ChoiceTakeNewPlan:
      return (LogAct){ .kind = ActTakeWaitingSession };
    case ChoiceDiscard:
      prv_go_to_end(held, AskedToDiscard, view);
      break;
    case ChoiceKeepWorkouts:
      prv_go_to_end(held, AskedNothing, view);
      break;
    case ChoiceDiscardForGood:
      return (LogAct){ .kind = ActDiscardFinishedWorkouts };
  }
  return prv_no_act();
}

static void prv_edit(const HeldWorkouts *held, const LogLine *line, LogView *view) {
  if (line->kind == LineWearer) {
    view->edit = EditWearer;
    view->wearer = held->wearer_offered;
    if (view->wearer.has_lifter) {
      prv_ignore_select(view);
    }
  } else if (line->entry.kind == EntrySitOut) {
    view->edit = EditSitOut;
    prv_ignore_select(view);
  } else if (line->entry.kind == EntryWarmUp) {
    view->edit = EditWarmUp;
    prv_ignore_select(view);
  } else {
    view->edit = EditReps;
    prv_answer_reps(view, line->entry.reps);
  }
}

static LogAct prv_press_select(const HeldWorkouts *held, LogView *view) {
  LogStop stop = log_view_stop(view);
  if (log_view_select(view) == SelectDoesNothing) {
    return prv_no_act();
  }
  if (stop.kind == StopChoice) {
    // A copy: the choices change under a question asked.
    LogChoice choice = view->log.choices[stop.index];
    return prv_choose(held, &choice, view);
  }
  if (view->log.lines[stop.index].kind == LineCancelWorkout) {
    prv_go_to_end(held, AskedToCancel, view);
    view->is_asked_from_top = true;
    return prv_no_act();
  }
  prv_edit(held, &view->log.lines[stop.index], view);
  return prv_no_act();
}

// The act that gives the answer so far.
static LogAct prv_answer(const HeldWorkouts *held, const LogView *view) {
  if (view->log.end == EndHasWarmUpUnderWay) {
    return (LogAct){ .kind = ActEnterWarmUp };
  }
  if (view->log.end == EndHasSetUnderWay) {
    StartedSet started_set;
    workouts_started_set(held->session, held->workouts, &started_set);
    return view->answers_other_than_reps
      ? (LogAct){ .kind = ActSitOut, .lifter = started_set.turn.lifter }
      : (LogAct){ .kind = ActEnterSet, .reps = view->reps };
  }
  const Entry *entry = &view->log.lines[log_view_stop(view).index].entry;
  switch (view->edit) {
    case EditNothing:
      break;
    case EditReps:
      return view->answers_other_than_reps
        ? (LogAct){ .kind = ActTakeBackEntry, .entry = *entry }
        : (LogAct){ .kind = ActChangeReps, .entry = *entry, .reps = view->reps };
    case EditSitOut:
    case EditWarmUp:
      return (LogAct){ .kind = ActTakeBackEntry, .entry = *entry };
    case EditWearer:
      return view->wearer.has_lifter
        ? (LogAct){ .kind = ActChangeWearer, .wearer = view->wearer.lifter }
        : prv_no_act();
  }
  return prv_no_act();
}

// The answer goes below 0, to something other than reps. A Select close behind
// was meant for the reps before it: for one fewer, say, when Down was held a
// little too long.
static void prv_answer_other_than_reps(LogView *view) {
  if (!view->answers_other_than_reps) {
    view->reps = 0;
    view->answers_other_than_reps = true;
    prv_ignore_select(view);
  }
}

static void prv_change_reps(LogView *view, bool is_up) {
  if (is_up && view->answers_other_than_reps) {
    prv_answer_reps(view, 0);
    view->ignores_select = false;
  } else if (is_up && view->reps < SESSION_MAX_REPS) {
    view->reps++;
  } else if (!is_up && view->reps == 0) {
    prv_answer_other_than_reps(view);
  } else if (!is_up) {
    view->reps--;
  }
}

// A held Down or Up in an answer of reps that started at starting_reps.
static void prv_jump_reps(LogView *view, uint8_t starting_reps, bool is_up) {
  if (!is_up) {
    prv_answer_other_than_reps(view);
  } else if (view->answers_other_than_reps) {
    prv_answer_reps(view, starting_reps);
    view->ignores_select = false;
  } else {
    prv_change_reps(view, is_up);
  }
}

// From nobody, Down chooses the first lifter, whose name is above the second's.
static void prv_change_wearer(LogView *view, bool is_up) {
  const WearerAnswer before = view->wearer;
  if (!before.has_lifter && is_up) {
    return;
  }
  view->wearer = (WearerAnswer){
    .has_lifter = true,
    .lifter = before.has_lifter && !is_up ? 1 : 0,
  };
  if (!before.has_lifter || view->wearer.lifter != before.lifter) {
    view->ignores_select = false;
  }
}

static void prv_change_answer(const HeldWorkouts *held, bool is_up, bool is_held, LogView *view) {
  if (!log_view_changes_answer(view)) {
    return;
  }
  if (view->edit == EditWearer) {
    prv_change_wearer(view, is_up);
  } else if (is_held) {
    prv_jump_reps(view, prv_starting_reps(held, view), is_up);
  } else {
    prv_change_reps(view, is_up);
  }
}

static LogAct prv_press_while_answering(const HeldWorkouts *held, LogPress press, LogView *view) {
  switch (press) {
    case PressSelect:
      return prv_answer(held, view);
    case PressUp:
    case HoldUp:
      prv_change_answer(held, true, press == HoldUp, view);
      break;
    case PressDown:
    case HoldDown:
      prv_change_answer(held, false, press == HoldDown, view);
      break;
    case PressBack:
      if (prv_has_under_way(view)) {
        return (LogAct){ .kind = ActCancelSetStart };
      }
      view->edit = EditNothing;
      view->ignores_select = false;
      break;
  }
  return prv_no_act();
}

static void prv_move(LogView *view, bool is_up) {
  if (is_up && view->cursor > 0) {
    prv_move_to(view, (uint16_t)(view->cursor - 1));
  } else if (!is_up && view->cursor + 1 < workout_log_stop_count(&view->log)) {
    prv_move_to(view, (uint16_t)(view->cursor + 1));
  }
}

// Back to the heading before, or to the top of the log when there is none.
static void prv_move_to_heading_before(LogView *view) {
  LogStop stop = log_view_stop(view);
  uint16_t line = stop.kind == StopLine ? stop.index : view->log.line_count;
  uint16_t heading;
  if (line > 0 && workout_log_heading_over(&view->log, (uint16_t)(line - 1), &heading)) {
    prv_move_to(view, workout_log_stop_of_line(&view->log, heading));
  } else {
    // Short of the line above the plan: the plan is where the log is read from.
    uint16_t plan = view->log.plan_line;
    prv_move_to(view, view->cursor < plan ? view->cursor : plan);
  }
}

static LogAct prv_press_back(const HeldWorkouts *held, LogView *view) {
  uint16_t end = workout_log_first_stop_of_end(&view->log);
  if (view->cursor < end) {
    prv_move_to(view, end);
  } else if (view->asked == AskedToTakeNewPlan) {
    return (LogAct){ .kind = ActRefuseWaitingSession };
  } else if (view->asked != AskedNothing) {
    prv_close_question(held, view);
  } else if (view->cursor > end) {
    prv_move_to(view, end);
  } else {
    return (LogAct){ .kind = ActLeaveApp };
  }
  return prv_no_act();
}

LogAct log_view_press(const HeldWorkouts *held, LogPress press, LogView *view) {
  view->starts_ignoring_select = false;
  if (press == PressSelect && view->ignores_select) {
    prv_ignore_select(view);
    return prv_no_act();
  }
  if (prv_has_under_way(view) || view->edit != EditNothing) {
    return prv_press_while_answering(held, press, view);
  }
  bool is_in_lines = view->cursor < workout_log_first_stop_of_end(&view->log);
  switch (press) {
    case PressSelect:
      return prv_press_select(held, view);
    case PressUp:
    case PressDown:
      prv_move(view, press == PressUp);
      break;
    case HoldUp:
      prv_move_to_heading_before(view);
      break;
    case HoldDown:
      if (is_in_lines) {
        prv_move_to(view, workout_log_first_stop_of_end(&view->log));
      } else {
        prv_move(view, false);
      }
      break;
    case PressBack:
      return prv_press_back(held, view);
  }
  return prv_no_act();
}
