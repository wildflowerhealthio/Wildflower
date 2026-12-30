#include <pebble.h>

#include "log-choice.h"
#include "plan.h"
#include "set-load.h"
#include "text-line.h"
#include "../rest.h"
#include "../session-text.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../workouts-text.h"

// Where the capitals of each line start, from the top of the choice.
#define ROW_CAP_TOP 8
#define NAME_CAP_TOP 8
#define EXERCISE_LOADS_CAP_TOP 30
#define REST_CAP_TOP 9
#define REST_WORD_CAP_TOP 12
#define LOAD_CAP_TOP 37
#define BAR_LOADING_CAP_TOP 74
#define LARGE_CAP_HEIGHT 14

#define GAP_BETWEEN 6

static void prv_draw_name(GContext *ctx, GRect line, const char *name) {
  const SetText names[] = {
    { name, FONT_KEY_GOTHIC_24_BOLD },
    { name, FONT_KEY_GOTHIC_18_BOLD },
  };
  text_line_draw_first_fitting(
    ctx,
    names,
    ARRAY_LENGTH(names),
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}

// The lifter's name, and at the right of it their rest in large digits. Where
// the name needs the room, the rest is as small as in a row.
static void prv_draw_name_and_rest(
  GContext *ctx,
  GRect area,
  const char *name,
  const Rest *rest,
  uint32_t now
) {
  char rest_text[WORKOUTS_TEXT_REST_SIZE];
  const char *word = workouts_text_rest_word(rest, now);
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, rest_seconds_rested(rest, now));
  workouts_text_format_rest_in_short(rest_text, rest, now);
  GRect name_line = text_line_in(area, NAME_CAP_TOP);
  int digits_width = text_line_width(duration, FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM) + GAP_BETWEEN;
  int rest_width = digits_width + text_line_width(word, FONT_KEY_GOTHIC_18) + GAP_BETWEEN;
  if (text_line_width(name, FONT_KEY_GOTHIC_18_BOLD) + rest_width > name_line.size.w) {
    const SetPair pairs[] = {
      { { name, FONT_KEY_GOTHIC_24_BOLD }, { rest_text, FONT_KEY_GOTHIC_18_BOLD } },
      { { name, FONT_KEY_GOTHIC_18_BOLD }, { rest_text, FONT_KEY_GOTHIC_18_BOLD } },
      { { name, FONT_KEY_GOTHIC_18_BOLD }, { duration, FONT_KEY_GOTHIC_18_BOLD } },
    };
    text_line_draw_first_fitting_pair(
      ctx,
      pairs,
      ARRAY_LENGTH(pairs),
      name_line,
      GColorBlack,
      GColorBlack
    );
    return;
  }
  text_line_draw(
    ctx,
    duration,
    FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM,
    text_line_in(area, REST_CAP_TOP),
    GTextAlignmentRight,
    GColorBlack
  );
  GRect word_line = text_line_in(area, REST_WORD_CAP_TOP);
  word_line.size.w -= digits_width;
  text_line_draw(ctx, word, FONT_KEY_GOTHIC_18, word_line, GTextAlignmentRight, GColorBlack);
  name_line.size.w -= rest_width;
  prv_draw_name(ctx, name_line, name);
}

