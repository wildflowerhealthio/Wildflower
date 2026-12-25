#include <pebble.h>

#include "session-window.h"
#include "phase-window.h"
#include "../session-text.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"

// The lifters' names heading the two columns of loads.
#define COLUMN_HEADS_HEIGHT 19
// The foot, pinned under the exercises: the unit and bar beside "Select:
// start", and over them, when the exercises don't all fit, which are shown.
#define FOOTER_LINE_HEIGHT 17
#define FOOTER_PADDING 7
// One exercise: its name and sets x reps, then each lifter's load under it.
#define LINE_HEIGHT 17
#define EXERCISE_HEIGHT (2 * LINE_HEIGHT + 1)
// The gap between the first lifter's column and the second's.
#define COLUMN_GAP 6

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct SessionWindow {
  TitleLayer *title_layer;
  // Everything under the title that stays put: the column heads and footer of
  // a session, or the words shown while there is none.
  Layer *fixed_layer;
  ScrollLayer *exercises_scroll_layer;
  Layer *exercises_layer;
  StatsBarLayer *stats_bar_layer;
  // The title layer keeps a pointer to its text, so it lives here.
  char title[SESSION_TEXT_LIFTERS_SIZE];
} SessionWindow;

// Where lifter's column of loads is, within a layer width wide: the whole
// width for a lifter alone, a half each for two.
static GRect prv_column(int width, uint8_t lifter, int y) {
  int inner_width = width - 2 * side_margin;
  if (s_session.lifter_count == 1) {
    return GRect(side_margin, y, inner_width, LINE_HEIGHT);
  }
  int column_width = inner_width / 2;
  return GRect(
    side_margin + lifter * column_width,
    y,
    lifter == 0 ? column_width - COLUMN_GAP : column_width,
    LINE_HEIGHT
  );
}

// Two lifters' names head their columns; a lifter alone is in the title.
static int prv_column_heads_height(void) {
  return s_session.lifter_count > 1 ? COLUMN_HEADS_HEIGHT : 0;
}

static void prv_draw_no_session(GContext *ctx, GRect bounds) {
  text_line_draw(
    ctx,
    "No session yet.",
    FONT_KEY_GOTHIC_24_BOLD,
    GRect(side_margin, 12, bounds.size.w - 2 * side_margin, LINE_HEIGHT),
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    "Open WatchLifts' settings on the phone and send today's session.",
    fonts_get_system_font(FONT_KEY_GOTHIC_24),
    GRect(side_margin, 33, bounds.size.w - 2 * side_margin, bounds.size.h - 33),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_draw_column_heads(GContext *ctx, GRect bounds) {
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    text_line_draw(
      ctx,
      s_session.lifter_names[lifter],
      FONT_KEY_GOTHIC_18,
      prv_column(bounds.size.w, lifter, 2),
      GTextAlignmentRight,
      QUIET_TEXT_COLOR
    );
  }
}

// How many exercises fit whole between the column heads and a foot of
// footer_height.
static int prv_fitting_exercise_count(int fixed_height, int footer_height) {
  return (fixed_height - prv_column_heads_height() - footer_height) / EXERCISE_HEIGHT;
}

// Whether the exercises don't all fit over a foot of one line: Up and Down
// then scroll them, and the foot gains a line saying which are shown.
static bool prv_exercises_scroll(int fixed_height) {
  return prv_fitting_exercise_count(fixed_height, FOOTER_PADDING + FOOTER_LINE_HEIGHT) <
    s_session.exercise_count;
}

static int prv_footer_height(int fixed_height) {
  return FOOTER_PADDING + (prv_exercises_scroll(fixed_height) ? 2 : 1) * FOOTER_LINE_HEIGHT;
}

static void prv_draw_footer(GContext *ctx, GRect bounds, SessionWindow *session_window) {
  int top = bounds.size.h - prv_footer_height(bounds.size.h);
  graphics_context_set_fill_color(ctx, RULE_COLOR);
  graphics_fill_rect(ctx, GRect(0, top, bounds.size.w, 1), 0, GCornerNone);
  GRect line = GRect(side_margin, top + 4, bounds.size.w - 2 * side_margin, FOOTER_LINE_HEIGHT);

  if (prv_exercises_scroll(bounds.size.h)) {
    ScrollLayer *scroll_layer = session_window->exercises_scroll_layer;
    // Scrolling moves a whole exercise at a time (prv_scroll_by).
    int first = -scroll_layer_get_content_offset(scroll_layer).y / EXERCISE_HEIGHT;
    int shown_count =
      layer_get_frame(scroll_layer_get_layer(scroll_layer)).size.h / EXERCISE_HEIGHT;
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
      GTextAlignmentRight,
      QUIET_TEXT_COLOR
    );
    line.origin.y += FOOTER_LINE_HEIGHT;
  }

  char unit_and_bar[SESSION_TEXT_UNIT_AND_BAR_SIZE];
  session_text_format_unit_and_bar(unit_and_bar, &s_session);
  text_line_draw(ctx, unit_and_bar, FONT_KEY_GOTHIC_18, line, GTextAlignmentLeft, QUIET_TEXT_COLOR);
  text_line_draw(
    ctx,
    "Select: start",
    FONT_KEY_GOTHIC_18_BOLD,
    line,
    GTextAlignmentRight,
    GColorBlack
  );
}

