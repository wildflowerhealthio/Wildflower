#include <pebble.h>

#include "finished-window.h"
#include "discard-confirmation.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"
#include "../workouts-text.h"

#define LIFTER_LINE_HEIGHT 19

// Kept as the window's user data, since window handlers receive only the
// Window.
// The window while it is up, so the phone's answer can draw it again.
static Window *s_window;

typedef struct FinishedWindow {
  TitleLayer *title_layer;
  Layer *workouts_layer;
  StatsBarLayer *stats_bar_layer;
  // What a hold of Select does while a workout waits for the phone, and
  // whether "Discard these workouts?" is up.
  DiscardConfirmation discard_confirmation;
} FinishedWindow;

// A time of day as the watch's clock is set to show it: "17:02", "5:02".
#define TIME_OF_DAY_SIZE sizeof("12:34")
static void prv_format_time_of_day(char text[TIME_OF_DAY_SIZE], uint32_t at) {
  time_t time_at = (time_t)at;
  char padded[TIME_OF_DAY_SIZE];
  strftime(padded, sizeof(padded), clock_is_24h_style() ? "%H:%M" : "%I:%M", localtime(&time_at));
  // A 12-hour clock's hour has no leading zero.
  bool has_leading_zero = !clock_is_24h_style() && padded[0] == '0';
  snprintf(text, TIME_OF_DAY_SIZE, "%s", has_leading_zero ? &padded[1] : padded);
}

// The last words of the window: where the workouts are, or what a waiting
// session and Select held would do to them.
// What the lines under the lifters say: where the workouts are and what the
// lifter can do about it.
static const char *prv_words_on_keeping(const FinishedWindow *finished_window) {
  if (workouts_all_received_by_phone(&s_workouts)) {
    return "Open WatchLifts' settings on the phone to save them to your records.";
  }
  return finished_window->discard_confirmation.asks_to_confirm
    ? "Discard these workouts? The phone does not have them. Hold Select again to discard, "
      "Select to keep."
    : "Waiting for the phone. Kept here until it has them. Hold Select to discard.";
}

static void prv_update_workouts_layer(Layer *layer, GContext *ctx) {
  const FinishedWindow *finished_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  GRect line = GRect(side_margin, 6, bounds.size.w - 2 * side_margin, 0);

  char started_at[TIME_OF_DAY_SIZE];
  prv_format_time_of_day(started_at, s_workouts.started_at);
  char ended_at[TIME_OF_DAY_SIZE];
  prv_format_time_of_day(ended_at, workouts_ended_at(&s_workouts));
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
    name_line.size.w -= text_line_width(place, FONT_KEY_GOTHIC_18_BOLD) + side_margin;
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
    GRect(side_margin, words_top, bounds.size.w - 2 * side_margin, bounds.size.h - words_top),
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
      layer_mark_dirty(finished_window->workouts_layer);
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
  layer_mark_dirty(finished_window->workouts_layer);
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
  // 0 is the default delay before a press is a long one.
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, prv_on_select_long_click, NULL);
}

static void prv_window_load(Window *window) {
  FinishedWindow *finished_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  finished_window->title_layer =
    title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "Workout finished");
  layer_add_child(root_layer, title_layer_get_layer(finished_window->title_layer));

  finished_window->workouts_layer = layer_create(
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - (title_bar_height + stats_bar_height))
  );
  layer_set_update_proc(finished_window->workouts_layer, prv_update_workouts_layer);
  layer_add_child(root_layer, finished_window->workouts_layer);

  finished_window->stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root_layer, stats_bar_layer_get_layer(finished_window->stats_bar_layer));
}

static void prv_window_unload(Window *window) {
  FinishedWindow *finished_window = window_get_user_data(window);
  discard_confirmation_stop(&finished_window->discard_confirmation);
  stats_bar_layer_destroy(finished_window->stats_bar_layer);
  layer_destroy(finished_window->workouts_layer);
  title_layer_destroy(finished_window->title_layer);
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
  layer_mark_dirty(finished_window->workouts_layer);
}

Window *finished_window_push(void) {
  FinishedWindow *finished_window = malloc(sizeof(FinishedWindow));
  // The layers are created when the window loads.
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
