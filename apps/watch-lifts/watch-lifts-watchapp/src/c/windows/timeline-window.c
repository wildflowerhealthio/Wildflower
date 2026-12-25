#include <pebble.h>

#include "timeline-window.h"
#include "appear-guard.h"
#include "phase-window.h"
#include "../finished-workout-sender.h"
#include "../rest.h"
#include "../state.h"
#include "../ticks.h"
#include "../timeline-view.h"
#include "../timeline.h"
#include "../ui-constants.h"
#include "../views/side-bar.h"
#include "../views/timeline-card.h"
#include "../views/timeline-layout.h"
#include "../views/timeline-question.h"
#include "../views/timeline-row.h"
#include "../views/top-line.h"
#include "../workouts-text.h"

#define SLIDE_MS 180
// Longer than Back is held to leave the app.
#define CONFIRM_CANCEL_MS 3000
#define SLIDE_DISTANCE (2 * TIMELINE_ROW_HEIGHT)
// The rules above and below the card.
#define RULE_HEIGHT 2

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct TimelineWindow {
  Layer *layer;
  // Made again after every act.
  Timeline timeline;
  TimelineView view;
  // Running while the stops slide to where they are, NULL otherwise.
  Animation *slide;
  // How far below where they are the stops are drawn, and were as the slide
  // began: 0 once it ends.
  int slide_offset;
  int slide_from;
  // Running from the cancel of a set's start until it is confirmed, NULL
  // otherwise.
  AppTimer *confirm_cancel_timer;
  // Running for a second after view began to ignore Select.
  AppearGuard select_guard;
} TimelineWindow;

// The rest of the lifter whose turn it is, for the top line, while the lifters
// look at another stop than now.
static bool prv_rest_away_from_now(const TimelineWindow *timeline_window, Rest *rest) {
  return timeline_window->view.cursor != timeline_window->timeline.now &&
    rest_before_turn(&s_session, &s_workouts, rest);
}

static void prv_draw_top_line(
  GContext *ctx,
  const TimelineWindow *timeline_window,
  int width,
  uint32_t now
) {
  Rest rest;
  if (!prv_rest_away_from_now(timeline_window, &rest)) {
    top_line_draw(ctx, width, NULL);
    return;
  }
  char rest_text[WORKOUTS_TEXT_REST_SIZE];
  workouts_text_format_rest(rest_text, &rest, now);
  top_line_draw(ctx, width, rest_text);
}

static void prv_update_layer(Layer *layer, GContext *ctx) {
  const TimelineWindow *timeline_window = window_get_user_data(layer_get_window(layer));
  const Timeline *timeline = &timeline_window->timeline;
  const TimelineView *view = &timeline_window->view;
  GRect bounds = layer_get_bounds(layer);
  uint32_t now = (uint32_t)time(NULL);
  int width = bounds.size.w - SIDE_BAR_WIDTH;
  GRect card =
    GRect(0, TIMELINE_CARD_TOP + timeline_window->slide_offset, width, TIMELINE_CARD_HEIGHT);

  timeline_rows_draw(ctx, timeline, view, card, now);
  if (view->question == QuestionNone) {
    timeline_card_draw(ctx, timeline, view, card, now);
  } else {
    timeline_question_draw(ctx, timeline, view, card, now);
  }
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(0, card.origin.y, width, RULE_HEIGHT), 0, GCornerNone);
  graphics_fill_rect(
    ctx,
    GRect(0, card.origin.y + card.size.h - RULE_HEIGHT, width, RULE_HEIGHT),
    0,
    GCornerNone
  );
  // Over the rows that slide under it.
  prv_draw_top_line(ctx, timeline_window, width, now);
  side_bar_draw(ctx, timeline, view, GRect(width, 0, SIDE_BAR_WIDTH, bounds.size.h));
}

static void prv_on_slide_update(Animation *slide, const AnimationProgress progress) {
  TimelineWindow *timeline_window = animation_get_context(slide);
  int slid = timeline_window->slide_from * (int)progress / ANIMATION_NORMALIZED_MAX;
  timeline_window->slide_offset = timeline_window->slide_from - slid;
  layer_mark_dirty(timeline_window->layer);
}

static void prv_on_slide_stopped(Animation *slide, bool finished, void *context) {
  TimelineWindow *timeline_window = context;
  timeline_window->slide = NULL;
  timeline_window->slide_offset = 0;
}

static void prv_stop_slide(TimelineWindow *timeline_window) {
  if (timeline_window->slide != NULL) {
    animation_unschedule(timeline_window->slide);
  }
}

static const AnimationImplementation s_slide_implementation = { .update = prv_on_slide_update };

// Slides the stops to where they now are, from below when the lifters went on
// from cursor_before and from above when they went back.
static void prv_slide_from(TimelineWindow *timeline_window, uint16_t cursor_before) {
  uint16_t cursor = timeline_window->view.cursor;
  if (cursor == cursor_before) {
    return;
  }
  prv_stop_slide(timeline_window);
  timeline_window->slide_from = cursor > cursor_before ? SLIDE_DISTANCE : -SLIDE_DISTANCE;
  timeline_window->slide_offset = timeline_window->slide_from;
  Animation *slide = animation_create();
  animation_set_duration(slide, SLIDE_MS);
  animation_set_curve(slide, AnimationCurveEaseOut);
  animation_set_implementation(slide, &s_slide_implementation);
  animation_set_handlers(
    slide,
    (AnimationHandlers){ .stopped = prv_on_slide_stopped },
    timeline_window
  );
  timeline_window->slide = slide;
  animation_schedule(slide);
}

