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

// Text, and the font to set it in.
typedef struct {
  const char *text;
  const char *font_key;
} SetText;

// Draws the first of settings that fits line's width, or the last when none
// does, as text_line_draw. Whichever it is stands on the baseline the first
// one would.
void text_line_draw_first_fitting(
  GContext *ctx,
  const SetText settings[],
  size_t setting_count,
  GRect line,
  GTextAlignment alignment,
  GColor color
);

// Two texts on one line, the first at its left and the second at its right.
typedef struct {
  SetText left;
  SetText right;
} SetPair;

// Draws the first of pairs that fits line's width with a gap between its two,
// on one baseline. When none does it is the last, with the left text cut: what
// is at the right is always whole.
void text_line_draw_first_fitting_pair(
  GContext *ctx,
  const SetPair pairs[],
  size_t pair_count,
  GRect line,
  GColor left_color,
  GColor right_color
);

// The line of area whose capitals start cap_top under its top, within the side
// margins.
GRect text_line_in(GRect area, int cap_top);

// How wide text is on one line, however long.
int text_line_width(const char *text, const char *font_key);

// How tall font_key's capitals are.
int text_line_cap_height(const char *font_key);
