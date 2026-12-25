#include <pebble.h>

#include "finish-window.h"
#include "phase-window.h"
#include "../session-text.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"
#include "../workouts-text.h"

// "Select: finish", pinned under the exercises.
#define FOOTER_HEIGHT 22
// An exercise's name, and under it a line for each lifter.
#define LINE_HEIGHT 17
#define EXERCISE_TOP_PADDING 3
#define EXERCISE_HEIGHT (EXERCISE_TOP_PADDING + (1 + s_session.lifter_count) * LINE_HEIGHT + 1)
// Two lifters' lines are set in under the exercise's name, each name before
// its reps.
#define LIFTER_LINE_INDENT 8
#define LIFTER_NAME_WIDTH 52
#define GAP_AFTER_LIFTER_NAME 4

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct FinishWindow {
  TitleLayer *title_layer;
  // The footer, under the scroll layer.
  Layer *footer_layer;
  ScrollLayer *exercises_scroll_layer;
  Layer *exercises_layer;
  // When the window appeared, in milliseconds since the epoch.
  uint64_t appeared_at_ms;
} FinishWindow;

// How long after the window appears Select does not finish: the Select that
// entered the last set opens this window, and a double press of it is a set
// entered twice at most, which can be taken back, not a workout finished.
#define SELECT_IGNORED_AFTER_APPEARING_MS 1000

static uint64_t prv_now_ms(void) {
  time_t seconds;
  uint16_t milliseconds;
  time_ms(&seconds, &milliseconds);
  return (uint64_t)seconds * 1000 + milliseconds;
}

static void prv_draw_exercise(GContext *ctx, int width, uint8_t exercise) {
  GRect line = GRect(
    side_margin,
    exercise * EXERCISE_HEIGHT + EXERCISE_TOP_PADDING,
    width - 2 * side_margin,
    0
  );
  text_line_draw(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    line.origin.y += LINE_HEIGHT;
    char entered_reps[WORKOUTS_TEXT_ENTERED_REPS_SIZE];
    workouts_text_format_entered_reps(entered_reps, &s_session, &s_workouts, exercise, lifter);
    // A lifter alone is the only one the reps can be.
    int name_width = s_session.lifter_count > 1 ? LIFTER_NAME_WIDTH : 0;
    int indent = s_session.lifter_count > 1 ? LIFTER_LINE_INDENT : 0;
    int gap = s_session.lifter_count > 1 ? GAP_AFTER_LIFTER_NAME : 0;
    // Every set shows: reps too wide for their place are set smaller, and
    // then take from the name what they still need.
    const char *reps_font_key = FONT_KEY_GOTHIC_18_BOLD;
    int reps_width = text_line_width(entered_reps, reps_font_key);
    if (reps_width > line.size.w - indent - name_width - gap) {
      reps_font_key = FONT_KEY_GOTHIC_14_BOLD;
      reps_width = text_line_width(entered_reps, reps_font_key);
      int width_left_for_name = line.size.w - indent - gap - reps_width;
      if (width_left_for_name < name_width) {
        name_width = width_left_for_name > 0 ? width_left_for_name : 0;
      }
    }
    if (name_width > 0) {
      GRect name_line = line;
      name_line.origin.x += indent;
      name_line.size.w = name_width;
      text_line_draw(
        ctx,
        s_session.lifter_names[lifter],
        FONT_KEY_GOTHIC_18,
        name_line,
        GTextAlignmentLeft,
        QUIET_TEXT_COLOR
      );
    }
    GRect reps_line = line;
    reps_line.origin.x += indent + name_width + gap;
    reps_line.size.w -= indent + name_width + gap;
    // Smaller capitals sit on the same baseline.
    reps_line.origin.y +=
      text_line_cap_height(FONT_KEY_GOTHIC_18_BOLD) - text_line_cap_height(reps_font_key);
    text_line_draw(ctx, entered_reps, reps_font_key, reps_line, GTextAlignmentLeft, GColorBlack);
  }
}

static void prv_update_exercises_layer(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  for (uint8_t exercise = 0; exercise < s_session.exercise_count; exercise++) {
    prv_draw_exercise(ctx, bounds.size.w, exercise);
  }
}

static void prv_update_footer_layer(Layer *layer, GContext *ctx) {
  FinishWindow *finish_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, RULE_COLOR);
  graphics_fill_rect(ctx, GRect(0, 0, bounds.size.w, 1), 0, GCornerNone);
  GRect line = GRect(side_margin, 5, bounds.size.w - 2 * side_margin, 0);

  ScrollLayer *scroll_layer = finish_window->exercises_scroll_layer;
  int shown_count = layer_get_frame(scroll_layer_get_layer(scroll_layer)).size.h / EXERCISE_HEIGHT;
  // Scrolling moves a whole exercise at a time (prv_scroll_by).
  int first = -scroll_layer_get_content_offset(scroll_layer).y / EXERCISE_HEIGHT;
  char exercises_shown[SESSION_TEXT_EXERCISES_SHOWN_SIZE];
  session_text_format_exercises_shown(
    exercises_shown,
    (uint8_t)first,
    (uint8_t)shown_count,
    s_session.exercise_count
  );
  text_line_draw(
    ctx,
    exercises_shown,
    FONT_KEY_GOTHIC_18,
    line,
    GTextAlignmentLeft,
    QUIET_TEXT_COLOR
  );
  text_line_draw(
    ctx,
    "Select: finish",
    FONT_KEY_GOTHIC_18_BOLD,
    line,
    GTextAlignmentRight,
    GColorBlack
  );
}

