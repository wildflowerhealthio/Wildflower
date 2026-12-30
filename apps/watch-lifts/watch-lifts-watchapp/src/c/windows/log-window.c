#include <pebble.h>

#include "log-window.h"
#include "appear-guard.h"
#include "../finished-workout-sender.h"
#include "../log-layout.h"
#include "../log-view.h"
#include "../rest.h"
#include "../state.h"
#include "../ticks.h"
#include "../ui-constants.h"
#include "../views/log-choice.h"
#include "../views/log-end.h"
#include "../views/log-line.h"
#include "../views/side-bar.h"
#include "../views/top-line.h"
#include "../workouts-text.h"

// Longer than Back is held to leave the app.
#define CONFIRM_CANCEL_MS 3000

// Kept on the heap: the view and the layouts are too large for the stack.
typedef struct {
  Layer *layer;
  // Opened again after every act.
  LogView view;
  // What is drawn, and while move runs, the way it is on.
  LogLayout shown;
  LogLayout from;
  LogLayout to;
  // NULL while nothing moves.
  Animation *move;
  // Running from the cancel of a set's start until it is confirmed, NULL
  // otherwise.
  AppTimer *confirm_cancel_timer;
  // Running for a second after view last said to start ignoring Select.
  AppearGuard select_guard;
} LogWindow;

// The window while it is up, for what changes without a press.
static LogWindow *s_log_window;

static GColor prv_highlight_color(const LogView *view) {
  switch (log_view_stop(view).kind) {
    case StopLine:
      return view->edit == EditNothing ? PAST_COLOR : CHANGED_COLOR;
    case StopEnd:
      break;
    case StopChoice:
      return CHOICE_COLOR;
  }
  return GColorWhite;
}

static void prv_fill(GContext *ctx, GRect rect, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, rect, 0, GCornerNone);
}

// The part of the highlight that is behind area.
static void prv_draw_highlight(GContext *ctx, const LogWindow *log_window, GRect area) {
  const LogLayout *shown = &log_window->shown;
  GRect highlight =
    GRect(area.origin.x, shown->highlight_top, area.size.w, shown->highlight_height);
  grect_clip(&highlight, &area);
  if (highlight.size.h > 0) {
    prv_fill(ctx, highlight, prv_highlight_color(&log_window->view));
  }
}

// The line between two choices, but beside the highlighted one.
static void prv_draw_rule_over_choice(GContext *ctx, const LogView *view, int choice, GRect area) {
  LogStop stop = log_view_stop(view);
  int highlighted = stop.kind == StopChoice ? stop.index : -1;
  bool is_beside_highlight =
    highlighted >= 0 && (choice == highlighted || choice == highlighted + 1);
  // SKETCH (#1936). Nor under the heading, over "Warm up".
  if (!is_beside_highlight && view->log.choices[choice].kind != ChoiceWarmUp) {
    prv_fill(
      ctx,
      GRect(area.origin.x + SIDE_MARGIN, area.origin.y, area.size.w - 2 * SIDE_MARGIN, 1),
      GColorLightGray
    );
  }
}

static void prv_draw_item(
  GContext *ctx,
  const LogView *view,
  uint16_t item,
  GRect area,
  uint32_t now
) {
  uint16_t end = log_layout_item_of_end(&view->log);
  if (item < end) {
    log_line_draw(ctx, view, item, area);
  } else if (item == end) {
    log_end_draw(ctx, view, area, now);
  } else {
    uint16_t choice = (uint16_t)(item - end - 1);
    log_choice_draw(ctx, view, choice, area, now);
    prv_draw_rule_over_choice(ctx, view, choice, area);
  }
}

