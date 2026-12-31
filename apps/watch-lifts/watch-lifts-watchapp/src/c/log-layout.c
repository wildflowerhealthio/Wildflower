#include "log-layout.h"

static int16_t prv_line_height(const Session *session, const LogView *view, uint16_t index) {
  LogStop stop = log_view_stop(view);
  bool has_cursor = stop.kind == StopLine && stop.index == index;
  bool is_changed = has_cursor && view->edit != EditNothing;
  const LogLine *line = &view->log.lines[index];
  if (line->kind == LinePlan && (has_cursor || workout_log_has_open_plan(&view->log))) {
    return (int16_t)(LOG_LINE_HEIGHT + session->exercise_count * LOG_PLAN_EXERCISE_HEIGHT);
  }
  if (has_cursor && line->kind == LineEntry && line->entry.kind == EntrySet) {
    return is_changed ? LOG_CHANGED_SET_LINE_HEIGHT : LOG_SET_LINE_HEIGHT;
  }
  if (has_cursor && line->kind == LineEntry && line->entry.kind == EntryWarmUp) {
    return is_changed ? LOG_CHANGED_SET_LINE_HEIGHT : LOG_WARM_UP_LINE_HEIGHT;
  }
  if (!is_changed) {
    return LOG_LINE_HEIGHT;
  }
  return line->kind == LineWearer ? LOG_CHANGED_WEARER_HEIGHT : LOG_CHANGED_SIT_OUT_HEIGHT;
}

static int16_t prv_end_height(const Session *session, const LogView *view) {
  switch (view->log.end) {
    case EndWaitsForPlan:
      return LOG_WAITING_HEIGHT;
    case EndShowsPlan:
      return 0;
    case EndOffersSet:
      return view->log.asks_who_goes_first ? LOG_TITLE_HEIGHT : 0;
    case EndAsksWearer:
    case EndAsksExercise:
    case EndIsAllDone:
    case EndAsksToFinish:
    case EndAsksToTakeNewPlan:
    case EndAsksToDiscard:
    case EndAsksToCancel:
      return LOG_TITLE_HEIGHT;
    case EndHasSetUnderWay:
    case EndHasWarmUpUnderWay:
      return LOG_SET_UNDER_WAY_HEIGHT + LOG_ROW_HEIGHT;
    case EndIsSending:
      return (int16_t)(session->lifter_count * LOG_FINISHED_LIFTER_HEIGHT +
                       LOG_SENDING_WORDS_HEIGHT);
    case EndIsOnPhone:
      return (int16_t)(session->lifter_count * LOG_FINISHED_LIFTER_HEIGHT +
                       LOG_ON_PHONE_WORDS_HEIGHT);
  }
  return 0;
}

static int16_t prv_choice_height(const LogView *view, uint16_t index) {
  LogStop stop = log_view_stop(view);
  bool has_cursor = stop.kind == StopChoice && stop.index == index;
  switch (view->log.choices[index].kind) {
    case ChoiceSet:
      return has_cursor ? LOG_SET_CARD_HEIGHT : LOG_ROW_HEIGHT;
    case ChoiceWarmUp:
      return has_cursor ? LOG_WARM_UP_CARD_HEIGHT : LOG_ROW_HEIGHT;
    case ChoiceExercise:
      return view->log.end == EndAsksExercise ? LOG_EXERCISE_HEIGHT : LOG_ROW_HEIGHT;
    default:
      return view->log.end == EndOffersSet || view->log.end == EndShowsPlan ? LOG_ROW_HEIGHT
                                                                            : LOG_CHOICE_HEIGHT;
  }
}

uint16_t log_layout_item_of_end(const WorkoutLog *log) {
  return log->line_count;
}

static uint16_t prv_item_of_cursor(const LogView *view) {
  LogStop stop = log_view_stop(view);
  switch (stop.kind) {
    case StopLine:
      return stop.index;
    case StopEnd:
      break;
    case StopChoice:
      return (uint16_t)(log_layout_item_of_end(&view->log) + 1 + stop.index);
  }
  return log_layout_item_of_end(&view->log);
}

// How far down item's top is, from the top of the first.
static int prv_top_of(const LogLayout *layout, uint16_t item) {
  int top = 0;
  for (uint16_t above = 0; above < item; above++) {
    top += layout->heights[above];
  }
  return top;
}

// The choices but ChoiceNewPlan, which is the last where it is one.
static uint8_t prv_choices_asked_for(const WorkoutLog *log) {
  bool has_new_plan =
    log->choice_count > 0 && log->choices[log->choice_count - 1].kind == ChoiceNewPlan;
  return (uint8_t)(log->choice_count - (has_new_plan ? 1 : 0));
}

// How many of the last lines stay on the screen over the end of the log.
static uint8_t prv_lines_over_end(const WorkoutLog *log) {
  bool has_a_long_list = log->end != EndOffersSet && prv_choices_asked_for(log) > 2;
  return has_a_long_list ? 1 : 2;
}

// The offset with the plan's plan_exercise the first of its exercises on the
// screen; at the first, with the plan's own line over it, and the lines above
// the plan's, at plan_line, over that.
static int prv_offset_in_plan(uint8_t plan_line, uint8_t plan_exercise) {
  return plan_exercise == 0
    ? LOG_VIEW_TOP
    : LOG_VIEW_TOP - (plan_line + 1) * LOG_LINE_HEIGHT - plan_exercise * LOG_PLAN_EXERCISE_HEIGHT;
}

