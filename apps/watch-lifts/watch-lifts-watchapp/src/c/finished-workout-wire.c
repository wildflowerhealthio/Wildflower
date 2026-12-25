#include <string.h>

#include "finished-workout-wire.h"

static void prv_write_moment(uint32_t moment, uint8_t *bytes) {
  for (int i = 0; i < 4; i++) {
    bytes[i] = (moment >> (8 * i)) & 0xff;
  }
}

void finished_workout_wire_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  uint8_t out[FINISHED_WORKOUT_WIRE_SIZE]
) {
  memset(out, 0, FINISHED_WORKOUT_WIRE_SIZE);
  out[FinishedWorkoutWireOffsetVersion] = FINISHED_WORKOUT_WIRE_VERSION;
  memcpy(&out[FinishedWorkoutWireOffsetSessionId], session->id, SESSION_ID_SIZE);
  out[FinishedWorkoutWireOffsetLifter] = lifter;
  prv_write_moment(workouts->started_at, &out[FinishedWorkoutWireOffsetStartedAt]);
  prv_write_moment(workouts_ended_at(workouts), &out[FinishedWorkoutWireOffsetEndedAt]);
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
    uint8_t *bytes =
      &out[FinishedWorkoutWireOffsetExercises + exercise * FINISHED_WORKOUT_WIRE_EXERCISE_SIZE];
    bytes[0] = at_exercise->entered_set_count;
    for (uint8_t set = 0; set < at_exercise->entered_set_count && set < SESSION_MAX_SETS; set++) {
      bytes[1 + set] = at_exercise->entered_sets[set].reps;
    }
  }
}

bool finished_workout_received_wire_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  uint8_t *lifter
) {
  if (
    length != FINISHED_WORKOUT_RECEIVED_WIRE_SIZE || !session_has_id(session, bytes) ||
    bytes[SESSION_ID_SIZE] >= session->lifter_count
  ) {
    return false;
  }
  *lifter = bytes[SESSION_ID_SIZE];
  return true;
}
