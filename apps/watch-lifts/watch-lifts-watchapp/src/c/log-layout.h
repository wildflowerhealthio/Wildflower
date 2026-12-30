#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "log-view.h"
#include "session.h"
#include "workout-log.h"

// Where everything in the log is on the screen, and where it is on the way
// there. In pixels, but no pebble.h: the host tests drive it
// (test/log-layout.test.ts).

#define LOG_SCREEN_HEIGHT 228
// The line at the top of the screen, which the log slides under.
#define LOG_TOP_LINE_HEIGHT 25
// The top of the log's first line, before it is slid up.
#define LOG_VIEW_TOP (LOG_TOP_LINE_HEIGHT + 2)

#define LOG_LINE_HEIGHT 25
// One exercise of the plan, open.
#define LOG_PLAN_EXERCISE_HEIGHT 48
// A set entered, with the cursor on it and with its reps being changed.
#define LOG_SET_LINE_HEIGHT 78
#define LOG_CHANGED_SET_LINE_HEIGHT 92
// A sit-out, and who has the watch on, being changed.
#define LOG_CHANGED_SIT_OUT_HEIGHT 66
#define LOG_CHANGED_WEARER_HEIGHT (LOG_LINE_HEIGHT + 2 * LOG_CHOICE_HEIGHT)

// What the end of the log asks, over its choices.
#define LOG_TITLE_HEIGHT 24
// A choice on one line beside others, one in larger type, an exercise with its
// loads, and a set with the cursor on it.
#define LOG_ROW_HEIGHT 28
#define LOG_CHOICE_HEIGHT 30
#define LOG_EXERCISE_HEIGHT 49
#define LOG_SET_CARD_HEIGHT 96
// SKETCH (#1936). A warm-up with the cursor on it, as a choice and as a line.
#define LOG_WARM_UP_CARD_HEIGHT 74
#define LOG_WARM_UP_LINE_HEIGHT 56

// The set under way, and under it the other lifter's row.
#define LOG_SET_UNDER_WAY_HEIGHT 116
// What is read where there is nothing to choose.
#define LOG_WAITING_HEIGHT 130
#define LOG_FINISHED_LIFTER_HEIGHT 26
#define LOG_SENDING_WORDS_HEIGHT 54
#define LOG_ON_PHONE_WORDS_HEIGHT 74

// Every line of the log, what the end has over its choices, and the choices.
#define LOG_LAYOUT_MAX_ITEMS (WORKOUT_LOG_MAX_LINES + 1 + WORKOUT_LOG_MAX_CHOICES)

typedef struct {
  uint16_t item_count;
  // From the top of the screen to the top of the first item, below 0 once the
  // log is slid up.
  int16_t offset;
  // The band of colour behind what the cursor is on.
  int16_t highlight_top;
  int16_t highlight_height;
  int16_t heights[LOG_LAYOUT_MAX_ITEMS];
} LogLayout;

// The item the end has over its choices.
uint16_t log_layout_item_of_end(const WorkoutLog *log);

// Where everything belongs. The cursor's item is on the screen, with the last
// lines before it where there is room. ChoiceNewPlan, which appears unasked,
// changes nothing of where the others are, unless the cursor is on it.
void log_layout_make(const Session *session, const LogView *view, LogLayout *layout);

// How far down the middle of what Select does is.
int16_t log_layout_select_middle(const LogView *view, const LogLayout *layout);

// The exercise whose heading stays under the top line, over its sets, while the
// heading itself has slid under it. Returns false when none does.
bool log_layout_pinned_exercise(const LogView *view, const LogLayout *layout, uint8_t *exercise);

// Sizes, places and the highlight all go together from where they are on the
// screen to where they belong: there in half of LOG_MOVE_MS, up to
// LOG_MOVE_PAST_BY past it, and still at its end. The watch's own lists have
// the highlight on the next row after 100 ms and settle it after (PebbleOS
// menu_layer.c); 7 frames is their time on a round watch.
#define LOG_MOVE_MS (7 * 33)
#define LOG_MOVE_PAST_BY 4

// How far below its place something new under the log starts.
#define LOG_RISE_FROM 40

// Where a layout starts from when it is new, for the way to it.
void log_layout_below(const LogLayout *to, LogLayout *from);

// Where everything is elapsed_ms into the way between two layouts of as many
// items.
void log_layout_on_the_way(
  const LogLayout *from,
  const LogLayout *to,
  uint32_t elapsed_ms,
  LogLayout *shown
);
