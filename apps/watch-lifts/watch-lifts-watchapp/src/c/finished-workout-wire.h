#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "heart-rate-trace.h"
#include "session.h"
#include "workouts.h"

// One lifter's finished workout as the watch sends it to the phone, in the
// FinishedWorkout message key's byte array, FINISHED_WORKOUT_WIRE_MIN_SIZE bytes
// and one more for each heart rate sample:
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
//   [216..239] the lifter's warm-up at each exercise, by index,
//              FINISHED_WORKOUT_WIRE_WARM_UP_SIZE bytes: its
//              entered_after_seconds, then its took_seconds, each low byte
//              first; all 0 where they entered none, or its time is not known.
//              One after the last set is sent too, and has no sample over it
//   [240]      HEART_RATE_TRACE_PERIOD_SECONDS
//   [241..242] how many heart rate samples follow, low byte first: 0 for a
//              lifter who never had the watch on
//   [243..]    those samples from the workouts' start, in beats per minute, 0
//              where there was no reading of this lifter's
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
// Version 1 ends at [71] and has no times, version 2 at [215], with no
// heart rate, and version 3 has the heart rate from [216], with no warm-ups.
// The phone reads all four.
#define FINISHED_WORKOUT_WIRE_VERSION 4
#define FINISHED_WORKOUT_WIRE_EXERCISE_SIZE (1 + SESSION_MAX_SETS)
#define FINISHED_WORKOUT_WIRE_SET_TIME_SIZE 3
#define FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE \
  (SESSION_MAX_SETS * FINISHED_WORKOUT_WIRE_SET_TIME_SIZE)
#define FINISHED_WORKOUT_WIRE_WARM_UP_SIZE 4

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
  FinishedWorkoutWireOffsetWarmUps = FinishedWorkoutWireOffsetSetTimes +
    SESSION_MAX_EXERCISES * FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE,
  FinishedWorkoutWireOffsetHeartRate = FinishedWorkoutWireOffsetWarmUps +
    SESSION_MAX_EXERCISES * FINISHED_WORKOUT_WIRE_WARM_UP_SIZE,
  FinishedWorkoutWireOffsetHeartRateSamples = FinishedWorkoutWireOffsetHeartRate + 3,
};
// With no heart rate sample, and with as many as there can be.
#define FINISHED_WORKOUT_WIRE_MIN_SIZE ((size_t)FinishedWorkoutWireOffsetHeartRateSamples)
#define FINISHED_WORKOUT_WIRE_MAX_SIZE \
  (FINISHED_WORKOUT_WIRE_MIN_SIZE + HEART_RATE_TRACE_MAX_SAMPLES)
#define FINISHED_WORKOUT_RECEIVED_WIRE_SIZE (SESSION_ID_SIZE + 1)

// The AppMessage outbox a message of wire_size bytes needs: the dictionary's
// 1-byte header, then the one tuple's 7-byte header and its bytes. With no
// heart rate it is within the 636 AppMessage guarantees; the longest is not, so
// main asks how much there is.
#define FINISHED_WORKOUT_WIRE_OUTBOX_SIZE(wire_size) (1 + 7 + (wire_size))

// Writes lifter's finished workout into out, which holds capacity bytes, at
// least FINISHED_WORKOUT_WIRE_MIN_SIZE, and returns how many it wrote. A heart
// rate there is no room for is left out whole: it never costs the sets.
size_t finished_workout_wire_encode(
  const Session *session,
  const Workouts *workouts,
  const HeartRateTrace *heart_rate_trace,
  uint8_t lifter,
  uint8_t *out,
  size_t capacity
);

// Reads the phone's answer: which lifter's workout it keeps. Returns false
// for another length, a lifter the session lacks, or another session's id.
bool finished_workout_received_wire_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  uint8_t *lifter
);
