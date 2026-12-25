#include <pebble.h>

#include "top-line.h"
#include "text-line.h"
#include "time-of-day.h"
#include "../ui-constants.h"

#define CAP_TOP 7
#define HEART_WIDTH 13
#define GAP_AFTER_HEART 6

// Assumed available until main hears otherwise, since the first window is
// drawn before main subscribes.
static bool s_heart_rate_available = true;

// "128", "..." while there is no reading, and "Error".
#define HEART_RATE_SIZE sizeof("-2147483648")
static void prv_format_heart_rate(char text[HEART_RATE_SIZE]) {
  int bpm = (int)health_service_peek_current_value(HealthMetricHeartRateRawBPM);
  if (!s_heart_rate_available) {
    snprintf(text, HEART_RATE_SIZE, "Error");
  } else if (bpm <= 0) {
    snprintf(text, HEART_RATE_SIZE, "...");
  } else {
    snprintf(text, HEART_RATE_SIZE, "%d", bpm);
  }
}

// A heart whose left edge is at left: two circles over a triangle.
static void prv_draw_heart(GContext *ctx, int left) {
  int middle = left + HEART_WIDTH / 2;
  graphics_context_set_fill_color(ctx, GColorRed);
  graphics_fill_circle(ctx, GPoint(middle - 3, 9), 3);
  graphics_fill_circle(ctx, GPoint(middle + 3, 9), 3);
  for (int row = 0; row <= 6; row++) {
    graphics_fill_rect(ctx, GRect(middle - 6 + row, 11 + row, 13 - 2 * row, 1), 0, GCornerNone);
  }
}

void top_line_draw(GContext *ctx, int width, const char *rest) {
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, 0, width, TOP_LINE_HEIGHT), 0, GCornerNone);
  GRect line = GRect(SIDE_MARGIN, CAP_TOP, width - 2 * SIDE_MARGIN, 0);
  char now_text[TIME_OF_DAY_SIZE];
  time_of_day_format(now_text, (uint32_t)time(NULL));
  text_line_draw(ctx, now_text, FONT_KEY_GOTHIC_18_BOLD, line, GTextAlignmentLeft, GColorBlack);
  if (rest != NULL) {
    text_line_draw(ctx, rest, FONT_KEY_GOTHIC_18_BOLD, line, GTextAlignmentRight, GColorBlack);
    return;
  }
  char heart_rate[HEART_RATE_SIZE];
  prv_format_heart_rate(heart_rate);
  text_line_draw(ctx, heart_rate, FONT_KEY_GOTHIC_18, line, GTextAlignmentRight, GColorBlack);
  int heart_rate_left =
    line.origin.x + line.size.w - text_line_width(heart_rate, FONT_KEY_GOTHIC_18);
  prv_draw_heart(ctx, heart_rate_left - GAP_AFTER_HEART - HEART_WIDTH);
}

void top_line_set_heart_rate_available(bool available) {
  s_heart_rate_available = available;
}

void top_line_refresh(void) {
  Window *window = window_stack_get_top_window();
  if (window != NULL) {
    layer_mark_dirty(window_get_root_layer(window));
  }
}
