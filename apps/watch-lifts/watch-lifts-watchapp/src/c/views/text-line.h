#pragma once

#include <pebble.h>

// One line of text in a system font, placed by the top of its capitals: the
// fonts' glyphs sit some way below the top of the box they are drawn in, a
// different way for each font.

// Draws text with the top of its capitals at line's top, within line's left
// and width. One line only: text too long for the width ends in an ellipsis.
// line's height is not used.
void text_line_draw(
  GContext *ctx,
  const char *text,
  const char *font_key,
  GRect line,
  GTextAlignment alignment,
  GColor color
);

// How wide text is on one line, however long.
int text_line_width(const char *text, const char *font_key);

// How tall font_key's capitals are.
int text_line_cap_height(const char *font_key);