static void prv_update_layer(Layer *layer, GContext *ctx) {
  const LogWindow *log_window = window_get_user_data(layer_get_window(layer));
  const LogView *view = &log_window->view;
  const LogLayout *shown = &log_window->shown;
  GRect bounds = layer_get_bounds(layer);
  int width = bounds.size.w - SIDE_BAR_WIDTH;
  uint32_t now = (uint32_t)time(NULL);
  int top = shown->offset;
  for (uint16_t item = 0; item < shown->item_count && top < bounds.size.h; item++) {
    GRect area = GRect(0, top, width, shown->heights[item]);
    top += area.size.h;
    if (area.size.h == 0 || top <= 0) {
      continue;
    }
    // Over what the item above has no room for while it shrinks or grows.
    prv_fill(ctx, GRect(0, area.origin.y, width, bounds.size.h - area.origin.y), GColorWhite);
    prv_draw_highlight(ctx, log_window, area);
    prv_draw_item(ctx, view, item, area, now);
  }
  if (top < bounds.size.h) {
    prv_fill(ctx, GRect(0, top, width, bounds.size.h - top), GColorWhite);
  }
  uint8_t pinned_exercise;
  if (log_layout_pinned_exercise(view, shown, &pinned_exercise)) {
    log_line_draw_heading(
      ctx,
      GRect(0, LOG_TOP_LINE_HEIGHT, width, LOG_LINE_HEIGHT),
      pinned_exercise
    );
  } else {
    // No sliver of the line above the first in sight.
    prv_fill(
      ctx,
      GRect(0, LOG_TOP_LINE_HEIGHT, width, LOG_VIEW_TOP - LOG_TOP_LINE_HEIGHT),
      GColorWhite
    );
  }
  // Away from the end of the log, how long whoever is up next has rested is
  // seen in place of the time.
  Rest rest;
  bool has_rest_out_of_sight = log_view_stop(view).kind == StopLine && s_has_session &&
    rest_before_turn(&s_session, &s_workouts, &rest);
  // SKETCH (#1936). And while a warm-up runs, how long it has.
  char warm_up[sizeof("warm-up ") + WORKOUTS_TEXT_DURATION_SIZE] = "";
  uint8_t warmed_up_exercise;
  uint32_t warm_up_seconds;
  bool is_warming_up;
  if (
    log_view_stop(view).kind == StopLine && s_has_session &&
    workouts_warm_up_running(&s_session, &s_workouts, &warmed_up_exercise) &&
    workouts_warm_up_seconds(
      &s_session,
      &s_workouts,
      warmed_up_exercise,
      now,
      &warm_up_seconds,
      &is_warming_up
    )
  ) {
    char duration[WORKOUTS_TEXT_DURATION_SIZE];
    workouts_text_format_duration(duration, warm_up_seconds);
    snprintf(warm_up, sizeof(warm_up), "warm-up %s", duration);
  }
  top_line_draw(
    ctx,
    width,
    has_rest_out_of_sight ? &rest : NULL,
    warm_up[0] != '\0' ? warm_up : NULL,
    state_has_unanswered_session(),
    now
  );
  side_bar_draw(ctx, view, shown, GRect(width, 0, SIDE_BAR_WIDTH, bounds.size.h));
}

static void prv_on_move_update(Animation *move, const AnimationProgress progress) {
  LogWindow *log_window = animation_get_context(move);
  uint32_t elapsed_ms = (uint32_t)progress * LOG_MOVE_MS / ANIMATION_NORMALIZED_MAX;
  log_layout_on_the_way(&log_window->from, &log_window->to, elapsed_ms, &log_window->shown);
  layer_mark_dirty(log_window->layer);
}

static void prv_on_move_stopped(Animation *move, bool finished, void *context) {
  LogWindow *log_window = context;
  // One stopped for another to begin is no longer the one that runs.
  if (log_window->move == move) {
    log_window->move = NULL;
  }
}

static const AnimationImplementation s_move_implementation = { .update = prv_on_move_update };

static void prv_stop_move(LogWindow *log_window) {
  Animation *move = log_window->move;
  log_window->move = NULL;
  if (move != NULL) {
    animation_unschedule(move);
  }
}

