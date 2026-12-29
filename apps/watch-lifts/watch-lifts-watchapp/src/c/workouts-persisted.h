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
//   [0]       WORKOUT_PERSISTED_VERSION
// then each exercise of the session, by index, WORKOUT_PERSISTED_EXERCISE_SIZE
// bytes:
//   [0]      how many sets the lifter entered
//   [1]      1 when the lifter sat out, else 0
//   [2..3]   when the lifter sat out, in seconds after the start, low byte
//            first; 0 when the lifter did not
//   [4]      the sets started with the watch on their lifter, a bit for each,
//            the first set's lowest
//   [5]      the sets started with the watch on the other lifter, the same
//            way. A set in neither has no wearer known
//   [6..37]  each set, 4 bytes: when it was entered, the same way as [2..3],
//            its reps, then its took_seconds
// Sets past the count and exercises past the session's are zero. Within
// PERSIST_DATA_MAX_LENGTH, the 256 bytes one persist value holds.
#define WORKOUT_PERSISTED_VERSION 2
#define WORKOUT_PERSISTED_EXERCISE_SIZE (6 + 4 * SESSION_MAX_SETS)
#define WORKOUT_PERSISTED_SIZE (1 + SESSION_MAX_EXERCISES * WORKOUT_PERSISTED_EXERCISE_SIZE)
// Version 1, told by its length: it starts with the first exercise, has no
// [4] and [5], and its sets are 3 bytes, without took_seconds. An update reads
// both as not known.
#define WORKOUT_PERSISTED_VERSION_1_EXERCISE_SIZE (4 + 3 * SESSION_MAX_SETS)
#define WORKOUT_PERSISTED_VERSION_1_SIZE \
  (SESSION_MAX_EXERCISES * WORKOUT_PERSISTED_VERSION_1_EXERCISE_SIZE)

void workout_persisted_encode(const Workout *workout, uint8_t out[WORKOUT_PERSISTED_SIZE]);

// Decodes length bytes, of this version or version 1, into out as lifter's
// workout in session. Returns false, leaving out as it was, for another
// version or length, or for anything the session does not ask the lifter for
// or workout_persisted_encode never writes: more sets than asked for at an
// exercise, more than SESSION_MAX_REPS in a set, a sit-out with no set left to
// sit out, a sat-out byte that is neither, a set of two wearers, a
// took_seconds too short to be known, or a byte or bit not zero where the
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
//   [14..15]  for each lifter, 1 when the phone has confirmed it keeps the
//             lifter's finished workout, else 0
//   [16]      1 + the index of the exercise the lifters chose, or 0 when none
//             is chosen
//   [17]      1 + the index of the lifter who has the watch on, or 0 when it
//             is not known
//   [18]      1 when a set has been started and neither ended nor cancelled,
//             else 0, and then [19..25] are 0
//   [19..21]  that set's exercise, whose it is and which of theirs, as
//             Turn's: either lifter's, whoever's turn it was
//   [22..25]  when it was started, seconds since the epoch, low byte first
// Workouts not started are not persisted. An earlier build's version ends
// sooner and is read as nothing where it ends, so an update loses nothing
// entered: version 3 ends before [17], no wearer known and no set started,
// version 2 before [16], no exercise chosen either, and version 1 before [14],
// no workout confirmed either.
//
// A set's entry is in its lifter's workout, and the end of its start here, so
// one can be written and the other not. The start names its set, and
// workouts_started_set reads a start for a set already entered as none.
#define WORKOUTS_PROGRESS_PERSISTED_VERSION 4
#define WORKOUTS_PROGRESS_PERSISTED_SIZE (WORKOUTS_PROGRESS_PERSISTED_VERSION_3_SIZE + 9)
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_3 3
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_3_SIZE (WORKOUTS_PROGRESS_PERSISTED_VERSION_2_SIZE + 1)
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_2 2
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_2_SIZE \
  (WORKOUTS_PROGRESS_PERSISTED_VERSION_1_SIZE + SESSION_MAX_LIFTERS)
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_1 1
#define WORKOUTS_PROGRESS_PERSISTED_VERSION_1_SIZE (1 + SESSION_ID_SIZE + 1 + 4)

void workouts_progress_persisted_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t out[WORKOUTS_PROGRESS_PERSISTED_SIZE]
);

// Decodes length bytes, of this version or an earlier one, into out's phase,
// started_at, received_by_phone, chosen exercise, wearer and started set.
// Returns false, leaving out as it was, for another version, a length that is
// not that version's, another session's id, a phase that is neither, a
// confirmation or started byte that is neither, a workout confirmed while
// workouts are under way, a set started while they are not, or an exercise or
// lifter the session lacks: workouts under another session's id are no
// workouts.
bool workouts_progress_persisted_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  Workouts *out
);
