#include <pebble.h>

#include "new-session-window.h"
#include "appear-guard.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"

// The window while the question is up, so it is not put up twice.
static Window *s_window;

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct NewSessionWindow {
  TitleLayer *title_layer;
  Layer *question_layer;
  StatsBarLayer *stats_bar_layer;
  // Whether Select held has been answered with "Discard these workouts?".
  bool asks_to_confirm_discard;
  // Running for a second after the question now up was put up.
  AppearGuard appear_guard;
} NewSessionWindow;

// What the window asks, the question in bold and under it what Select and
// Select held do.
static void prv_draw_question(
  GContext *ctx,
  GRect bounds,
  const char *question,
  int question_height,
  const char *on_select,
  const char *on_select_held
) {
  int width = bounds.size.w - 2 * side_margin;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    question,
    fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
    GRect(side_margin, -3, width, question_height),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
  text_line_draw(
    ctx,
    on_select,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(side_margin, question_height + 6, width, 0),
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, QUIET_TEXT_COLOR);
  graphics_draw_text(
    ctx,
    on_select_held,
    fonts_get_system_font(FONT_KEY_GOTHIC_18),
    GRect(side_margin, question_height + 19, width, bounds.size.h - question_height - 19),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_update_question_layer(Layer *layer, GContext *ctx) {
  const NewSessionWindow *new_session_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  if (new_session_window->asks_to_confirm_discard) {
    prv_draw_question(
      ctx,
      bounds,
      "Discard these workouts?",
      30,
      "Select: keep them",
      "Hold Select again: discard every set entered, take the new session"
    );
  } else {
    prv_draw_question(
      ctx,
      bounds,
      "New session from the phone. Keep entering this one?",
      80,
      "Select: keep",
      "Hold Select: discard these workouts, take the new session"
    );
  }
}

// Select and Back alike: the lifter keeps entering the workouts under way.
static void prv_keep(Window *window) {
  state_refuse_waiting_session();
  window_stack_remove(window, true);
}

static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  NewSessionWindow *new_session_window = window_get_user_data(context);
  if (appear_guard_ignores_press(&new_session_window->appear_guard)) {
    return;
  }
  prv_keep(context);
}

static void prv_on_back_click(ClickRecognizerRef recognizer, void *context) {
  prv_keep(context);
}

// The first hold asks once more; only a second, on that question, discards
// the workouts. Neither counts for a second after its question appears: the
// first question appears unasked, when the phone's message arrives, and a
// hold meant for the exercise window's menu can land on it.
static void prv_on_select_long_click(ClickRecognizerRef recognizer, void *context) {
  NewSessionWindow *new_session_window = window_get_user_data(context);
  if (appear_guard_ignores_press(&new_session_window->appear_guard)) {
    return;
  }
  if (!new_session_window->asks_to_confirm_discard) {
    new_session_window->asks_to_confirm_discard = true;
    appear_guard_start(&new_session_window->appear_guard);
    layer_mark_dirty(new_session_window->question_layer);
    return;
  }
  // Workouts that have timed out are finished and stay; the finished window
  // then says the session is waiting.
  if (phase_window_show_if_timed_out()) {
    return;
  }
  state_take_waiting_session();
  phase_window_show();
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_on_back_click);
  // 0 is the default delay before a press is a long one.
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, prv_on_select_long_click, NULL);
}

static void prv_window_load(Window *window) {
  NewSessionWindow *new_session_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  new_session_window->title_layer =
    title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "New session");
  layer_add_child(root_layer, title_layer_get_layer(new_session_window->title_layer));

  new_session_window->question_layer = layer_create(
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - (title_bar_height + stats_bar_height))
  );
  layer_set_update_proc(new_session_window->question_layer, prv_update_question_layer);
  layer_add_child(root_layer, new_session_window->question_layer);

  new_session_window->stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root_layer, stats_bar_layer_get_layer(new_session_window->stats_bar_layer));
}

static void prv_window_unload(Window *window) {
  NewSessionWindow *new_session_window = window_get_user_data(window);
  appear_guard_stop(&new_session_window->appear_guard);
  stats_bar_layer_destroy(new_session_window->stats_bar_layer);
  layer_destroy(new_session_window->question_layer);
  title_layer_destroy(new_session_window->title_layer);
  free(new_session_window);
  window_destroy(window);
  s_window = NULL;
}

void new_session_window_show(void) {
  if (s_window != NULL) {
    return;
  }
  NewSessionWindow *new_session_window = malloc(sizeof(NewSessionWindow));
  // The layers are created when the window loads.
  *new_session_window = (NewSessionWindow){ 0 };
  appear_guard_start(&new_session_window->appear_guard);
  s_window = window_create();
  window_set_user_data(s_window, new_session_window);
  window_set_click_config_provider_with_context(s_window, prv_click_config_provider, s_window);
  window_set_window_handlers(
    s_window,
    (WindowHandlers){
      .load = prv_window_load,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(s_window, true);
}