static void prv_scroll_by(FinishWindow *finish_window, int exercises) {
  GPoint offset = scroll_layer_get_content_offset(finish_window->exercises_scroll_layer);
  // The scroll layer keeps the offset within its content.
  offset.y -= exercises * EXERCISE_HEIGHT;
  scroll_layer_set_content_offset(finish_window->exercises_scroll_layer, offset, true);
}

// The footer says which exercises are shown.
static void prv_on_scrolled(ScrollLayer *scroll_layer, void *context) {
  FinishWindow *finish_window = context;
  layer_mark_dirty(finish_window->footer_layer);
}

static void prv_on_up_click(ClickRecognizerRef recognizer, void *context) {
  prv_scroll_by(context, -1);
}

static void prv_on_down_click(ClickRecognizerRef recognizer, void *context) {
  prv_scroll_by(context, 1);
}

static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  FinishWindow *finish_window = context;
  uint64_t now_ms = prv_now_ms();
  // A clock set back makes the press look early for no longer than this.
  if (
    now_ms >= finish_window->appeared_at_ms &&
    now_ms - finish_window->appeared_at_ms < SELECT_IGNORED_AFTER_APPEARING_MS
  ) {
    return;
  }
  if (phase_window_show_if_timed_out()) {
    return;
  }
  state_finish_workouts();
  phase_window_show();
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_UP, prv_on_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_on_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
}

static void prv_window_load(Window *window) {
  FinishWindow *finish_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  finish_window->title_layer =
    title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "Finish workout?");
  layer_add_child(root_layer, title_layer_get_layer(finish_window->title_layer));

  int exercises_height = s_session.exercise_count * EXERCISE_HEIGHT;
  // As tall as the exercises that fit whole, so none shows cut off and
  // scrolling stops on a whole one.
  int shown_height =
    (bounds.size.h - title_bar_height - FOOTER_HEIGHT) / EXERCISE_HEIGHT * EXERCISE_HEIGHT;
  finish_window->exercises_scroll_layer =
    scroll_layer_create(GRect(0, title_bar_height, bounds.size.w, shown_height));
  // The shadow that marks more content would cover the last reps shown; the
  // footer says which exercises are shown instead.
  scroll_layer_set_shadow_hidden(finish_window->exercises_scroll_layer, true);
  scroll_layer_set_context(finish_window->exercises_scroll_layer, finish_window);
  scroll_layer_set_callbacks(
    finish_window->exercises_scroll_layer,
    (ScrollLayerCallbacks){ .content_offset_changed_handler = prv_on_scrolled }
  );
  finish_window->exercises_layer = layer_create(GRect(0, 0, bounds.size.w, exercises_height));
  layer_set_update_proc(finish_window->exercises_layer, prv_update_exercises_layer);
  scroll_layer_add_child(finish_window->exercises_scroll_layer, finish_window->exercises_layer);
  scroll_layer_set_content_size(
    finish_window->exercises_scroll_layer,
    GSize(bounds.size.w, exercises_height)
  );
  layer_add_child(root_layer, scroll_layer_get_layer(finish_window->exercises_scroll_layer));

  finish_window->footer_layer =
    layer_create(GRect(0, bounds.size.h - FOOTER_HEIGHT, bounds.size.w, FOOTER_HEIGHT));
  layer_set_update_proc(finish_window->footer_layer, prv_update_footer_layer);
  layer_add_child(root_layer, finish_window->footer_layer);
}

static void prv_window_appear(Window *window) {
  FinishWindow *finish_window = window_get_user_data(window);
  finish_window->appeared_at_ms = prv_now_ms();
}

static void prv_window_unload(Window *window) {
  FinishWindow *finish_window = window_get_user_data(window);
  layer_destroy(finish_window->footer_layer);
  layer_destroy(finish_window->exercises_layer);
  scroll_layer_destroy(finish_window->exercises_scroll_layer);
  title_layer_destroy(finish_window->title_layer);
  free(finish_window);
  window_destroy(window);
}

Window *finish_window_push(void) {
  FinishWindow *finish_window = malloc(sizeof(FinishWindow));
  // The layers are created when the window loads.
  *finish_window = (FinishWindow){ 0 };
  Window *window = window_create();
  window_set_user_data(window, finish_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, finish_window);
  window_set_window_handlers(
    window,
    (WindowHandlers){
      .load = prv_window_load,
      .appear = prv_window_appear,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(window, true);
  return window;
}