// How the screen gets to where everything now belongs.
typedef enum {
  // At once: what the lifters were at only changes its colour, or a question
  // goes away.
  MoveNone = 0,
  // From where it was.
  MoveSlides,
  // From below: something new is under the log.
  MoveRises,
} LogMove;

static void prv_move(LogWindow *log_window, LogMove how) {
  // A press while it still moves goes on from where it was going, so a run of
  // them never lags behind the thumb.
  if (log_window->move != NULL) {
    prv_stop_move(log_window);
    log_window->shown = log_window->to;
  }
  log_layout_make(&s_session, &log_window->view, &log_window->to);
  layer_mark_dirty(log_window->layer);
  if (how == MoveNone) {
    log_window->shown = log_window->to;
    return;
  }
  log_window->from = log_window->shown;
  if (how == MoveRises || log_window->from.item_count != log_window->to.item_count) {
    log_layout_below(&log_window->to, &log_window->from);
  }
  log_window->shown = log_window->from;
  Animation *move = animation_create();
  animation_set_duration(move, LOG_MOVE_MS);
  // log_layout_on_the_way has the curve.
  animation_set_curve(move, AnimationCurveLinear);
  animation_set_implementation(move, &s_move_implementation);
  animation_set_handlers(move, (AnimationHandlers){ .stopped = prv_on_move_stopped }, log_window);
  log_window->move = move;
  animation_schedule(move);
}

static void prv_on_second(void *context) {
  LogWindow *log_window = context;
  layer_mark_dirty(log_window->layer);
}

// The seconds are watched only while something on the screen counts them: the
// rests, a set under way, or the dots while the watch waits for a plan.
static void prv_watch_seconds_where_shown(LogWindow *log_window) {
  if (!s_has_session || s_workouts.phase == WorkoutsUnderway) {
    ticks_watch_seconds(prv_on_second, log_window);
  } else {
    ticks_stop_watching_seconds();
  }
}

// Reads the log from what the watch holds, at its end.
static void prv_open_log(LogWindow *log_window) {
  HeldWorkouts held = state_held_workouts();
  log_view_open(&held, &log_window->view);
  prv_watch_seconds_where_shown(log_window);
}

// Starts the second for which view ignores Select, where it says to.
static void prv_guard_select(LogWindow *log_window) {
  if (log_window->view.starts_ignoring_select) {
    appear_guard_start(&log_window->select_guard);
  }
}

void log_window_open_log(void) {
  if (s_log_window == NULL) {
    return;
  }
  prv_open_log(s_log_window);
  prv_guard_select(s_log_window);
  prv_move(s_log_window, MoveRises);
}

void log_window_refresh(void) {
  if (s_log_window == NULL) {
    return;
  }
  HeldWorkouts held = state_held_workouts();
  log_view_refresh(&held, &s_log_window->view);
  prv_guard_select(s_log_window);
  prv_move(s_log_window, MoveNone);
}

static void prv_show_timed_out(void) {
  finished_workout_sender_send_unconfirmed();
  log_window_open_log();
}

void log_window_finish_if_timed_out(void) {
  if (state_finish_timed_out_workouts((uint32_t)time(NULL))) {
    prv_show_timed_out();
  }
}

static void prv_on_confirm_cancel_timer(void *context) {
  LogWindow *log_window = context;
  log_window->confirm_cancel_timer = NULL;
  state_confirm_set_start_cancelled((uint32_t)time(NULL));
}

static void prv_stop_confirm_cancel_timer(LogWindow *log_window) {
  if (log_window->confirm_cancel_timer != NULL) {
    app_timer_cancel(log_window->confirm_cancel_timer);
    log_window->confirm_cancel_timer = NULL;
  }
}

