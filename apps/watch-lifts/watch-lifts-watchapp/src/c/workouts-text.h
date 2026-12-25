#pragma once

#include "bar-loading.h"
#include "rest.h"
#include "session-text.h"
#include "session.h"
#include "workouts.h"

// The workouts as the watch words them while sets are entered, kept free of
// pebble.h so test/workouts-text.test.ts builds and runs it on the host.
// Every size fits the longest text its function writes, NUL included, for
// any session session-wire.h decodes.

// Which set of how many a turn is, counting from 1: "set 3/5".
#define WORKOUTS_TEXT_SET_SIZE sizeof("set 8/8")
void workouts_text_format_set(char text[WORKOUTS_TEXT_SET_SIZE], uint8_t set, uint8_t sets);

// A load with the session's unit: "60 lb", "42.5 kg".
#define WORKOUTS_TEXT_LOAD_SIZE (SESSION_TEXT_LOAD_SIZE + sizeof(" lb") - 1)
void workouts_text_format_load(
  char text[WORKOUTS_TEXT_LOAD_SIZE],
  const Session *session,
  Load load
);

// The reps of a set, after its load: "x 5".
#define WORKOUTS_TEXT_REPS_SIZE sizeof("x 99")
void workouts_text_format_reps(char text[WORKOUTS_TEXT_REPS_SIZE], uint8_t reps);

// A set to load and lift: "60 lb x 5".
#define WORKOUTS_TEXT_LOAD_AND_REPS_SIZE (WORKOUTS_TEXT_LOAD_SIZE + WORKOUTS_TEXT_REPS_SIZE)
void workouts_text_format_load_and_reps(
  char text[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE],
  const Session *session,
  Load load,
  uint8_t reps
);

// Which plates go on each side of the bar, heaviest first, and of two or more
// of a weight how many: "2x45+5 a side". For the bar alone, "empty bar"; for a
// load lighter than it, "less than the bar". Where the plates can't make the
// load, what each side still lacks comes after them: "45+5 a side, 1.25
// short", "empty bar, 1.25 short".
typedef enum {
  BarLoadingInFull,
  // For a narrow line: "2x45+5", "empty bar", "below the bar", "45+5, 1.25
  // short", "bar, 1.25 short".
  BarLoadingInShort,
} BarLoadingLength;
#define WORKOUTS_TEXT_BAR_LOADING_SIZE \
  (BAR_LOADING_MAX_PLATE_WEIGHTS * sizeof("10x1.25+") + sizeof(" a side,  short") + \
   SESSION_TEXT_QUARTERS_SIZE)
void workouts_text_format_bar_loading(
  char text[WORKOUTS_TEXT_BAR_LOADING_SIZE],
  const BarLoading *loading,
  BarLoadingLength length
);

// The reps about to be entered for a short set, against the reps asked for:
// "4 of 5 reps".
#define WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE sizeof("98 of 99 reps")
void workouts_text_format_reps_of_asked_for(
  char text[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE],
  uint8_t reps,
  uint8_t reps_asked_for
);

// How far a lifter's last set at the exercise fell short of the reps asked
// for: "last set 1 short".
#define WORKOUTS_TEXT_LAST_SET_SHORT_SIZE sizeof("last set 99 short")
void workouts_text_format_last_set_short(
  char text[WORKOUTS_TEXT_LAST_SET_SHORT_SIZE],
  uint8_t reps_short
);

// How long the lifter whose turn it is has rested at now, in minutes and
// seconds, counting on once rested enough: "rest 1:42", "rested 3:00".
#define WORKOUTS_TEXT_REST_SIZE sizeof("rested 999:59")
void workouts_text_format_rest(char text[WORKOUTS_TEXT_REST_SIZE], const Rest *rest, uint32_t now);

// What a lifter sitting out entered before: "2 of 5 sets entered".
#define WORKOUTS_TEXT_SETS_ENTERED_SIZE sizeof("8 of 8 sets entered")
void workouts_text_format_sets_entered(
  char text[WORKOUTS_TEXT_SETS_ENTERED_SIZE],
  uint8_t entered_set_count,
  uint8_t sets
);

// What lifter loads at exercise, for a lifter with no set left at the one
// under way. The load comes first, so a long name is what an ellipsis cuts:
// "next: 55 lb Bench Press".
#define WORKOUTS_TEXT_NEXT_EXERCISE_SIZE \
  (sizeof("next: ") + WORKOUTS_TEXT_LOAD_SIZE + SESSION_EXERCISE_NAME_SIZE)
void workouts_text_format_next_exercise(
  char text[WORKOUTS_TEXT_NEXT_EXERCISE_SIZE],
  const Session *session,
  uint8_t exercise,
  uint8_t lifter
);

// An entry as the menu names it before taking it back: "Ruth set 3, 4 reps",
// "Ruth set 1, 1 rep", "Chloe sat out".
#define WORKOUTS_TEXT_ENTRY_SIZE (SESSION_LIFTER_NAME_SIZE + sizeof(" set 8, 99 reps") - 1)
void workouts_text_format_entry(
  char text[WORKOUTS_TEXT_ENTRY_SIZE],
  const Session *session,
  const Entry *entry
);

// Where an entry is, when it is not at the exercise under way: "at Squat".
#define WORKOUTS_TEXT_AT_EXERCISE_SIZE (sizeof("at ") + SESSION_EXERCISE_NAME_SIZE - 1)
void workouts_text_format_at_exercise(
  char text[WORKOUTS_TEXT_AT_EXERCISE_SIZE],
  const Session *session,
  uint8_t exercise
);

// The menu's row for a lifter to sit the exercise under way out: "Ruth sits
// out".
#define WORKOUTS_TEXT_SITS_OUT_SIZE (SESSION_LIFTER_NAME_SIZE + sizeof(" sits out") - 1)
void workouts_text_format_sits_out(
  char text[WORKOUTS_TEXT_SITS_OUT_SIZE],
  const Session *session,
  uint8_t lifter
);

// What lifter entered at exercise, as the summary before finishing shows it:
// the reps of each set, and a dash for each set asked for and not entered,
// "5 5 4 - -"; "sat out" for a lifter who sat out with no set entered; and
// "not in workout" where the lifter's planned workout lacks the exercise.
#define WORKOUTS_TEXT_ENTERED_REPS_SIZE (SESSION_MAX_SETS * sizeof("99"))
void workouts_text_format_entered_reps(
  char text[WORKOUTS_TEXT_ENTERED_REPS_SIZE],
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
);

// Where a lifter's finished workout is: "waiting" until the phone has
// confirmed it keeps it, then "on the phone"; "no sets" for a lifter with no
// workout.
const char *workouts_text_finished_workout_place(const Workouts *workouts, uint8_t lifter);

// How many sets a lifter entered over the workout: "25 sets", "1 set", and
// "no sets" for a lifter with no workout.
#define WORKOUTS_TEXT_ENTERED_SET_COUNT_SIZE sizeof("255 sets")
void workouts_text_format_entered_set_count(
  char text[WORKOUTS_TEXT_ENTERED_SET_COUNT_SIZE],
  uint8_t entered_set_count
);