static void prv_draw_set_card(GContext *ctx, GRect area, const Turn *turn, uint32_t now) {
  const PlannedExercise *planned = &s_session.exercises[turn->exercise].planned[turn->lifter];
  const char *name = s_session.lifter_names[turn->lifter];
  Rest rest;
  if (rest_of_lifter(&s_session, &s_workouts, turn->lifter, &rest)) {
    prv_draw_name_and_rest(ctx, area, name, &rest, now);
  } else {
    prv_draw_name(ctx, text_line_in(area, NAME_CAP_TOP), name);
  }
  // The digits may come up to the side bar.
  GRect load_line = text_line_in(area, LOAD_CAP_TOP);
  load_line.size.w += SIDE_MARGIN;
  set_load_draw_large(ctx, load_line, &s_session, planned);
  char set_of_sets[WORKOUTS_TEXT_SET_OF_SETS_SIZE];
  workouts_text_format_set_of_sets(set_of_sets, turn->set, planned->sets);
  GRect bar_loading_line = text_line_in(area, BAR_LOADING_CAP_TOP);
  text_line_draw(
    ctx,
    set_of_sets,
    FONT_KEY_GOTHIC_18,
    bar_loading_line,
    GTextAlignmentRight,
    GColorBlack
  );
  bar_loading_line.size.w -= text_line_width(set_of_sets, FONT_KEY_GOTHIC_18) + GAP_BETWEEN;
  set_load_draw_bar_loading(ctx, bar_loading_line, &s_session, planned->load);
}

