#include <pebble.h>

#include "new-session-window.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"

// The window while the question is up, so a session arriving then finds it.
static Window *s_window;

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct NewSessionWindow {
  TitleLayer *title_layer;
  Layer *question_layer;
  StatsBarLayer *stats_bar_layer;
  // The session that arrived, taken if the lifter says so.
  Session arrived_session;
} NewSessionWindow;

static void prv_update_question_layer(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  int width = bounds.size.w - 2 * side_margin;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    "New session from the phone. Keep entering this one?",
    fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
    GRect(side_margin, -3, width, 80),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
  text_line_draw(
    ctx,
    "Select: keep",
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(side_margin, 86, width, 0),
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, QUIET_TEXT_COLOR);
  graphics_draw_text(
    ctx,
    "Hold Select: discard these workouts, take the new session",
    fonts_get_system_font(FONT_KEY_GOTHIC_18),
    GRect(side_margin, 99, width, bounds.size.h - 99),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  window_stack_remove(context, true);
}

static void prv_on_select_long_click(ClickRecognizerRef recognizer, void *context) {
  NewSessionWindow *new_session_window = window_get_user_data(context);
  state_replace_session(&new_session_window->arrived_session);
  phase_window_show();
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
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
  stats_bar_layer_destroy(new_session_window->stats_bar_layer);
  layer_destroy(new_session_window->question_layer);
  title_layer_destroy(new_session_window->title_layer);
  free(new_session_window);
  window_destroy(window);
  s_window = NULL;
}

void new_session_window_show(const Session *session) {
  if (s_window != NULL) {
    NewSessionWindow *shown = window_get_user_data(s_window);
    shown->arrived_session = *session;
    return;
  }
  NewSessionWindow *new_session_window = malloc(sizeof(NewSessionWindow));
  // The layers are created when the window loads.
  *new_session_window = (NewSessionWindow){ .arrived_session = *session };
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
