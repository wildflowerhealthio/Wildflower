#include <pebble.h>

#include "set-load.h"
#include "text-line.h"
#include "../bar-loading.h"
#include "../session-text.h"
#include "../workouts-text.h"

// Between a load and its unit, where they are set apart.
#define GAP_AFTER_LOAD 6

void set_load_draw_plates(GContext *ctx, GRect line, const Session *session, Load load) {
  BarLoading loading = bar_loading_make(session, load);
  char in_full[WORKOUTS_TEXT_BAR_LOADING_SIZE];
  workouts_text_format_bar_loading(in_full, &loading, BarLoadingInFull);
  char in_short[WORKOUTS_TEXT_BAR_LOADING_SIZE];
  workouts_text_format_bar_loading(in_short, &loading, BarLoadingInShort);
  char per_side[SESSION_TEXT_PER_SIDE_SIZE];
  session_text_format_per_side(per_side, session, load);
  const SetText settings[] = {
    { in_full, FONT_KEY_GOTHIC_18 },
    { in_short, FONT_KEY_GOTHIC_18 },
    { in_short, FONT_KEY_GOTHIC_14_BOLD },
    { per_side, FONT_KEY_GOTHIC_18 },
  };
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}

void set_load_draw_large(
  GContext *ctx,
  GRect line,
  const Session *session,
  const PlannedExercise *planned
) {
  char load_and_reps[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  workouts_text_format_load_and_reps(load_and_reps, session, planned->load, planned->reps);
  if (text_line_width(load_and_reps, FONT_KEY_BITHAM_30_BLACK) <= line.size.w) {
    text_line_draw(
      ctx,
      load_and_reps,
      FONT_KEY_BITHAM_30_BLACK,
      line,
      GTextAlignmentLeft,
      GColorBlack
    );
    return;
  }
  char load[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(load, planned->load);
  text_line_draw(ctx, load, FONT_KEY_BITHAM_30_BLACK, line, GTextAlignmentLeft, GColorBlack);

  const char *unit_and_reps = &load_and_reps[strlen(load) + 1];
  const SetText settings[] = {
    { unit_and_reps, FONT_KEY_GOTHIC_28_BOLD },
    { unit_and_reps, FONT_KEY_GOTHIC_24_BOLD },
    { unit_and_reps, FONT_KEY_GOTHIC_18_BOLD },
  };
  int load_width = text_line_width(load, FONT_KEY_BITHAM_30_BLACK) + GAP_AFTER_LOAD;
  line.origin.x += load_width;
  line.size.w -= load_width;
  line.origin.y +=
    text_line_cap_height(FONT_KEY_BITHAM_30_BLACK) - text_line_cap_height(FONT_KEY_GOTHIC_28_BOLD);
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}
