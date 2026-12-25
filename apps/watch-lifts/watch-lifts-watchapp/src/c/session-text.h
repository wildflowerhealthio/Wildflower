#pragma once

#include "session.h"

// The session as the watch words it, kept free of pebble.h so
// test/session-text.test.ts builds and runs it on the host. Every size fits
// the longest text its function writes, NUL included, for any load a Load
// holds, not only those within the session's cap.

// A load in the session's unit, without the unit: "60", "102.5".
#define SESSION_TEXT_LOAD_SIZE sizeof("32767.5")
void session_text_format_load(char text[SESSION_TEXT_LOAD_SIZE], Load load);

// A weight in quarters of the session's unit, without the unit: "45", "1.25".
#define SESSION_TEXT_QUARTERS_SIZE sizeof("16383.75")
void session_text_format_quarters(char text[SESSION_TEXT_QUARTERS_SIZE], uint16_t quarters);

// The session's lifters, as the title: "Ruth", "Ruth and Chloe".
#define SESSION_TEXT_LIFTERS_SIZE (2 * (SESSION_LIFTER_NAME_SIZE - 1) + sizeof(" and "))
void session_text_format_lifters(char text[SESSION_TEXT_LIFTERS_SIZE], const Session *session);

// The session's unit and bar: "lb, 45 bar", "kg, 20 bar".
#define SESSION_TEXT_UNIT_AND_BAR_SIZE (sizeof("kg,  bar") + SESSION_TEXT_LOAD_SIZE)
void session_text_format_unit_and_bar(
  char text[SESSION_TEXT_UNIT_AND_BAR_SIZE],
  const Session *session
);

// The sets x reps every lifter with sets at the exercise is asked for, "5x5",
// or nothing when they are asked for different ones.
#define SESSION_TEXT_SETS_AND_REPS_SIZE sizeof("8x99")
void session_text_format_shared_sets_and_reps(
  char text[SESSION_TEXT_SETS_AND_REPS_SIZE],
  const Session *session,
  uint8_t exercise
);

// What lifter is asked for at the exercise: the load, "60"; with the sets x
// reps after it where session_text_format_shared_sets_and_reps writes none,
// "85 1x5"; and "-" where the lifter's planned workout lacks the exercise.
#define SESSION_TEXT_PLANNED_SIZE (SESSION_TEXT_LOAD_SIZE + SESSION_TEXT_SETS_AND_REPS_SIZE)
void session_text_format_planned(
  char text[SESSION_TEXT_PLANNED_SIZE],
  const Session *session,
  uint8_t exercise,
  uint8_t lifter
);

// What goes on each end of the bar for load: "7.5/side", "0/side" for the
// bar alone, and "less than the bar" for a load lighter than the bar.
#define SESSION_TEXT_PER_SIDE_SIZE sizeof("less than the bar")
void session_text_format_per_side(
  char text[SESSION_TEXT_PER_SIDE_SIZE],
  const Session *session,
  Load load
);

// Which exercises of how many a list shows when it can't show them all,
// counting from 1: "1-3 of 5" for first 0 and shown_count 3. Nothing when it
// shows them all.
#define SESSION_TEXT_EXERCISES_SHOWN_SIZE sizeof("1-6 of 6")
void session_text_format_exercises_shown(
  char text[SESSION_TEXT_EXERCISES_SHOWN_SIZE],
  uint8_t first,
  uint8_t shown_count,
  uint8_t exercise_count
);
