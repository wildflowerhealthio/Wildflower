#include <pebble.h>

#include "no-session-window.h"
#include "../ui-constants.h"
#include "../views/text-line.h"
#include "../views/top-line.h"

static void prv_update_layer(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  top_line_draw(ctx, bounds.size.w, NULL);
  GRect line = GRect(SIDE_MARGIN, TOP_LINE_HEIGHT + 21, bounds.size.w - 2 * SIDE_MARGIN, 0);
  text_line_draw(
    ctx,
    "No session yet.",
    FONT_KEY_GOTHIC_24_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
  int words_top = line.origin.y + 18;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    "Open WatchLifts' settings on the phone and send today's session.",
    fonts_get_system_font(FONT_KEY_GOTHIC_24),
    GRect(line.origin.x, words_top, line.size.w, bounds.size.h - words_top),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_window_load(Window *window) {
  Layer *root_layer = window_get_root_layer(window);
  Layer *layer = layer_create(layer_get_bounds(root_layer));
  layer_set_update_proc(layer, prv_update_layer);
  layer_add_child(root_layer, layer);
  window_set_user_data(window, layer);
}

static void prv_window_unload(Window *window) {
  layer_destroy(window_get_user_data(window));
  window_destroy(window);
}

Window *no_session_window_push(void) {
  Window *window = window_create();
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
