#include <pebble.h>

#include "text-line.h"
#include "../ui-constants.h"

// The least there is between two texts on one line.
#define GAP_BETWEEN_PAIR 4

typedef struct {
  const char *font_key;
  // How far below the top of its box the font's capitals start.
  int cap_top_offset;
  int cap_height;
  // A box one line tall, descenders included.
  int box_height;
} FontMetrics;

// The fonts the app draws lines in.
static const FontMetrics s_font_metrics[] = {
  { FONT_KEY_GOTHIC_14_BOLD, 5, 9, 22 },
  { FONT_KEY_GOTHIC_18, 7, 11, 26 },
  { FONT_KEY_GOTHIC_18_BOLD, 7, 11, 26 },
  { FONT_KEY_GOTHIC_24, 10, 14, 32 },
  { FONT_KEY_GOTHIC_24_BOLD, 10, 14, 32 },
  { FONT_KEY_GOTHIC_28_BOLD, 10, 18, 36 },
  { FONT_KEY_BITHAM_30_BLACK, 9, 21, 38 },
  { FONT_KEY_BITHAM_42_BOLD, 13, 29, 52 },
  // Digits and a colon only.
  { FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, 8, 18, 32 },
  { FONT_KEY_LECO_32_BOLD_NUMBERS, 10, 22, 40 },
};

static const FontMetrics *prv_metrics(const char *font_key) {
  for (size_t i = 0; i < ARRAY_LENGTH(s_font_metrics); i++) {
    if (strcmp(s_font_metrics[i].font_key, font_key) == 0) {
      return &s_font_metrics[i];
    }
  }
  // Another font is drawn as Gothic 18 is placed.
  return &s_font_metrics[1];
}

void text_line_draw(
  GContext *ctx,
  const char *text,
  const char *font_key,
  GRect line,
  GTextAlignment alignment,
  GColor color
) {
  const FontMetrics *metrics = prv_metrics(font_key);
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(
    ctx,
    text,
    fonts_get_system_font(font_key),
    GRect(line.origin.x, line.origin.y - metrics->cap_top_offset, line.size.w, metrics->box_height),
    GTextOverflowModeTrailingEllipsis,
    alignment,
    NULL
  );
}

void text_line_draw_first_fitting(
  GContext *ctx,
  const SetText settings[],
  size_t setting_count,
  GRect line,
  GTextAlignment alignment,
  GColor color
) {
  const SetText *setting = settings;
  while (setting < &settings[setting_count - 1] &&
         text_line_width(setting->text, setting->font_key) > line.size.w) {
    setting++;
  }
  line.origin.y +=
    text_line_cap_height(settings[0].font_key) - text_line_cap_height(setting->font_key);
  text_line_draw(ctx, setting->text, setting->font_key, line, alignment, color);
}

void text_line_draw_first_fitting_pair(
  GContext *ctx,
  const SetPair pairs[],
  size_t pair_count,
  GRect line,
  GColor left_color,
  GColor right_color
) {
  const SetPair *pair = pairs;
  int right_width = text_line_width(pair->right.text, pair->right.font_key);
  while (pair < &pairs[pair_count - 1] &&
         text_line_width(pair->left.text, pair->left.font_key) + GAP_BETWEEN_PAIR + right_width >
           line.size.w) {
    pair++;
    right_width = text_line_width(pair->right.text, pair->right.font_key);
  }
  int baseline = line.origin.y + text_line_cap_height(pairs[0].left.font_key);
  GRect right_line = line;
  right_line.origin.y = baseline - text_line_cap_height(pair->right.font_key);
  text_line_draw(
    ctx,
    pair->right.text,
    pair->right.font_key,
    right_line,
    GTextAlignmentRight,
    right_color
  );
  GRect left_line = line;
  left_line.origin.y = baseline - text_line_cap_height(pair->left.font_key);
  left_line.size.w -= right_width + GAP_BETWEEN_PAIR;
  text_line_draw(
    ctx,
    pair->left.text,
    pair->left.font_key,
    left_line,
    GTextAlignmentLeft,
    left_color
  );
}

GRect text_line_in(GRect area, int cap_top) {
  return GRect(
    area.origin.x + SIDE_MARGIN,
    area.origin.y + cap_top,
    area.size.w - 2 * SIDE_MARGIN,
    0
  );
}

int text_line_width(const char *text, const char *font_key) {
  return graphics_text_layout_get_content_size(
           text,
           fonts_get_system_font(font_key),
           GRect(0, 0, 1000, 100),
           GTextOverflowModeWordWrap,
           GTextAlignmentLeft
  )
    .w;
}

int text_line_cap_height(const char *font_key) {
  return prv_metrics(font_key)->cap_height;
}
