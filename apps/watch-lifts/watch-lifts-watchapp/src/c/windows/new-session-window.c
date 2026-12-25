#include <pebble.h>

#include "new-session-window.h"
#include "discard-confirmation.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/text-line.h"
#include "../views/top-line.h"

#define GAP_UNDER_TOP_LINE 8

// The window while the question is up, so it is not put up twice.
static Window *s_window;

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct NewSessionWindow {
  Layer *layer;
  // What a hold of Select does, and whether "Discard these workouts?" is up.
  DiscardConfirmation discard_confirmation;
} NewSessionWindow;

// What the window asks, the question in bold within bounds and under it what
// Select and Select held do.
static void prv_draw_question(
  GContext *ctx,
  GRect bounds,
  const char *question,
  int question_height,
  const char *on_select,
  const char *on_select_held
) {
  int width = bounds.size.w - 2 * SIDE_MARGIN;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    question,
    fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
    GRect(SIDE_MARGIN, bounds.origin.y - 3, width, question_height),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
  int question_bottom = bounds.origin.y + question_height;
  text_line_draw(
    ctx,
    on_select,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(SIDE_MARGIN, question_bottom + 8, width, 0),
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, QUIET_TEXT_COLOR);
  graphics_draw_text(
    ctx,
    on_select_held,
    fonts_get_system_font(FONT_KEY_GOTHIC_18),
    GRect(SIDE_MARGIN, question_bottom + 19, width, bounds.size.h - question_height - 19),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_update_layer(Layer *layer, GContext *ctx) {
  const NewSessionWindow *new_session_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  top_line_draw(ctx, bounds.size.w, NULL);
  bounds.origin.y += TOP_LINE_HEIGHT + GAP_UNDER_TOP_LINE;
  bounds.size.h -= TOP_LINE_HEIGHT + GAP_UNDER_TOP_LINE;
  if (new_session_window->discard_confirmation.asks_to_confirm) {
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
  if (discard_confirmation_ignores_press(&new_session_window->discard_confirmation)) {
    return;
  }
  prv_keep(context);
}

static void prv_on_back_click(ClickRecognizerRef recognizer, void *context) {
  prv_keep(context);
}

// The first hold asks once more; only a second, on that question, discards
// the workouts (discard-confirmation.h).
static void prv_on_select_long_click(ClickRecognizerRef recognizer, void *context) {
  NewSessionWindow *new_session_window = window_get_user_data(context);
  switch (discard_confirmation_on_select_held(&new_session_window->discard_confirmation)) {
    case DiscardHoldIgnored:
      return;
    case DiscardHoldAsksToConfirm:
      layer_mark_dirty(new_session_window->layer);
      return;
    case DiscardHoldDiscards:
      break;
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
  new_session_window->layer = layer_create(layer_get_bounds(root_layer));
  layer_set_update_proc(new_session_window->layer, prv_update_layer);
  layer_add_child(root_layer, new_session_window->layer);
}

static void prv_window_unload(Window *window) {
  NewSessionWindow *new_session_window = window_get_user_data(window);
  discard_confirmation_stop(&new_session_window->discard_confirmation);
  layer_destroy(new_session_window->layer);
  free(new_session_window);
  window_destroy(window);
  s_window = NULL;
}

void new_session_window_show(void) {
  if (s_window != NULL) {
    return;
  }
  NewSessionWindow *new_session_window = malloc(sizeof(NewSessionWindow));
  // The layer is created when the window loads.
  *new_session_window = (NewSessionWindow){ 0 };
  discard_confirmation_start(&new_session_window->discard_confirmation);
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

void new_session_window_hide(void) {
  if (s_window != NULL) {
    window_stack_remove(s_window, true);
  }
}
