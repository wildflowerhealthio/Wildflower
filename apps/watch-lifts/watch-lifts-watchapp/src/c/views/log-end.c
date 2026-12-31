#include <pebble.h>

#include "log-end.h"
#include "text-line.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../workouts-text.h"

#define TITLE_CAP_TOP 6

// Where the capitals of the set under way's lines start, from its top.
#define UNDER_WAY_NAME_CAP_TOP 8
#define UNDER_WAY_REPS_CAP_TOP 37
#define UNDER_WAY_OF_REPS_CAP_TOP 48
#define UNDER_WAY_SIT_OUT_CAP_TOP 41
#define UNDER_WAY_WARM_UP_CAP_TOP 41
#define UNDER_WAY_TIME_CAP_TOP 84
#define GAP_AFTER_REPS 7

// And of the row under it, and of a finished lifter's line.
#define ROW_CAP_TOP 8
#define FINISHED_LIFTER_CAP_TOP 10

// The dots that say the watch is waiting, the size and place of each.
#define DOTS 3
#define DOT_RADIUS 4
#define DOTS_TOP 114
#define DOTS_LEFT 6
#define DOTS_APART 16

static const char *prv_title(const LogView *view) {
  switch (view->log.end) {
    case EndAsksWearer:
      return "Who has the watch on?";
    case EndAsksExercise: {
      uint16_t heading;
      bool has_done_one =
        workout_log_heading_over(&view->log, (uint16_t)(view->log.line_count - 1), &heading);
      return has_done_one ? "Next exercise" : "Start with";
    }
    case EndOffersSet:
      return view->log.asks_who_goes_first ? "Who goes first?" : "";
    case EndIsAllDone:
      return "Every set is done";
    case EndAsksToFinish:
      return "Finish with sets left?";
    case EndAsksToTakeNewPlan:
      return "Drop this workout?";
    case EndAsksToDiscard:
      return "Discard for good?";
    case EndAsksToCancel:
      return "Cancel workout?";
    case EndWaitsForPlan:
    case EndShowsPlan:
    case EndHasSetUnderWay:
    case EndHasWarmUpUnderWay:
    case EndIsSending:
    case EndIsOnPhone:
      break;
  }
  return "";
}