// Reads the timeline from the workouts, at the stop that is now.
static void prv_reload(TimelineWindow *timeline_window) {
  timeline_make(&s_session, &s_workouts, &timeline_window->timeline);
  timeline_window->view = timeline_view_make(&s_session, &s_workouts, &timeline_window->timeline);
}

// Whether view ignores Select, up to date with the guard that ends it.
static bool prv_ignores_select(TimelineWindow *timeline_window) {
  if (!appear_guard_ignores_press(&timeline_window->select_guard)) {
    timeline_window->view.ignores_select = false;
  }
  return timeline_window->view.ignores_select;
}

static void prv_on_confirm_cancel_timer(void *context) {
  TimelineWindow *timeline_window = context;
  timeline_window->confirm_cancel_timer = NULL;
  state_confirm_set_start_cancelled((uint32_t)time(NULL));
}

static void prv_stop_confirm_cancel_timer(TimelineWindow *timeline_window) {
  if (timeline_window->confirm_cancel_timer != NULL) {
    app_timer_cancel(timeline_window->confirm_cancel_timer);
    timeline_window->confirm_cancel_timer = NULL;
  }
}

// Whatever is pressed after Back was not a hold of it to leave the app.
static void prv_confirm_cancel(TimelineWindow *timeline_window, uint32_t now) {
  prv_stop_confirm_cancel_timer(timeline_window);
  state_confirm_set_start_cancelled(now);
}

static void prv_press(TimelineWindow *timeline_window, TimelinePress press) {
  uint32_t now = (uint32_t)time(NULL);
  prv_confirm_cancel(timeline_window, now);
  uint16_t cursor_before = timeline_window->view.cursor;
  bool ignored_select_before = prv_ignores_select(timeline_window);
  TimelineAct act = timeline_view_press(
    &s_session,
    &s_workouts,
    &timeline_window->timeline,
    state_wearer_to_offer(),
    press,
    &timeline_window->view
  );
  if (act.kind == ActLeaveApp) {
    window_stack_pop_all(true);
    return;
  }
  if (phase_window_show_if_timed_out()) {
    return;
  }
  if (act.kind == ActFinishWorkouts) {
    state_do(&act, now);
    finished_workout_sender_send_unconfirmed();
    phase_window_show();
    return;
  }
  if (act.kind != ActNone) {
    state_do(&act, now);
    prv_reload(timeline_window);
  }
  if (timeline_window->view.ignores_select && !ignored_select_before) {
    appear_guard_start(&timeline_window->select_guard);
  }
  if (act.kind == ActCancelSetStart) {
    timeline_window->confirm_cancel_timer =
      app_timer_register(CONFIRM_CANCEL_MS, prv_on_confirm_cancel_timer, timeline_window);
  }
  prv_slide_from(timeline_window, cursor_before);
  layer_mark_dirty(timeline_window->layer);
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

// While a set is left to enter, a rest counts or a set under way does.
static void prv_on_second(void *context) {
  TimelineWindow *timeline_window = context;
  Turn turn;
  if (workouts_turn(&s_session, &s_workouts, &turn)) {
    layer_mark_dirty(timeline_window->layer);
  }
}

static void prv_window_load(Window *window) {
  TimelineWindow *timeline_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  timeline_window->layer = layer_create(layer_get_bounds(root_layer));
  layer_set_update_proc(timeline_window->layer, prv_update_layer);
  layer_add_child(root_layer, timeline_window->layer);
}

static void prv_window_appear(Window *window) {
  ticks_watch_seconds(prv_on_second, window_get_user_data(window));
}

// Under another window, or with the app left, nothing counts on the screen.
static void prv_window_disappear(Window *window) {
  ticks_stop_watching_seconds();
}

static void prv_window_unload(Window *window) {
  TimelineWindow *timeline_window = window_get_user_data(window);
  prv_stop_slide(timeline_window);
  prv_stop_confirm_cancel_timer(timeline_window);
  appear_guard_stop(&timeline_window->select_guard);
  layer_destroy(timeline_window->layer);
  free(timeline_window);
  window_destroy(window);
}

Window *timeline_window_push(void) {
  TimelineWindow *timeline_window = malloc(sizeof(TimelineWindow));
  timeline_window->layer = NULL;
  timeline_window->confirm_cancel_timer = NULL;
  timeline_window->slide = NULL;
  timeline_window->slide_offset = 0;
  timeline_window->select_guard = (AppearGuard){ 0 };
  prv_reload(timeline_window);
  if (timeline_window->view.ignores_select) {
    appear_guard_start(&timeline_window->select_guard);
  }
  Window *window = window_create();
  window_set_user_data(window, timeline_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, timeline_window);
  window_set_window_handlers(
    window,
    (WindowHandlers){
      .load = prv_window_load,
      .appear = prv_window_appear,
      .disappear = prv_window_disappear,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(window, true);
  return window;
}
