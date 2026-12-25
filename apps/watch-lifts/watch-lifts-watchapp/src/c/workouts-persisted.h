#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// The workouts as the watch persists them: each lifter's Workout as one
// persist value, so an entry writes the one lifter's it changes, and beside
// them the progress, which says whose they are. Kept free of pebble.h so the
// host tests build it; state.c reads and writes the values.

// One lifter's Workout, WORKOUT_PERSISTED_SIZE bytes whatever is entered:
// each exercise of the session, by index, WORKOUT_PERSISTED_EXERCISE_SIZE
// bytes:
//   [0]      how many sets the lifter entered
//   [1]      1 when the lifter sat out, else 0
//   [2..3]   when the lifter sat out, in seconds after the start, low byte
//            first; 0 when the lifter did not
//   [4..27]  each set, 3 bytes: when it was entered, the same way, then its
//            reps
// Sets past the count and exercises past the session's are zero. Within
// PERSIST_DATA_MAX_LENGTH, the 256 bytes one persist value holds.
#define WORKOUT_PERSISTED_EXERCISE_SIZE (4 + 3 * SESSION_MAX_SETS)
#define WORKOUT_PERSISTED_SIZE (SESSION_MAX_EXERCISES * WORKOUT_PERSISTED_EXERCISE_SIZE)

void workout_persisted_encode(const Workout *workout, uint8_t out[WORKOUT_PERSISTED_SIZE]);

// Decodes length bytes into out as lifter's workout in session. Returns
// false, leaving out as it was, for another length, or for anything the
// session does not ask the lifter for or workout_persisted_encode never
// writes: more sets than asked for at an exercise, more reps than asked for
// in a set, a sat-out byte that is neither, or a byte not zero where the
// layout says zero.
bool workout_persisted_decode(
  const Session *session,
  uint8_t lifter,
  const uint8_t *bytes,
  size_t length,
  Workout *out
);

// The progress, WORKOUTS_PROGRESS_PERSISTED_SIZE bytes:
//   [0]       WORKOUTS_PROGRESS_PERSISTED_VERSION
//   [1..8]    the id of the session the workouts are in
//   [9]       the WorkoutsPhase: WorkoutsUnderway or WorkoutsFinished
//   [10..13]  started_at, seconds since the epoch, low byte first
// Workouts not started are not persisted.
#define WORKOUTS_PROGRESS_PERSISTED_VERSION 1
#define WORKOUTS_PROGRESS_PERSISTED_SIZE (1 + SESSION_ID_SIZE + 1 + 4)

void workouts_progress_persisted_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t out[WORKOUTS_PROGRESS_PERSISTED_SIZE]
);

// Decodes length bytes into out's phase and started_at. Returns false,
// leaving out as it was, for another length or version, another session's
// id, or a phase that is neither: workouts under another session's id are no
// workouts.
bool workouts_progress_persisted_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  Workouts *out
);
