#include <pebble.h>

#include "side-bar.h"
#include "timeline-layout.h"
#include "../state.h"

#define NOTCH_MIDDLE (TIMELINE_CARD_TOP + 15)
#define NOTCH_HALF_HEIGHT 11
#define ICON_STROKE_WIDTH 4
// How far above and below Select the buttons Up and Down are.
#define UP_AND_DOWN_FROM_SELECT 62

static void prv_draw_notch(GContext *ctx, GRect bar) {
  for (int row = -NOTCH_HALF_HEIGHT; row <= NOTCH_HALF_HEIGHT; row++) {
    int width = NOTCH_WIDTH - abs(row) * NOTCH_WIDTH / NOTCH_HALF_HEIGHT;
    graphics_fill_rect(
      ctx,
      GRect(bar.origin.x - width, NOTCH_MIDDLE + row, width, 1),
      0,
      GCornerNone
    );
  }
}

static void prv_draw_play(GContext *ctx, GPoint middle) {
  for (int row = -9; row <= 9; row++) {
    graphics_fill_rect(
      ctx,
      GRect(middle.x - 5, middle.y + row, 13 - abs(row) * 13 / 9, 1),
      0,
      GCornerNone
    );
  }
}

static void prv_draw_dots(GContext *ctx, GPoint middle) {
  for (int dot = -1; dot <= 1; dot++) {
    graphics_fill_circle(ctx, GPoint(middle.x + dot * 8, middle.y), 2);
  }
}

static void prv_draw_tick(GContext *ctx, GPoint middle) {
  GPoint corner = GPoint(middle.x - 2, middle.y + 6);
  graphics_draw_line(ctx, GPoint(middle.x - 8, middle.y), corner);
  graphics_draw_line(ctx, corner, GPoint(middle.x + 8, middle.y - 7));
}

// An arrow head whose tip is direction, -1 up or 1 down, from its middle.
static void prv_draw_arrow(GContext *ctx, GPoint middle, int direction) {
  GPoint tip = GPoint(middle.x, middle.y + direction * 3);
  int base = middle.y - direction * 4;
  graphics_draw_line(ctx, GPoint(middle.x - 7, base), tip);
  graphics_draw_line(ctx, tip, GPoint(middle.x + 7, base));
}

static void prv_draw_select_icon(GContext *ctx, GPoint middle, TimelineSelect select) {
  switch (select) {
    case SelectDoesNothing:
      break;
    case SelectStartsWorkouts:
    case SelectStartsSet:
    case SelectChoosesExercise:
      prv_draw_play(ctx, middle);
      break;
    case SelectChangesWearer:
    case SelectChangesEntry:
      prv_draw_dots(ctx, middle);
      break;
    case SelectFinishes:
      graphics_fill_rect(ctx, GRect(middle.x - 7, middle.y - 7, 14, 14), 0, GCornerNone);
      break;
  }
}

// Whether Up and Down change the answer to question.
static bool prv_has_several_answers(TimelineQuestion question) {
  return question == QuestionRepsOfStartedSet || question == QuestionRepsOfEnteredSet ||
    question == QuestionWearer;
}

void side_bar_draw(GContext *ctx, const Timeline *timeline, const TimelineView *view, GRect bar) {
  StopPlace place = timeline_stop_place(timeline, view->cursor);
  graphics_context_set_fill_color(ctx, timeline_place_color(place));
  graphics_fill_rect(ctx, bar, 0, GCornerNone);
  GColor icon_color = place == PastStop ? GColorBlack : GColorWhite;
  graphics_context_set_stroke_color(ctx, icon_color);
  graphics_context_set_stroke_width(ctx, ICON_STROKE_WIDTH);
  GPoint middle = grect_center_point(&bar);
  if (view->question == QuestionNone) {
    prv_draw_notch(ctx, bar);
    graphics_context_set_fill_color(ctx, icon_color);
    prv_draw_select_icon(
      ctx,
      middle,
      timeline_view_select(&s_session, &s_workouts, timeline, view)
    );
    return;
  }
  if (timeline_view_has_answer(view)) {
    prv_draw_tick(ctx, middle);
  }
  if (prv_has_several_answers(view->question)) {
    prv_draw_arrow(ctx, GPoint(middle.x, middle.y - UP_AND_DOWN_FROM_SELECT), -1);
    prv_draw_arrow(ctx, GPoint(middle.x, middle.y + UP_AND_DOWN_FROM_SELECT), 1);
  }
}
