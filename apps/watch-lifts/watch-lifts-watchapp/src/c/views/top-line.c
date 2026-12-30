#include <pebble.h>

#include "top-line.h"
#include "text-line.h"
#include "time-of-day.h"
#include "../ui-constants.h"
#include "../workouts-text.h"

#define CAP_TOP 5
#define LINE_FONT FONT_KEY_GOTHIC_24_BOLD
#define HEART_WIDTH 17
#define GAP_AFTER_HEART 5
// The least there is before the heart.
#define GAP_BEFORE_HEART 5
// Between the time and the mark after it.
#define GAP_BEFORE_MARK 6
#define MARK_RADIUS 5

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
  graphics_fill_circle(ctx, GPoint(middle - 4, 10), 4);
  graphics_fill_circle(ctx, GPoint(middle + 4, 10), 4);
  for (int row = 0; row <= 8; row++) {
    graphics_fill_rect(ctx, GRect(middle - 8 + row, 12 + row, 17 - 2 * row, 1), 0, GCornerNone);
  }
}

// The setting that draws first of settings within width.
static const SetText *prv_first_fitting(const SetText settings[], size_t count, int width) {
  const SetText *setting = settings;
  while (setting < &settings[count - 1] &&
         text_line_width(setting->text, setting->font_key) > width) {
    setting++;
  }
  return setting;
}

// Draws rest from line's left, smaller and then without its word where line has
// no room, and returns how wide it is.
static int prv_draw_rest(GContext *ctx, GRect line, const Rest *rest, uint32_t now) {
  char rest_text[WORKOUTS_TEXT_REST_SIZE];
  workouts_text_format_rest_in_short(rest_text, rest, now);
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, rest_seconds_rested(rest, now));
  const SetText settings[] = {
    { rest_text, LINE_FONT },
    { rest_text, FONT_KEY_GOTHIC_18_BOLD },
    { duration, FONT_KEY_GOTHIC_18_BOLD },
  };
  const SetText *setting = prv_first_fitting(settings, ARRAY_LENGTH(settings), line.size.w);
  line.origin.y += text_line_cap_height(LINE_FONT) - text_line_cap_height(setting->font_key);
  text_line_draw(ctx, setting->text, setting->font_key, line, GTextAlignmentLeft, GColorBlack);
  return text_line_width(setting->text, setting->font_key);
}

static int prv_draw_time(GContext *ctx, GRect line, uint32_t now) {
  char time_text[TIME_OF_DAY_SIZE];
  time_of_day_format(time_text, now);
  text_line_draw(ctx, time_text, LINE_FONT, line, GTextAlignmentLeft, GColorBlack);
  return text_line_width(time_text, LINE_FONT);
}

static int prv_draw_warm_up(GContext *ctx, GRect line, const char *warm_up) {
  const SetText settings[] = {
    { warm_up, LINE_FONT },
    { warm_up, FONT_KEY_GOTHIC_18_BOLD },
  };
  const SetText *setting = prv_first_fitting(settings, ARRAY_LENGTH(settings), line.size.w);
  line.origin.y += text_line_cap_height(LINE_FONT) - text_line_cap_height(setting->font_key);
  text_line_draw(ctx, setting->text, setting->font_key, line, GTextAlignmentLeft, GColorBlack);
  return text_line_width(setting->text, setting->font_key);
}

void top_line_draw(
  GContext *ctx,
  int width,
  const Rest *rest,
  const char *warm_up,
  bool has_new_plan,
  uint32_t now
) {
  GRect area = GRect(0, 0, width, LOG_TOP_LINE_HEIGHT);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, area, 0, GCornerNone);
  GRect line = text_line_in(area, CAP_TOP);
  char heart_rate[HEART_RATE_SIZE];
  prv_format_heart_rate(heart_rate);
  text_line_draw(ctx, heart_rate, LINE_FONT, line, GTextAlignmentRight, GColorBlack);
  int heart_left = line.origin.x + line.size.w - text_line_width(heart_rate, LINE_FONT) -
    GAP_AFTER_HEART - HEART_WIDTH;
  prv_draw_heart(ctx, heart_left);
  int mark_width = has_new_plan ? GAP_BEFORE_MARK + 2 * MARK_RADIUS : 0;
  line.size.w = heart_left - GAP_BEFORE_HEART - mark_width - line.origin.x;
  int left_width;
  if (warm_up != NULL) {
    left_width = prv_draw_warm_up(ctx, line, warm_up);
  } else {
    left_width = rest != NULL ? prv_draw_rest(ctx, line, rest, now) : prv_draw_time(ctx, line, now);
  }
  if (has_new_plan) {
    graphics_context_set_fill_color(ctx, NEW_PLAN_COLOR);
    graphics_fill_circle(
      ctx,
      GPoint(line.origin.x + left_width + GAP_BEFORE_MARK + MARK_RADIUS, 12),
      MARK_RADIUS
    );
  }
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
