#include <pebble.h>

#include "session-window.h"
#include "../session-text.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/title-layer.h"

#define QUIET_TEXT GColorDarkGray
#define RULE GColorLightGray

// The margin left and right of everything under the title.
#define SIDE_MARGIN 6
// The lifters' names heading the two columns of loads.
#define COLUMN_HEADS_HEIGHT 19
// The unit and bar, pinned under the exercises.
#define FOOTER_HEIGHT 24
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

// Gothic glyphs sit below the top of their box; this is how far, so a line
// can be placed by the top of its capitals.
static int prv_cap_top_offset(const char *font_key) {
  return strcmp(font_key, FONT_KEY_GOTHIC_24) == 0 || strcmp(font_key, FONT_KEY_GOTHIC_24_BOLD) == 0
    ? 7
    : 5;
}

// One line of text with the top of its capitals at y, within x to x + width.
// The box is one line tall, so text too long for it ends in an ellipsis.
static void prv_draw_line(
  GContext *ctx,
  const char *text,
  const char *font_key,
  GRect line,
  GTextAlignment alignment,
  GColor color
) {
  int cap_top_offset = prv_cap_top_offset(font_key);
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(
    ctx,
    text,
    fonts_get_system_font(font_key),
    GRect(line.origin.x, line.origin.y - cap_top_offset, line.size.w, 2 * cap_top_offset + 16),
    GTextOverflowModeTrailingEllipsis,
    alignment,
    NULL
  );
}

static int prv_text_width(const char *text, const char *font_key) {
  return graphics_text_layout_get_content_size(
           text,
           fonts_get_system_font(font_key),
           GRect(0, 0, 1000, 100),
           GTextOverflowModeWordWrap,
           GTextAlignmentLeft
  )
    .w;
}

// Where lifter's column of loads is, within a layer width wide: the whole
// width for a lifter alone, a half each for two.
static GRect prv_column(int width, uint8_t lifter, int y) {
  int inner_width = width - 2 * SIDE_MARGIN;
  if (s_session.lifter_count == 1) {
    return GRect(SIDE_MARGIN, y, inner_width, LINE_HEIGHT);
  }
  int column_width = inner_width / 2;
  return GRect(
    SIDE_MARGIN + lifter * column_width,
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
  prv_draw_line(
    ctx,
    "No session yet.",
    FONT_KEY_GOTHIC_24_BOLD,
    GRect(SIDE_MARGIN, 12, bounds.size.w - 2 * SIDE_MARGIN, LINE_HEIGHT),
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    "Open WatchLifts' settings on the phone and send today's session.",
    fonts_get_system_font(FONT_KEY_GOTHIC_24),
    GRect(SIDE_MARGIN, 33, bounds.size.w - 2 * SIDE_MARGIN, bounds.size.h - 33),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_draw_column_heads(GContext *ctx, GRect bounds) {
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    prv_draw_line(
      ctx,
      s_session.lifter_names[lifter],
      FONT_KEY_GOTHIC_18,
      prv_column(bounds.size.w, lifter, 2),
      GTextAlignmentRight,
      QUIET_TEXT
    );
  }
}

// Which exercises the scroll layer shows whole, "1-3 of 5", or nothing when it
// shows them all: the footer's cue that Up and Down scroll.
#define EXERCISES_SHOWN_SIZE sizeof("1-6 of 6")
static void prv_format_exercises_shown(
  char text[EXERCISES_SHOWN_SIZE],
  SessionWindow *session_window
) {
  ScrollLayer *scroll_layer = session_window->exercises_scroll_layer;
  int shown_count = layer_get_frame(scroll_layer_get_layer(scroll_layer)).size.h / EXERCISE_HEIGHT;
  if (shown_count >= s_session.exercise_count) {
    text[0] = '\0';
    return;
  }
  // Scrolling moves a whole exercise at a time (prv_scroll_by).
  unsigned first = (unsigned)(-scroll_layer_get_content_offset(scroll_layer).y / EXERCISE_HEIGHT);
  // The remainders keep each count to the one digit the caps give it.
  snprintf(
    text,
    EXERCISES_SHOWN_SIZE,
    "%u-%u of %u",
    (first + 1) % 10,
    (first + (unsigned)shown_count) % 10,
    s_session.exercise_count % 10u
  );
}

static void prv_draw_footer(GContext *ctx, GRect bounds, SessionWindow *session_window) {
  int top = bounds.size.h - FOOTER_HEIGHT;
  graphics_context_set_fill_color(ctx, RULE);
  graphics_fill_rect(ctx, GRect(0, top, bounds.size.w, 1), 0, GCornerNone);
  char unit_and_bar[SESSION_TEXT_UNIT_AND_BAR_SIZE];
  session_text_format_unit_and_bar(unit_and_bar, &s_session);
  prv_draw_line(
    ctx,
    unit_and_bar,
    FONT_KEY_GOTHIC_18,
    GRect(SIDE_MARGIN, top + 4, bounds.size.w - 2 * SIDE_MARGIN, LINE_HEIGHT),
    GTextAlignmentLeft,
    QUIET_TEXT
  );
  char exercises_shown[EXERCISES_SHOWN_SIZE];
  prv_format_exercises_shown(exercises_shown, session_window);
  prv_draw_line(
    ctx,
    exercises_shown,
    FONT_KEY_GOTHIC_18,
    GRect(SIDE_MARGIN, top + 4, bounds.size.w - 2 * SIDE_MARGIN, LINE_HEIGHT),
    GTextAlignmentRight,
    QUIET_TEXT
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
  int inner_width = width - 2 * SIDE_MARGIN;
  graphics_context_set_fill_color(ctx, RULE);
  graphics_fill_rect(ctx, GRect(SIDE_MARGIN, top, inner_width, 1), 0, GCornerNone);

  char sets_and_reps[SESSION_TEXT_SETS_AND_REPS_SIZE];
  session_text_format_shared_sets_and_reps(sets_and_reps, &s_session, exercise);
  int sets_and_reps_width = prv_text_width(sets_and_reps, FONT_KEY_GOTHIC_18_BOLD);
  prv_draw_line(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(SIDE_MARGIN, top + 4, inner_width - sets_and_reps_width - COLUMN_GAP, LINE_HEIGHT),
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_draw_line(
    ctx,
    sets_and_reps,
    FONT_KEY_GOTHIC_18_BOLD,
    GRect(SIDE_MARGIN, top + 4, inner_width, LINE_HEIGHT),
    GTextAlignmentRight,
    GColorBlack
  );
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    char planned[SESSION_TEXT_PLANNED_SIZE];
    session_text_format_planned(planned, &s_session, exercise, lifter);
    prv_draw_line(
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

static void prv_click_config_provider(void *context) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 150, prv_on_up_click);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 150, prv_on_down_click);
}

void session_window_reload(Window *window) {
  SessionWindow *session_window = window_get_user_data(window);
  if (session_window->fixed_layer == NULL) {
    return;
  }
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
  layer_set_frame(
    scroll_layer_get_layer(scroll_layer),
    GRect(0, heads_height, bounds.size.w, bounds.size.h - heads_height - FOOTER_HEIGHT)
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

  // session_window_reload gives the scroll layer and its exercises their
  // frames, which depend on the session.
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

  session_window_reload(window);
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
