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

// Which set of how many a turn is, counting from 1: "3 of 5".
#define WORKOUTS_TEXT_SET_OF_SETS_SIZE sizeof("8 of 8")
void workouts_text_format_set_of_sets(
  char text[WORKOUTS_TEXT_SET_OF_SETS_SIZE],
  uint8_t set,
  uint8_t sets
);

// Which set of its lifter's an entry is, counting from 1: "set 3".
#define WORKOUTS_TEXT_SET_SIZE sizeof("set 8")
void workouts_text_format_set(char text[WORKOUTS_TEXT_SET_SIZE], uint8_t set);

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

// The reps of a set entered, against the reps asked for: "4 of 5 reps".
#define WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE sizeof("98 of 99 reps")
void workouts_text_format_reps_of_asked_for(
  char text[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE],
  uint8_t reps,
  uint8_t reps_asked_for
);

// Minutes and seconds, past an hour too: "1:42", "62:05". It stops at 999:59.
#define WORKOUTS_TEXT_DURATION_SIZE sizeof("999:59")
void workouts_text_format_duration(char text[WORKOUTS_TEXT_DURATION_SIZE], uint32_t seconds);

// What a rest is called at now: "rest", and "rested" once it is long enough.
const char *workouts_text_rest_word(const Rest *rest, uint32_t now);

// How long a lifter has rested at now, counting on once rested enough: "rest
// 1:42", "rested 3:00".
#define WORKOUTS_TEXT_REST_SIZE (sizeof("rested ") - 1 + WORKOUTS_TEXT_DURATION_SIZE)
void workouts_text_format_rest(char text[WORKOUTS_TEXT_REST_SIZE], const Rest *rest, uint32_t now);

// How long a set entered took: "took 0:44", and "not timed" when it is not
// known.
#define WORKOUTS_TEXT_TOOK_SIZE sizeof("took 4:15")
void workouts_text_format_took(char text[WORKOUTS_TEXT_TOOK_SIZE], uint8_t took_seconds);

// What lifter has left at exercise: "50 lb 5x5" before any set there, "50 lb,
// 3 left" after some, "done", "sat out", and "not in workout" where the
// lifter's planned workout lacks the exercise.
#define WORKOUTS_TEXT_LEFT_AT_EXERCISE_SIZE (WORKOUTS_TEXT_LOAD_SIZE + sizeof(", 8 left") - 1)
void workouts_text_format_left_at_exercise(
  char text[WORKOUTS_TEXT_LEFT_AT_EXERCISE_SIZE],
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
);

// How many of the session's sets are entered, both lifters' together: "5 of
// 30 sets".
#define WORKOUTS_TEXT_SETS_OF_SESSION_SIZE sizeof("255 of 255 sets")
void workouts_text_format_sets_of_session(
  char text[WORKOUTS_TEXT_SETS_OF_SESSION_SIZE],
  const Session *session,
  const Workouts *workouts
);

// What lifter entered at exercise, as the exercise's past heading shows it:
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
