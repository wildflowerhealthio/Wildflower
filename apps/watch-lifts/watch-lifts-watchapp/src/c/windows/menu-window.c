#include <pebble.h>

#include "menu-window.h"
#include "finish-window.h"
#include "phase-window.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"
#include "../workouts-text.h"

// A row of one line, and what each line under it adds: "Take back" has the
// entry under it, and under that the exercise it is at when that is not the
// one under way.
#define ROW_HEIGHT 28
#define LINE_UNDER_ROW_HEIGHT 17

typedef enum {
  MenuRowTakeBack,
  MenuRowSitOut,
  MenuRowFinish,
} MenuRowKind;

typedef struct {
  MenuRowKind kind;
  // Only meaningful for MenuRowSitOut.
  uint8_t lifter;
} MenuRow;

// Take back, each lifter sitting out, and finish.
#define MAX_MENU_ROWS (2 + SESSION_MAX_LIFTERS)

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct MenuWindow {
  Window *window;
  TitleLayer *title_layer;
  MenuLayer *menu_layer;
  StatsBarLayer *stats_bar_layer;
  // The rows, fixed when the window is pushed: the menu closes on any change
  // to the workouts.
  MenuRow rows[MAX_MENU_ROWS];
  uint8_t row_count;
  // Whether there is an exercise under way, and then which.
  bool has_turn;
  Turn turn;
  // Only meaningful when the first row is MenuRowTakeBack.
  Entry last_entry;
} MenuWindow;

static void prv_add_row(MenuWindow *menu_window, MenuRowKind kind, uint8_t lifter) {
  menu_window->rows[menu_window->row_count++] = (MenuRow){ .kind = kind, .lifter = lifter };
}

static void prv_fill_rows(MenuWindow *menu_window) {
  menu_window->has_turn = workouts_turn(&s_session, &s_workouts, &menu_window->turn);
  if (workouts_last_entry(&s_session, &s_workouts, &menu_window->last_entry)) {
    prv_add_row(menu_window, MenuRowTakeBack, 0);
  }
  for (uint8_t lifter = 0; menu_window->has_turn && lifter < s_session.lifter_count; lifter++) {
    LifterStanding standing =
      workouts_lifter_standing(&s_session, &s_workouts, menu_window->turn.exercise, lifter);
    if (standing == LifterHasSetsLeft) {
      prv_add_row(menu_window, MenuRowSitOut, lifter);
    }
  }
  prv_add_row(menu_window, MenuRowFinish, 0);
}

// Whether the entry to take back is at another exercise than the one under
// way, so the row says which.
static bool prv_last_entry_is_elsewhere(const MenuWindow *menu_window) {
  return !menu_window->has_turn || menu_window->last_entry.exercise != menu_window->turn.exercise;
}

static uint16_t prv_get_num_rows(MenuLayer *menu_layer, uint16_t section_index, void *context) {
  MenuWindow *menu_window = context;
  return menu_window->row_count;
}

static int16_t prv_get_cell_height(MenuLayer *menu_layer, MenuIndex *cell_index, void *context) {
  MenuWindow *menu_window = context;
  if (menu_window->rows[cell_index->row].kind != MenuRowTakeBack) {
    return ROW_HEIGHT;
  }
  return ROW_HEIGHT + (prv_last_entry_is_elsewhere(menu_window) ? 2 : 1) * LINE_UNDER_ROW_HEIGHT;
}

static int16_t prv_get_separator_height(
  MenuLayer *menu_layer,
  MenuIndex *cell_index,
  void *context
) {
  return 0;
}