static int prv_offset(const LogView *view, const LogLayout *layout, uint16_t item) {
  const WorkoutLog *log = &view->log;
  LogStop stop = log_view_stop(view);
  bool is_in_plan = stop.kind == StopLine && log->lines[stop.index].kind == LinePlan;
  bool is_in_open_plan = stop.kind == StopEnd && workout_log_has_open_plan(log);
  if (is_in_plan || is_in_open_plan) {
    return prv_offset_in_plan(log->plan_line, stop.plan_exercise);
  }
  int top = prv_top_of(layout, item);
  int offset = LOG_VIEW_TOP;
  if (stop.kind == StopLine) {
    offset += 2 * LOG_LINE_HEIGHT - top;
  } else if (!workout_log_has_open_plan(log)) {
    offset +=
      prv_lines_over_end(log) * LOG_LINE_HEIGHT - prv_top_of(layout, log_layout_item_of_end(log));
  }
  if (offset > LOG_VIEW_TOP) {
    offset = LOG_VIEW_TOP;
  }
  // The end of the next choice, or the start of it, is seen under this one.
  bool has_choice_after = stop.kind == StopChoice && stop.index + 1 < prv_choices_asked_for(log);
  int bottom = top + layout->heights[item] + (has_choice_after ? LOG_ROW_HEIGHT : 0);
  int past_the_screen = bottom + offset - LOG_SCREEN_HEIGHT;
  return past_the_screen > 0 ? offset - past_the_screen : offset;
}

void log_layout_make(const Session *session, const LogView *view, LogLayout *layout) {
  const WorkoutLog *log = &view->log;
  layout->item_count = 0;
  for (uint16_t line = 0; line < log->line_count; line++) {
    layout->heights[layout->item_count++] = prv_line_height(session, view, line);
  }
  layout->heights[layout->item_count++] = prv_end_height(session, view);
  for (uint16_t choice = 0; choice < log->choice_count; choice++) {
    layout->heights[layout->item_count++] = prv_choice_height(view, choice);
  }
  uint16_t item = prv_item_of_cursor(view);
  int offset = prv_offset(view, layout, item);
  layout->offset = (int16_t)offset;
  layout->highlight_top = (int16_t)(prv_top_of(layout, item) + offset);
  layout->highlight_height = layout->heights[item];
}

int16_t log_layout_select_middle(const LogView *view, const LogLayout *layout) {
  bool has_set_under_way =
    view->log.end == EndHasSetUnderWay || view->log.end == EndHasWarmUpUnderWay;
  int16_t height = has_set_under_way ? LOG_SET_UNDER_WAY_HEIGHT : layout->highlight_height;
  return (int16_t)(layout->highlight_top + height / 2);
}

bool log_layout_pinned_exercise(const LogView *view, const LogLayout *layout, uint8_t *exercise) {
  const WorkoutLog *log = &view->log;
  LogStop stop = log_view_stop(view);
  bool is_at_exercise =
    log->end == EndOffersSet || log->end == EndHasSetUnderWay || log->end == EndHasWarmUpUnderWay;
  uint16_t line;
  if (stop.kind == StopLine) {
    line = stop.index;
  } else if (is_at_exercise) {
    line = (uint16_t)(log->line_count - 1);
  } else {
    return false;
  }
  uint16_t heading;
  if (
    !workout_log_heading_over(log, line, &heading) ||
    layout->offset + prv_top_of(layout, heading) >= LOG_TOP_LINE_HEIGHT
  ) {
    return false;
  }
  *exercise = log->lines[heading].exercise;
  return true;
}

void log_layout_below(const LogLayout *to, LogLayout *from) {
  *from = *to;
  from->offset += LOG_RISE_FROM;
  from->highlight_top += LOG_RISE_FROM;
}

// The way is counted in 1024ths.
#define WHOLE_WAY 1024

static int16_t prv_between(int from, int to, int way) {
  return (int16_t)(from + (to - from) * way / WHOLE_WAY);
}

static int prv_sign(int number) {
  return (number > 0) - (number < 0);
}

void log_layout_on_the_way(
  const LogLayout *from,
  const LogLayout *to,
  uint32_t elapsed_ms,
  LogLayout *shown
) {
  int time = elapsed_ms >= LOG_MOVE_MS ? WHOLE_WAY : (int)(elapsed_ms * WHOLE_WAY / LOG_MOVE_MS);
  int half = WHOLE_WAY / 2;
  // Slowing down to its place in the first half, then back from past it.
  int left = time < half ? WHOLE_WAY - 2 * time : 0;
  int way = WHOLE_WAY - left * left / WHOLE_WAY;
  int past =
    time < half ? LOG_MOVE_PAST_BY * way / WHOLE_WAY : LOG_MOVE_PAST_BY * (WHOLE_WAY - time) / half;
  shown->item_count = to->item_count;
  for (uint16_t item = 0; item < to->item_count; item++) {
    shown->heights[item] = prv_between(from->heights[item], to->heights[item], way);
  }
  int slides = prv_sign(to->offset - from->offset);
  int highlight_slides = slides != 0 ? slides : prv_sign(to->highlight_top - from->highlight_top);
  shown->offset = (int16_t)(prv_between(from->offset, to->offset, way) + past * slides);
  shown->highlight_top =
    (int16_t)(prv_between(from->highlight_top, to->highlight_top, way) + past * highlight_slides);
  shown->highlight_height = prv_between(from->highlight_height, to->highlight_height, way);
}