// Whatever is pressed after Back was not a hold of it to leave the app.
static void prv_confirm_cancel(LogWindow *log_window, uint32_t now) {
  prv_stop_confirm_cancel_timer(log_window);
  state_confirm_set_start_cancelled(now);
}

// Shows the log with what act did, and what follows from it.
static void prv_show_done(LogWindow *log_window, LogActKind act) {
  prv_open_log(log_window);
  if (act == ActFinishWorkouts) {
    finished_workout_sender_send_unconfirmed();
  }
  if (act == ActCancelSetStart) {
    log_window->confirm_cancel_timer =
      app_timer_register(CONFIRM_CANCEL_MS, prv_on_confirm_cancel_timer, log_window);
  }
}

static LogMove prv_move_after(LogPress press, LogActKind act, bool asks_something_else) {
  if (act == ActNone && !asks_something_else) {
    return MoveSlides;
  }
  return press == PressBack || act == ActStartSet ? MoveNone : MoveRises;
}

static void prv_press(LogWindow *log_window, LogPress press) {
  uint32_t now = (uint32_t)time(NULL);
  prv_confirm_cancel(log_window, now);
  LogView *view = &log_window->view;
  if (!appear_guard_ignores_press(&log_window->select_guard)) {
    view->ignores_select = false;
  }
  LogAsked asked_before = view->asked;
  HeldWorkouts held = state_held_workouts();
  LogAct act = log_view_press(&held, press, view);
  if (act.kind == ActLeaveApp) {
    window_stack_pop_all(true);
    return;
  }
  if (!state_do(&act, now)) {
    prv_show_timed_out();
    return;
  }
  bool asks_something_else = view->asked != asked_before;
  if (act.kind != ActNone) {
    prv_show_done(log_window, act.kind);
  }
  if (act.kind == ActStartWarmUp) {
    // SKETCH (#1936). The second half of a double press would start the first
    // set, and end the warm-up as it began.
    view->ignores_select = true;
    view->starts_ignoring_select = true;
  }
  prv_guard_select(log_window);
  prv_move(log_window, prv_move_after(press, act.kind, asks_something_else));
}

static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, PressSelect);
}

static void prv_on_up_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, PressUp);
}

static void prv_on_down_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, PressDown);
}

static void prv_on_back_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, PressBack);
}

static void prv_on_up_long_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, HoldUp);
}

static void prv_on_down_long_click(ClickRecognizerRef recognizer, void *context) {
  prv_press(context, HoldDown);
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
  window_single_click_subscribe(BUTTON_ID_UP, prv_on_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_on_down_click);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_on_back_click);
  // 0 is the default delay before a press is a long one.
  window_long_click_subscribe(BUTTON_ID_UP, 0, prv_on_up_long_click, NULL);
  window_long_click_subscribe(BUTTON_ID_DOWN, 0, prv_on_down_long_click, NULL);
}

static void prv_window_load(Window *window) {
  LogWindow *log_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  log_window->layer = layer_create(layer_get_bounds(root_layer));
  layer_set_update_proc(log_window->layer, prv_update_layer);
  layer_add_child(root_layer, log_window->layer);
  prv_open_log(log_window);
  prv_guard_select(log_window);
  prv_move(log_window, MoveNone);
}

static void prv_window_unload(Window *window) {
  LogWindow *log_window = window_get_user_data(window);
  s_log_window = NULL;
  ticks_stop_watching_seconds();
  prv_stop_move(log_window);
  prv_stop_confirm_cancel_timer(log_window);
  appear_guard_stop(&log_window->select_guard);
  layer_destroy(log_window->layer);
  free(log_window);
  window_destroy(window);
}

void log_window_push(void) {
  LogWindow *log_window = calloc(1, sizeof(LogWindow));
  s_log_window = log_window;
  Window *window = window_create();
  window_set_user_data(window, log_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, log_window);
  window_set_window_handlers(
    window,
    (WindowHandlers){
      .load = prv_window_load,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(window, true);
}