static void prv_update_fixed_layer(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  if (!s_has_session) {
    prv_draw_no_session(ctx, bounds);
    return;
  }
  if (prv_column_heads_height() > 0) {
    prv_draw_column_heads(ctx, bounds);
  }
  prv_draw_footer(ctx, bounds, window_get_user_data(layer_get_window(layer)));
}

static void prv_draw_exercise(GContext *ctx, int width, uint8_t exercise) {
  int top = exercise * EXERCISE_HEIGHT;
  int inner_width = width - 2 * side_margin;
  graphics_context_set_fill_color(ctx, RULE_COLOR);
  graphics_fill_rect(ctx, GRect(side_margin, top, inner_width, 1), 0, GCornerNone);

  char sets_and_reps[SESSION_TEXT_SETS_AND_REPS_SIZE];
  session_text_format_shared_sets_and_reps(sets_and_reps, &s_session, exercise);
  int sets_and_reps_width = text_line_width(sets_and_reps, FONT_KEY_GOTHIC_18_BOLD);
  text_line_draw(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(side_margin, top + 4, inner_width - sets_and_reps_width - COLUMN_GAP, LINE_HEIGHT),
    GTextAlignmentLeft,
    GColorBlack
  );
  text_line_draw(
    ctx,
    sets_and_reps,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(side_margin, top + 4, inner_width, LINE_HEIGHT),
    GTextAlignmentRight,
    GColorBlack
  );
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    char planned[SESSION_TEXT_PLANNED_SIZE];
    session_text_format_planned(planned, &s_session, exercise, lifter);
    text_line_draw(
      ctx,
      planned,
      FONT_KEY_GOTHIC_18,
      prv_column(width, lifter, top + 4 + LINE_HEIGHT),
      GTextAlignmentRight,
      GColorBlack
    );
  }
}

static void prv_update_exercises_layer(Layer *layer, GContext *ctx) {
  if (!s_has_session) {
    return;
  }
  GRect bounds = layer_get_bounds(layer);
  for (uint8_t exercise = 0; exercise < s_session.exercise_count; exercise++) {
    prv_draw_exercise(ctx, bounds.size.w, exercise);
  }
}

static void prv_scroll_by(SessionWindow *session_window, int exercises) {
  GPoint offset = scroll_layer_get_content_offset(session_window->exercises_scroll_layer);
  // The scroll layer keeps the offset within its content.
  offset.y -= exercises * EXERCISE_HEIGHT;
  scroll_layer_set_content_offset(session_window->exercises_scroll_layer, offset, true);
}

// The footer says which exercises are shown.
static void prv_on_scrolled(ScrollLayer *scroll_layer, void *context) {
  SessionWindow *session_window = context;
  layer_mark_dirty(session_window->fixed_layer);
}

static void prv_on_up_click(ClickRecognizerRef recognizer, void *context) {
  prv_scroll_by(context, -1);
}

static void prv_on_down_click(ClickRecognizerRef recognizer, void *context) {
  prv_scroll_by(context, 1);
}

