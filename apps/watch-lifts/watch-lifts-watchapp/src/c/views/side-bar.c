#include <pebble.h>

#include "side-bar.h"
#include "../ui-constants.h"

#define ICON_STROKE_WIDTH 3
// How far the arrow heads are from the top and the bottom.
#define ARROW_FROM_EDGE 14

static void prv_draw_play(GContext *ctx, GPoint middle) {
  for (int column = 0; column < 9; column++) {
    graphics_fill_rect(
      ctx,
      GRect(middle.x - 5 + column, middle.y - 8 + column, 1, 17 - 2 * column),
      0,
      GCornerNone
    );
  }
}

static void prv_draw_dots(GContext *ctx, GPoint middle) {
  for (int dot = -1; dot <= 1; dot++) {
    graphics_fill_circle(ctx, GPoint(middle.x + dot * 7, middle.y), 2);
  }
}

static void prv_draw_tick(GContext *ctx, GPoint middle) {
  GPoint corner = GPoint(middle.x - 2, middle.y + 5);
  graphics_draw_line(ctx, GPoint(middle.x - 6, middle.y), corner);
  graphics_draw_line(ctx, corner, GPoint(middle.x + 6, middle.y - 5));
}

// An arrow head whose tip is direction, -1 up or 1 down, from its middle.
static void prv_draw_arrow(GContext *ctx, GPoint middle, int direction) {
  GPoint tip = GPoint(middle.x, middle.y + direction * 3);
  int base = middle.y - direction * 3;
  graphics_draw_line(ctx, GPoint(middle.x - 6, base), tip);
  graphics_draw_line(ctx, tip, GPoint(middle.x + 6, base));
}

static void prv_draw_select_icon(GContext *ctx, GPoint middle, LogSelect select) {
  switch (select) {
    case SelectDoesNothing:
      break;
    case SelectStarts:
      prv_draw_play(ctx, middle);
      break;
    case SelectAnswers:
      prv_draw_tick(ctx, middle);
      break;
    case SelectChanges:
      prv_draw_dots(ctx, middle);
      break;
  }
}

static GColor prv_color(const LogView *view, bool is_in_lines) {
  if (is_in_lines) {
    return CHANGED_COLOR;
  }
  bool waits_for_phone = view->log.end == EndWaitsForPlan || view->log.end == EndIsSending ||
    view->log.end == EndIsOnPhone;
  bool is_at_choice = log_view_stop(view).kind == StopChoice;
  return waits_for_phone && !is_at_choice ? GColorLightGray : UNDER_WAY_COLOR;
}

void side_bar_draw(GContext *ctx, const LogView *view, const LogLayout *layout, GRect bar) {
  bool is_in_lines = log_view_stop(view).kind == StopLine;
  graphics_context_set_fill_color(ctx, prv_color(view, is_in_lines));
  graphics_fill_rect(ctx, bar, 0, GCornerNone);
  GColor icon_color = is_in_lines ? GColorBlack : GColorWhite;
  graphics_context_set_fill_color(ctx, icon_color);
  graphics_context_set_stroke_color(ctx, icon_color);
  graphics_context_set_stroke_width(ctx, ICON_STROKE_WIDTH);
  int center = bar.origin.x + bar.size.w / 2;
  prv_draw_select_icon(
    ctx,
    GPoint(center, log_layout_select_middle(view, layout)),
    log_view_select(view)
  );
  bool changes_answer = log_view_changes_answer(view);
  // Up and Down do nothing while a warm-up is under way.
  bool moves = view->log.end != EndHasWarmUpUnderWay;
  if (changes_answer || (moves && view->cursor > 0)) {
    prv_draw_arrow(ctx, GPoint(center, bar.origin.y + ARROW_FROM_EDGE), -1);
  }
  if (changes_answer || (moves && view->cursor + 1 < workout_log_stop_count(&view->log))) {
    prv_draw_arrow(ctx, GPoint(center, bar.origin.y + bar.size.h - ARROW_FROM_EDGE), 1);
  }
}
