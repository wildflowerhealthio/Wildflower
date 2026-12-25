#include <pebble.h>

#include "finished-window.h"
#include "discard-confirmation.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/text-line.h"
#include "../views/time-of-day.h"
#include "../views/top-line.h"
#include "../workouts-text.h"

#define LIFTER_LINE_HEIGHT 19

// The window while it is up, so the phone's answer can draw it again.
static Window *s_window;

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct FinishedWindow {
  Layer *layer;
  // What a hold of Select does while a workout waits for the phone, and
  // whether "Discard these workouts?" is up.
  DiscardConfirmation discard_confirmation;
} FinishedWindow;

// What the lines under the lifters say: where the workouts are and what the
// lifter can do about it.
static const char *prv_words_on_keeping(const FinishedWindow *finished_window) {
  if (workouts_all_received_by_phone(&s_workouts)) {
    return "Open WatchLifts' settings on the phone to save them to your records.";
  }
  return finished_window->discard_confirmation.asks_to_confirm
    ? "Discard these workouts? The phone has not confirmed them. Hold Select again to "
      "discard, Select to keep."
    : "Waiting for the phone. Kept here until it has them. Hold Select to discard.";
}

static void prv_update_layer(Layer *layer, GContext *ctx) {
  const FinishedWindow *finished_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  top_line_draw(ctx, bounds.size.w, NULL);
  GRect line = GRect(SIDE_MARGIN, TOP_LINE_HEIGHT + 11, bounds.size.w - 2 * SIDE_MARGIN, 0);
  text_line_draw(
    ctx,
    "Workout finished",
    FONT_KEY_GOTHIC_24_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );

  line.origin.y += 25;
  char started_at[TIME_OF_DAY_SIZE];
  time_of_day_format(started_at, s_workouts.started_at);
  char ended_at[TIME_OF_DAY_SIZE];
  time_of_day_format(ended_at, workouts_ended_at(&s_workouts));
  char started_to_ended[2 * TIME_OF_DAY_SIZE + sizeof(" to ")];
  snprintf(started_to_ended, sizeof(started_to_ended), "%s to %s", started_at, ended_at);
  text_line_draw(
    ctx,
    started_to_ended,
    FONT_KEY_GOTHIC_24_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );

  line.origin.y += 30;
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    const char *place = workouts_text_finished_workout_place(&s_workouts, lifter);
    GRect name_line = line;
    name_line.size.w -= text_line_width(place, FONT_KEY_GOTHIC_18_BOLD) + SIDE_MARGIN;
    text_line_draw(
      ctx,
      s_session.lifter_names[lifter],
      FONT_KEY_GOTHIC_18,
      name_line,
      GTextAlignmentLeft,
      QUIET_TEXT_COLOR
    );
    text_line_draw(ctx, place, FONT_KEY_GOTHIC_18_BOLD, line, GTextAlignmentRight, GColorBlack);
    line.origin.y += LIFTER_LINE_HEIGHT;
  }

  int words_top = line.origin.y + 1;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    prv_words_on_keeping(finished_window),
    fonts_get_system_font(FONT_KEY_GOTHIC_18),
    GRect(SIDE_MARGIN, words_top, bounds.size.w - 2 * SIDE_MARGIN, bounds.size.h - words_top),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

// The way out when the phone is never coming back, and only while a workout
// waits for it: workouts that are all on the phone go when the next session
// arrives. The first hold asks once more; only a second, on that question,
// discards the workouts (discard-confirmation.h). The watch is the only
// place they are.
static void prv_on_select_long_click(ClickRecognizerRef recognizer, void *context) {
  FinishedWindow *finished_window = window_get_user_data(context);
  if (workouts_all_received_by_phone(&s_workouts)) {
    return;
  }
  switch (discard_confirmation_on_select_held(&finished_window->discard_confirmation)) {
    case DiscardHoldIgnored:
      return;
    case DiscardHoldAsksToConfirm:
      layer_mark_dirty(finished_window->layer);
      return;
    case DiscardHoldDiscards:
      state_discard_finished_workouts();
      phase_window_show();
      return;
  }
}

// Select keeps the workouts: "Discard these workouts?" is asked no more.
static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  FinishedWindow *finished_window = window_get_user_data(context);
  if (discard_confirmation_ignores_press(&finished_window->discard_confirmation)) {
    return;
  }
  discard_confirmation_keep(&finished_window->discard_confirmation);
  layer_mark_dirty(finished_window->layer);
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
  // 0 is the default delay before a press is a long one.
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, prv_on_select_long_click, NULL);
}

static void prv_window_load(Window *window) {
  FinishedWindow *finished_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  finished_window->layer = layer_create(layer_get_bounds(root_layer));
  layer_set_update_proc(finished_window->layer, prv_update_layer);
  layer_add_child(root_layer, finished_window->layer);
}

static void prv_window_unload(Window *window) {
  FinishedWindow *finished_window = window_get_user_data(window);
  discard_confirmation_stop(&finished_window->discard_confirmation);
  layer_destroy(finished_window->layer);
  free(finished_window);
  window_destroy(window);
  if (s_window == window) {
    s_window = NULL;
  }
}

void finished_window_refresh(void) {
  if (s_window == NULL) {
    return;
  }
  FinishedWindow *finished_window = window_get_user_data(s_window);
  // With every workout on the phone there is nothing left to discard.
  if (workouts_all_received_by_phone(&s_workouts)) {
    discard_confirmation_keep(&finished_window->discard_confirmation);
  }
  layer_mark_dirty(finished_window->layer);
}

Window *finished_window_push(void) {
  FinishedWindow *finished_window = malloc(sizeof(FinishedWindow));
  // The layer is created when the window loads.
  *finished_window = (FinishedWindow){ 0 };
  // The window appears as the result of a press, or unasked when workouts
  // time out: a hold still down, or meant for the window before, must not
  // land on it.
  discard_confirmation_start(&finished_window->discard_confirmation);
  Window *window = window_create();
  s_window = window;
  window_set_user_data(window, finished_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, window);
  window_set_window_handlers(
    window,
    (WindowHandlers){
      .load = prv_window_load,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(window, true);
  return window;
}