// Starts the workouts of the session held: this moment is each workout's
// start.
static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  if (!s_has_session) {
    return;
  }
  state_start_workouts((uint32_t)time(NULL));
  phase_window_show();
}

static void prv_click_config_provider(void *context) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 150, prv_on_up_click);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 150, prv_on_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
}

// Lays the window out for s_has_session and s_session.
static void prv_lay_out(Window *window) {
  SessionWindow *session_window = window_get_user_data(window);
  if (s_has_session) {
    session_text_format_lifters(session_window->title, &s_session);
  } else {
    snprintf(session_window->title, sizeof(session_window->title), "WatchLifts");
  }
  title_layer_update_title(session_window->title_layer, session_window->title);

  GRect bounds = layer_get_bounds(session_window->fixed_layer);
  ScrollLayer *scroll_layer = session_window->exercises_scroll_layer;
  int heads_height = s_has_session ? prv_column_heads_height() : 0;
  int exercises_height = s_has_session ? s_session.exercise_count * EXERCISE_HEIGHT : 0;
  // As tall as the exercises that fit whole, so none shows cut off.
  int shown_height = s_has_session
    ? prv_fitting_exercise_count(bounds.size.h, prv_footer_height(bounds.size.h)) * EXERCISE_HEIGHT
    : 0;
  layer_set_frame(
    scroll_layer_get_layer(scroll_layer),
    GRect(0, heads_height, bounds.size.w, shown_height)
  );
  layer_set_frame(session_window->exercises_layer, GRect(0, 0, bounds.size.w, exercises_height));
  scroll_layer_set_content_size(scroll_layer, GSize(bounds.size.w, exercises_height));
  scroll_layer_set_content_offset(scroll_layer, GPointZero, false);
  layer_set_hidden(scroll_layer_get_layer(scroll_layer), !s_has_session);

  layer_mark_dirty(session_window->fixed_layer);
  layer_mark_dirty(session_window->exercises_layer);
}

static void prv_window_load(Window *window) {
  SessionWindow *session_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  session_window->title_layer =
    title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "");
  layer_add_child(root_layer, title_layer_get_layer(session_window->title_layer));

  session_window->fixed_layer = layer_create(
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - (title_bar_height + stats_bar_height))
  );
  layer_set_update_proc(session_window->fixed_layer, prv_update_fixed_layer);
  layer_add_child(root_layer, session_window->fixed_layer);

  // prv_lay_out gives the scroll layer and its exercises their frames, which
  // depend on the session.
  session_window->exercises_scroll_layer = scroll_layer_create(GRectZero);
  // The shadow that marks more content would cover the last loads shown; the
  // footer says which exercises are shown instead.
  scroll_layer_set_shadow_hidden(session_window->exercises_scroll_layer, true);
  scroll_layer_set_context(session_window->exercises_scroll_layer, session_window);
  scroll_layer_set_callbacks(
    session_window->exercises_scroll_layer,
    (ScrollLayerCallbacks){ .content_offset_changed_handler = prv_on_scrolled }
  );
  session_window->exercises_layer = layer_create(GRectZero);
  layer_set_update_proc(session_window->exercises_layer, prv_update_exercises_layer);
  scroll_layer_add_child(session_window->exercises_scroll_layer, session_window->exercises_layer);
  layer_add_child(
    session_window->fixed_layer,
    scroll_layer_get_layer(session_window->exercises_scroll_layer)
  );

  session_window->stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root_layer, stats_bar_layer_get_layer(session_window->stats_bar_layer));

  prv_lay_out(window);
}

static void prv_window_unload(Window *window) {
  SessionWindow *session_window = window_get_user_data(window);
  stats_bar_layer_destroy(session_window->stats_bar_layer);
  layer_destroy(session_window->exercises_layer);
  scroll_layer_destroy(session_window->exercises_scroll_layer);
  layer_destroy(session_window->fixed_layer);
  title_layer_destroy(session_window->title_layer);
  free(session_window);
  window_destroy(window);
}

Window *session_window_push(void) {
  SessionWindow *session_window = malloc(sizeof(SessionWindow));
  // The layers are created when the window loads.
  *session_window = (SessionWindow){ 0 };
  Window *window = window_create();
  window_set_user_data(window, session_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, session_window);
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