static void prv_draw_title(GContext *ctx, const LogView *view, GRect area) {
  GRect line = text_line_in(area, TITLE_CAP_TOP);
  // It may come up to the side bar.
  line.size.w += SIDE_MARGIN;
  text_line_draw(
    ctx,
    prv_title(view),
    FONT_KEY_GOTHIC_18_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}

// Words of several lines, top down from area's top plus top.
static void prv_draw_words(
  GContext *ctx,
  GRect area,
  int top,
  const char *words,
  const char *font_key,
  GColor color
) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(
    ctx,
    words,
    fonts_get_system_font(font_key),
    GRect(
      area.origin.x + SIDE_MARGIN,
      area.origin.y + top,
      area.size.w - 2 * SIDE_MARGIN,
      area.size.h - top
    ),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_draw_waiting(GContext *ctx, GRect area, uint32_t now) {
  prv_draw_words(ctx, area, 0, "Waiting for today's plan", FONT_KEY_GOTHIC_24_BOLD, GColorBlack);
  prv_draw_words(
    ctx,
    area,
    58,
    "Send it from WatchLifts on the phone.",
    FONT_KEY_GOTHIC_18,
    GColorBlack
  );
  for (uint32_t dot = 0; dot < DOTS; dot++) {
    graphics_context_set_fill_color(ctx, dot == now % DOTS ? UNDER_WAY_COLOR : GColorLightGray);
    graphics_fill_circle(
      ctx,
      GPoint(
        area.origin.x + SIDE_MARGIN + DOTS_LEFT + (int)dot * DOTS_APART,
        area.origin.y + DOTS_TOP
      ),
      DOT_RADIUS
    );
  }
}

static void prv_draw_reps_under_way(GContext *ctx, const LogView *view, GRect area, uint8_t asked) {
  if (view->answers_other_than_reps) {
    text_line_draw(
      ctx,
      "sit out",
      FONT_KEY_BITHAM_30_BLACK,
      text_line_in(area, UNDER_WAY_SIT_OUT_CAP_TOP),
      GTextAlignmentLeft,
      GColorWhite
    );
    return;
  }
  char reps[sizeof("99")];
  snprintf(reps, sizeof(reps), "%u", view->reps % 100u);
  text_line_draw(
    ctx,
    reps,
    FONT_KEY_BITHAM_42_BOLD,
    text_line_in(area, UNDER_WAY_REPS_CAP_TOP),
    GTextAlignmentLeft,
    GColorWhite
  );
  char of_reps[sizeof("of 99 reps")];
  snprintf(of_reps, sizeof(of_reps), "of %u reps", asked % 100u);
  GRect of_reps_line = text_line_in(area, UNDER_WAY_OF_REPS_CAP_TOP);
  int reps_width = text_line_width(reps, FONT_KEY_BITHAM_42_BOLD) + GAP_AFTER_REPS;
  of_reps_line.origin.x += reps_width;
  of_reps_line.size.w -= reps_width;
  text_line_draw(
    ctx,
    of_reps,
    FONT_KEY_GOTHIC_24_BOLD,
    of_reps_line,
    GTextAlignmentLeft,
    GColorWhite
  );
}

// How long what is under way has run, at the bottom of its card.
static void prv_draw_time_under_way(
  GContext *ctx,
  GRect area,
  const StartedSet *started_set,
  uint32_t now
) {
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  uint32_t seconds = now > started_set->started_at ? now - started_set->started_at : 0;
  workouts_text_format_duration(duration, seconds);
  text_line_draw(
    ctx,
    duration,
    FONT_KEY_LECO_32_BOLD_NUMBERS,
    text_line_in(area, UNDER_WAY_TIME_CAP_TOP),
    GTextAlignmentLeft,
    GColorWhite
  );
}

// A warm-up under way, as a set is with nothing to count: the lifter, "Warm
// up" and the time.
static void prv_draw_warm_up_under_way(
  GContext *ctx,
  GRect area,
  const StartedSet *started_set,
  uint32_t now
) {
  graphics_context_set_fill_color(ctx, UNDER_WAY_COLOR);
  graphics_fill_rect(ctx, area, 0, GCornerNone);
  text_line_draw(
    ctx,
    s_session.lifter_names[started_set->turn.lifter],
    FONT_KEY_GOTHIC_24_BOLD,
    text_line_in(area, UNDER_WAY_NAME_CAP_TOP),
    GTextAlignmentLeft,
    GColorWhite
  );
  text_line_draw(
    ctx,
    "Warm up",
    FONT_KEY_BITHAM_30_BLACK,
    text_line_in(area, UNDER_WAY_WARM_UP_CAP_TOP),
    GTextAlignmentLeft,
    GColorWhite
  );
  prv_draw_time_under_way(ctx, area, started_set, now);
}

static void prv_draw_set_under_way(
  GContext *ctx,
  const LogView *view,
  GRect area,
  const StartedSet *started_set,
  uint32_t now
) {
  graphics_context_set_fill_color(ctx, UNDER_WAY_COLOR);
  graphics_fill_rect(ctx, area, 0, GCornerNone);
  const Turn *turn = &started_set->turn;
  const PlannedExercise *planned = &s_session.exercises[turn->exercise].planned[turn->lifter];
  const char *name = s_session.lifter_names[turn->lifter];
  char load[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load, &s_session, planned->load);
  const SetPair pairs[] = {
    { { name, FONT_KEY_GOTHIC_24_BOLD }, { load, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { load, FONT_KEY_GOTHIC_24 } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    text_line_in(area, UNDER_WAY_NAME_CAP_TOP),
    GColorWhite,
    GColorWhite
  );
  prv_draw_reps_under_way(ctx, view, area, planned->reps);
  prv_draw_time_under_way(ctx, area, started_set, now);
}

static void prv_draw_meanwhile(
  GContext *ctx,
  GRect area,
  const StartedSet *started_set,
  uint32_t now
) {
  if (s_session.lifter_count == 1) {
    return;
  }
  uint8_t other_lifter = started_set->turn.lifter == 0 ? 1 : 0;
  char meanwhile[WORKOUTS_TEXT_MEANWHILE_SIZE];
  workouts_text_format_meanwhile(
    meanwhile,
    &s_session,
    &s_workouts,
    &started_set->turn,
    other_lifter,
    now
  );
  if (meanwhile[0] == '\0') {
    return;
  }
  const char *name = s_session.lifter_names[other_lifter];
  const SetPair pair = {
    { name, FONT_KEY_GOTHIC_18_BOLD },
    { meanwhile, FONT_KEY_GOTHIC_18_BOLD },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    &pair,
    1,
    text_line_in(area, ROW_CAP_TOP),
    GColorBlack,
    GColorBlack
  );
}

static void prv_draw_finished_workouts(GContext *ctx, GRect area, const char *words) {
  GRect lifter_area = area;
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    const char *name = s_session.lifter_names[lifter];
    const char *place = workouts_text_finished_workout_place(&s_workouts, lifter);
    const SetPair pairs[] = {
      { { name, FONT_KEY_GOTHIC_24_BOLD }, { place, FONT_KEY_GOTHIC_24 } },
      { { name, FONT_KEY_GOTHIC_18_BOLD }, { place, FONT_KEY_GOTHIC_18 } },
    };
    text_line_draw_first_fitting_pair(
      ctx,
      pairs,
      ARRAY_LENGTH(pairs),
      text_line_in(lifter_area, FINISHED_LIFTER_CAP_TOP),
      GColorBlack,
      s_workouts.received_by_phone[lifter] ? GColorDarkGreen : GColorBlack
    );
    lifter_area.origin.y += LOG_FINISHED_LIFTER_HEIGHT;
  }
  prv_draw_words(
    ctx,
    area,
    s_session.lifter_count * LOG_FINISHED_LIFTER_HEIGHT + 8,
    words,
    FONT_KEY_GOTHIC_18,
    GColorBlack
  );
}

void log_end_draw(GContext *ctx, const LogView *view, GRect area, uint32_t now) {
  switch (view->log.end) {
    case EndWaitsForPlan:
      prv_draw_waiting(ctx, area, now);
      break;
    case EndHasSetUnderWay:
    case EndHasWarmUpUnderWay: {
      StartedSet started_set;
      if (!workouts_started_set(&s_session, &s_workouts, &started_set)) {
        break;
      }
      GRect card = area;
      card.size.h = LOG_SET_UNDER_WAY_HEIGHT;
      if (started_set.is_warm_up) {
        prv_draw_warm_up_under_way(ctx, card, &started_set, now);
      } else {
        prv_draw_set_under_way(ctx, view, card, &started_set, now);
      }
      GRect row = GRect(area.origin.x, area.origin.y + card.size.h, area.size.w, LOG_ROW_HEIGHT);
      prv_draw_meanwhile(ctx, row, &started_set, now);
      break;
    }
    case EndIsSending:
      prv_draw_finished_workouts(ctx, area, "Kept here until the phone has them.");
      break;
    case EndIsOnPhone:
      prv_draw_finished_workouts(
        ctx,
        area,
        "Save them to your records from WatchLifts on the phone."
      );
      break;
    case EndShowsPlan:
    case EndAsksWearer:
    case EndAsksExercise:
    case EndOffersSet:
    case EndIsAllDone:
    case EndAsksToFinish:
    case EndAsksToTakeNewPlan:
    case EndAsksToDiscard:
    case EndAsksToCancel:
      prv_draw_title(ctx, view, area);
      break;
  }
}