// SKETCH (#1936). A lifter's warm-up as the card a set has: who, their rest
// where one runs, and "Warm up" where a set has its load and reps.
static void prv_draw_warm_up(GContext *ctx, GRect area, uint8_t lifter, uint32_t now) {
  const char *name = s_session.lifter_names[lifter];
  bool has_room_for_card = area.size.h >= (LOG_ROW_HEIGHT + LOG_WARM_UP_CARD_HEIGHT) / 2;
  if (!has_room_for_card) {
    const SetPair pair = {
      { name, FONT_KEY_GOTHIC_18_BOLD },
      { "warm up", FONT_KEY_GOTHIC_18 },
    };
    text_line_draw_first_fitting_pair(
      ctx,
      &pair,
      1,
      text_line_in(area, ROW_CAP_TOP),
      GColorBlack,
      GColorBlack
    );
    return;
  }
  Rest rest;
  if (rest_of_lifter(&s_session, &s_workouts, lifter, &rest)) {
    prv_draw_name_and_rest(ctx, area, name, &rest, now);
  } else {
    prv_draw_name(ctx, text_line_in(area, NAME_CAP_TOP), name);
  }
  text_line_draw(
    ctx,
    "Warm up",
    FONT_KEY_BITHAM_30_BLACK,
    text_line_in(area, LOAD_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
}

// A lifter's set on one line: their rest, or before their first set what they
// lift.
static void prv_draw_set_row(GContext *ctx, GRect area, const Turn *turn, uint32_t now) {
  const char *name = s_session.lifter_names[turn->lifter];
  GRect line = text_line_in(area, ROW_CAP_TOP);
  Rest rest;
  // SKETCH (#1936). Under the lifter's warm-up, which has their rest, the row
  // says what the set is.
  if (
    !workouts_can_warm_up(&s_session, &s_workouts, turn->lifter) &&
    rest_of_lifter(&s_session, &s_workouts, turn->lifter, &rest)
  ) {
    char rest_text[WORKOUTS_TEXT_REST_SIZE];
    workouts_text_format_rest(rest_text, &rest, now);
    const SetPair pair = {
      { name, FONT_KEY_GOTHIC_18_BOLD },
      { rest_text, FONT_KEY_GOTHIC_18_BOLD },
    };
    text_line_draw_first_fitting_pair(ctx, &pair, 1, line, GColorBlack, GColorBlack);
    return;
  }
  const PlannedExercise *planned = &s_session.exercises[turn->exercise].planned[turn->lifter];
  char load_and_reps[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  workouts_text_format_load_and_reps(load_and_reps, &s_session, planned->load, planned->reps);
  char load[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(load, planned->load);
  char without_unit[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  snprintf(without_unit, sizeof(without_unit), "%s x %u", load, planned->reps % 100u);
  const SetPair pairs[] = {
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { load_and_reps, FONT_KEY_GOTHIC_18 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { without_unit, FONT_KEY_GOTHIC_18 } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    line,
    GColorBlack,
    GColorBlack
  );
}

static void prv_draw_set(GContext *ctx, GRect area, uint8_t lifter, uint32_t now) {
  Turn turn;
  if (!workouts_turn_of_lifter(&s_session, &s_workouts, lifter, &turn)) {
    return;
  }
  bool has_room_for_card = area.size.h >= (LOG_ROW_HEIGHT + LOG_SET_CARD_HEIGHT) / 2;
  if (has_room_for_card) {
    prv_draw_set_card(ctx, area, &turn, now);
  } else {
    prv_draw_set_row(ctx, area, &turn, now);
  }
}

// An exercise at its full size, with what each lifter loads there.
static void prv_draw_exercise(GContext *ctx, GRect area, uint8_t exercise) {
  prv_draw_name(ctx, text_line_in(area, NAME_CAP_TOP), s_session.exercises[exercise].name);
  plan_draw_loads(ctx, text_line_in(area, EXERCISE_LOADS_CAP_TOP), exercise);
}

// An exercise on one line, under the sets of the one under way.
static void prv_draw_switch_to(GContext *ctx, GRect area, uint8_t exercise, bool has_cursor) {
  const char *name = s_session.exercises[exercise].name;
  const SetPair pairs[] = {
    { { "switch to", FONT_KEY_GOTHIC_18 }, { name, FONT_KEY_GOTHIC_18_BOLD } },
    { { "to", FONT_KEY_GOTHIC_18 }, { name, FONT_KEY_GOTHIC_18_BOLD } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    text_line_in(area, ROW_CAP_TOP),
    has_cursor ? GColorBlack : QUIET_TEXT_COLOR,
    GColorBlack
  );
}

static const char *prv_words(const LogChoice *choice) {
  switch (choice->kind) {
    case ChoiceStart:
      return "Start";
    case ChoiceWearer:
      return s_session.lifter_names[choice->lifter];
    case ChoiceFinishEarly:
      return "Finish early";
    case ChoiceFinish:
      return "Finish";
    case ChoiceNewPlan:
      return "New plan arrived";
    case ChoiceKeepLifting:
      return "Keep lifting";
    case ChoiceTakeNewPlan:
      return "Take the new plan";
    case ChoiceDiscard:
      return "Discard them";
    case ChoiceKeepWorkouts:
      return "Keep them";
    case ChoiceDiscardForGood:
      return "Discard";
    case ChoiceExercise:
    case ChoiceSet:
    case ChoiceWarmUp:
      break;
  }
  return "";
}

static void prv_draw_words(GContext *ctx, GRect area, const LogChoice *choice, bool is_row) {
  text_line_draw(
    ctx,
    prv_words(choice),
    is_row ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_24_BOLD,
    text_line_in(area, is_row ? ROW_CAP_TOP : (area.size.h - LARGE_CAP_HEIGHT) / 2 + 1),
    GTextAlignmentLeft,
    choice->kind == ChoiceNewPlan ? NEW_PLAN_COLOR : GColorBlack
  );
}

void log_choice_draw(GContext *ctx, const LogView *view, uint16_t index, GRect area, uint32_t now) {
  const LogChoice *choice = &view->log.choices[index];
  LogStop stop = log_view_stop(view);
  bool has_cursor = stop.kind == StopChoice && stop.index == index;
  bool is_beside_sets = view->log.end == EndOffersSet;
  if (choice->kind == ChoiceWarmUp) {
    prv_draw_warm_up(ctx, area, choice->lifter, now);
  } else if (choice->kind == ChoiceSet) {
    prv_draw_set(ctx, area, choice->lifter, now);
  } else if (choice->kind != ChoiceExercise) {
    prv_draw_words(ctx, area, choice, is_beside_sets);
  } else if (is_beside_sets) {
    prv_draw_switch_to(ctx, area, choice->exercise, has_cursor);
  } else {
    prv_draw_exercise(ctx, area, choice->exercise);
  }
}
