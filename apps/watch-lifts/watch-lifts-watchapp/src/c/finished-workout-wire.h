#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// One lifter's finished workout as the watch sends it to the phone, in the
// FinishedWorkout message key's byte array, FINISHED_WORKOUT_WIRE_SIZE bytes:
//   [0]        FINISHED_WORKOUT_WIRE_VERSION
//   [1..8]     the session's id
//   [9]        the lifter's index in the session
//   [10..13]   when the workouts started, seconds since the epoch, low byte
//              first
//   [14..17]   when the last set was entered, the same way
//   [18..71]   each exercise of the session, by index, 1 + SESSION_MAX_SETS
//              bytes: how many sets the lifter entered, then each one's reps
//   [72..215]  the time of each of those sets, in the same places:
//              SESSION_MAX_SETS of FINISHED_WORKOUT_WIRE_SET_TIME_SIZE bytes
//              for each exercise, a set's entered_after_seconds, low byte
//              first, then its took_seconds, 0 when it is not known
// The session's id and the lifter's index are the finished workout's id: the
// phone kept the session, and finds the exercise ids and whose record it is
// there. An exercise past the session's has no sets. Decoded by
// watch-lifts-core-js's FinishedWorkout.decodeWatchMessage.
//
// The phone answers with the FinishedWorkoutReceived key once it has the
// workout in localStorage: FINISHED_WORKOUT_RECEIVED_WIRE_SIZE bytes, the
// session's id then the lifter's index. Kept free of pebble.h so the host
// tests build it.
//
// Version 1 ends at [71] and has no times. The phone reads both.
#define FINISHED_WORKOUT_WIRE_VERSION 2
#define FINISHED_WORKOUT_WIRE_EXERCISE_SIZE (1 + SESSION_MAX_SETS)
#define FINISHED_WORKOUT_WIRE_SET_TIME_SIZE 3
#define FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE \
  (SESSION_MAX_SETS * FINISHED_WORKOUT_WIRE_SET_TIME_SIZE)

// Where each part of the layout above starts.
enum {
  FinishedWorkoutWireOffsetVersion = 0,
  FinishedWorkoutWireOffsetSessionId = 1,
  FinishedWorkoutWireOffsetLifter = FinishedWorkoutWireOffsetSessionId + SESSION_ID_SIZE,
  FinishedWorkoutWireOffsetStartedAt = FinishedWorkoutWireOffsetLifter + 1,
  FinishedWorkoutWireOffsetEndedAt = FinishedWorkoutWireOffsetStartedAt + 4,
  FinishedWorkoutWireOffsetExercises = FinishedWorkoutWireOffsetEndedAt + 4,
  FinishedWorkoutWireOffsetSetTimes = FinishedWorkoutWireOffsetExercises +
    SESSION_MAX_EXERCISES * FINISHED_WORKOUT_WIRE_EXERCISE_SIZE,
};
#define FINISHED_WORKOUT_WIRE_SIZE \
  (FinishedWorkoutWireOffsetSetTimes + \
   SESSION_MAX_EXERCISES * FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE)
#define FINISHED_WORKOUT_RECEIVED_WIRE_SIZE (SESSION_ID_SIZE + 1)

// The AppMessage outbox main opens: the dictionary's 1-byte header, then the
// one tuple's 7-byte header and its bytes. Within AppMessage's guaranteed
// 636.
#define FINISHED_WORKOUT_WIRE_OUTBOX_SIZE (1 + 7 + FINISHED_WORKOUT_WIRE_SIZE)

// Writes lifter's finished workout into out.
void finished_workout_wire_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  uint8_t out[FINISHED_WORKOUT_WIRE_SIZE]
);

// Reads the phone's answer: which lifter's workout it keeps. Returns false
// for another length, a lifter the session lacks, or another session's id.
bool finished_workout_received_wire_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  uint8_t *lifter
);
