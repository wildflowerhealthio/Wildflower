#include <pebble.h>

#include "text-line.h"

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
  { FONT_KEY_GOTHIC_14_BOLD, 4, 10, 22 },  { FONT_KEY_GOTHIC_18, 5, 13, 26 },
  { FONT_KEY_GOTHIC_18_BOLD, 5, 13, 26 },  { FONT_KEY_GOTHIC_24, 7, 17, 30 },
  { FONT_KEY_GOTHIC_24_BOLD, 7, 17, 30 },  { FONT_KEY_GOTHIC_28_BOLD, 9, 19, 34 },
  { FONT_KEY_BITHAM_30_BLACK, 5, 21, 36 }, { FONT_KEY_BITHAM_42_BOLD, 9, 30, 50 },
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
