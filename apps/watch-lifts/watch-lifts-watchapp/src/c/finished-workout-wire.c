#include <string.h>

#include "finished-workout-wire.h"

static void prv_write_moment(uint32_t moment, uint8_t *bytes) {
  for (int i = 0; i < 4; i++) {
    bytes[i] = (moment >> (8 * i)) & 0xff;
  }
}

static void prv_write_seconds(uint16_t seconds, uint8_t *bytes) {
  bytes[0] = seconds & 0xff;
  bytes[1] = seconds >> 8;
}

static void prv_write_set_time(const EnteredSet *entered_set, uint8_t *bytes) {
  prv_write_seconds(entered_set->entered_after_seconds, bytes);
  bytes[2] = entered_set->took_seconds;
}

// Writes nothing for a warm-up not entered, or not timed: the phone has no use
// for one it can't place. One entered after the last set is written, though
// the samples stop at that set's entry, so no heart rate is sent over it.
static void prv_write_warm_up(const EnteredWarmUp *warm_up, uint8_t *bytes) {
  if (!warm_up->is_entered || warm_up->took_seconds == 0) {
    return;
  }
  prv_write_seconds(warm_up->entered_after_seconds, bytes);
  prv_write_seconds(warm_up->took_seconds, &bytes[2]);
}

// Writes lifter's heart rate at the end of the message, and returns how many
// samples it wrote.
static uint16_t prv_write_heart_rate(
  const Workouts *workouts,
  const HeartRateTrace *trace,
  uint8_t lifter,
  uint8_t *out,
  size_t capacity
) {
  out[FinishedWorkoutWireOffsetHeartRate] = HEART_RATE_TRACE_PERIOD_SECONDS;
  if (capacity < FINISHED_WORKOUT_WIRE_MIN_SIZE + trace->sample_count) {
    return 0;
  }
  uint16_t sample_count = heart_rate_trace_samples_of(
    trace,
    lifter,
    workouts_ended_at(workouts) - workouts->started_at,
    &out[FinishedWorkoutWireOffsetHeartRateSamples]
  );
  out[FinishedWorkoutWireOffsetHeartRate + 1] = sample_count & 0xff;
  out[FinishedWorkoutWireOffsetHeartRate + 2] = sample_count >> 8;
  return sample_count;
}

size_t finished_workout_wire_encode(
  const Session *session,
  const Workouts *workouts,
  const HeartRateTrace *heart_rate_trace,
  uint8_t lifter,
  uint8_t *out,
  size_t capacity
) {
  memset(out, 0, FINISHED_WORKOUT_WIRE_MIN_SIZE);
  out[FinishedWorkoutWireOffsetVersion] = FINISHED_WORKOUT_WIRE_VERSION;
  memcpy(&out[FinishedWorkoutWireOffsetSessionId], session->id, SESSION_ID_SIZE);
  out[FinishedWorkoutWireOffsetLifter] = lifter;
  prv_write_moment(workouts->started_at, &out[FinishedWorkoutWireOffsetStartedAt]);
  prv_write_moment(workouts_ended_at(workouts), &out[FinishedWorkoutWireOffsetEndedAt]);
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
    uint8_t *bytes =
      out + FinishedWorkoutWireOffsetExercises + exercise * FINISHED_WORKOUT_WIRE_EXERCISE_SIZE;
    bytes[0] = at_exercise->entered_set_count;
    uint8_t *set_times = out + FinishedWorkoutWireOffsetSetTimes +
      exercise * FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE;
    for (uint8_t set = 0; set < at_exercise->entered_set_count && set < SESSION_MAX_SETS; set++) {
      const EnteredSet *entered_set = &at_exercise->entered_sets[set];
      bytes[1 + set] = entered_set->reps;
      prv_write_set_time(entered_set, &set_times[set * FINISHED_WORKOUT_WIRE_SET_TIME_SIZE]);
    }
    prv_write_warm_up(
      &at_exercise->warm_up,
      out + FinishedWorkoutWireOffsetWarmUps + exercise * FINISHED_WORKOUT_WIRE_WARM_UP_SIZE
    );
  }
  return FINISHED_WORKOUT_WIRE_MIN_SIZE +
    prv_write_heart_rate(workouts, heart_rate_trace, lifter, out, capacity);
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