static void prv_draw_row(
  GContext *ctx,
  const Layer *cell_layer,
  MenuIndex *cell_index,
  void *context
) {
  MenuWindow *menu_window = context;
  const MenuRow *row = &menu_window->rows[cell_index->row];
  GRect bounds = layer_get_bounds(cell_layer);
  bool highlighted = menu_cell_layer_is_highlighted(cell_layer);
  GColor color = highlighted ? TURN_TEXT_COLOR : GColorBlack;
  if (!highlighted && cell_index->row > 0) {
    graphics_context_set_fill_color(ctx, RULE_COLOR);
    graphics_fill_rect(ctx, GRect(0, 0, bounds.size.w, 1), 0, GCornerNone);
  }
  GRect line = GRect(side_margin, 6, bounds.size.w - 2 * side_margin, 0);

  char sits_out[WORKOUTS_TEXT_SITS_OUT_SIZE];
  const char *words = "Finish workout";
  if (row->kind == MenuRowTakeBack) {
    words = "Take back";
  } else if (row->kind == MenuRowSitOut) {
    workouts_text_format_sits_out(sits_out, &s_session, row->lifter);
    words = sits_out;
  }
  text_line_draw(ctx, words, FONT_KEY_GOTHIC_24_BOLD, line, GTextAlignmentLeft, color);
  if (row->kind != MenuRowTakeBack) {
    return;
  }

  GRect line_under =
    GRect(line.origin.x + side_margin, ROW_HEIGHT - 1, line.size.w - side_margin, 0);
  char entry[WORKOUTS_TEXT_ENTRY_SIZE];
  workouts_text_format_entry(entry, &s_session, &menu_window->last_entry);
  text_line_draw(ctx, entry, FONT_KEY_GOTHIC_18, line_under, GTextAlignmentLeft, color);
  if (prv_last_entry_is_elsewhere(menu_window)) {
    line_under.origin.y += LINE_UNDER_ROW_HEIGHT;
    char at_exercise[WORKOUTS_TEXT_AT_EXERCISE_SIZE];
    workouts_text_format_at_exercise(at_exercise, &s_session, menu_window->last_entry.exercise);
    text_line_draw(ctx, at_exercise, FONT_KEY_GOTHIC_18, line_under, GTextAlignmentLeft, color);
  }
}

// Does the row and closes the menu.
static void prv_on_select(MenuLayer *menu_layer, MenuIndex *cell_index, void *context) {
  MenuWindow *menu_window = context;
  if (phase_window_show_if_timed_out()) {
    return;
  }
  MenuRow row = menu_window->rows[cell_index->row];
  if (row.kind == MenuRowTakeBack) {
    state_take_back_last_entry((uint32_t)time(NULL));
  } else if (row.kind == MenuRowSitOut) {
    state_sit_out(row.lifter, (uint32_t)time(NULL));
  }
  // The workouts change before the menu goes, so the exercise window under
  // it appears with them changed.
  window_stack_remove(menu_window->window, false);
  // The finish window is asked for, or a lifter sitting out has left no set.
  Turn turn;
  if (
    row.kind == MenuRowFinish ||
    (row.kind == MenuRowSitOut && !workouts_turn(&s_session, &s_workouts, &turn))
  ) {
    finish_window_push();
  }
}

static void prv_window_load(Window *window) {
  MenuWindow *menu_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  menu_window->title_layer = title_layer_create(
    GRect(0, 0, bounds.size.w, title_bar_height),
    menu_window->has_turn ? s_session.exercises[menu_window->turn.exercise].name : "Workout"
  );
  layer_add_child(root_layer, title_layer_get_layer(menu_window->title_layer));

  menu_window->menu_layer = menu_layer_create(
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - (title_bar_height + stats_bar_height))
  );
  menu_layer_set_callbacks(
    menu_window->menu_layer,
    menu_window,
    (MenuLayerCallbacks){
      .get_num_rows = prv_get_num_rows,
      .get_cell_height = prv_get_cell_height,
      .get_separator_height = prv_get_separator_height,
      .draw_row = prv_draw_row,
      .select_click = prv_on_select,
    }
  );
  menu_layer_set_normal_colors(menu_window->menu_layer, GColorWhite, GColorBlack);
  menu_layer_set_highlight_colors(menu_window->menu_layer, TURN_FILL_COLOR, TURN_TEXT_COLOR);
  menu_layer_set_click_config_onto_window(menu_window->menu_layer, window);
  layer_add_child(root_layer, menu_layer_get_layer(menu_window->menu_layer));

  menu_window->stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root_layer, stats_bar_layer_get_layer(menu_window->stats_bar_layer));
}

static void prv_window_unload(Window *window) {
  MenuWindow *menu_window = window_get_user_data(window);
  stats_bar_layer_destroy(menu_window->stats_bar_layer);
  menu_layer_destroy(menu_window->menu_layer);
  title_layer_destroy(menu_window->title_layer);
  free(menu_window);
  window_destroy(window);
}

Window *menu_window_push(void) {
  MenuWindow *menu_window = malloc(sizeof(MenuWindow));
  // The layers are created when the window loads.
  *menu_window = (MenuWindow){ 0 };
  Window *window = window_create();
  menu_window->window = window;
  prv_fill_rows(menu_window);
  window_set_user_data(window, menu_window);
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
