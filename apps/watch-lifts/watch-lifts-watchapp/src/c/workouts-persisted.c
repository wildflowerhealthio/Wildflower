#include <string.h>

#include "workouts-persisted.h"

enum {
  ExerciseOffsetEnteredSetCount = 0,
  ExerciseOffsetSatOut = 1,
  ExerciseOffsetSatOutAfterSeconds = 2,
  ExerciseOffsetEnteredSets = 4,
};

#define ENTERED_SET_SIZE 3

enum {
  ProgressOffsetVersion = 0,
  ProgressOffsetSessionId = 1,
  ProgressOffsetPhase = ProgressOffsetSessionId + SESSION_ID_SIZE,
  ProgressOffsetStartedAt = ProgressOffsetPhase + 1,
  ProgressOffsetReceivedByPhone = ProgressOffsetStartedAt + 4,
  ProgressOffsetChosenExercise = ProgressOffsetReceivedByPhone + SESSION_MAX_LIFTERS,
};

static uint16_t prv_read_seconds(const uint8_t *bytes) {
  return (uint16_t)(bytes[0] | (bytes[1] << 8));
}

static void prv_write_seconds(uint16_t seconds, uint8_t *bytes) {
  bytes[0] = seconds & 0xff;
  bytes[1] = seconds >> 8;
}

void workout_persisted_encode(const Workout *workout, uint8_t out[WORKOUT_PERSISTED_SIZE]) {
  memset(out, 0, WORKOUT_PERSISTED_SIZE);
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    const WorkoutExercise *at_exercise = &workout->exercises[exercise];
    uint8_t *bytes = &out[exercise * WORKOUT_PERSISTED_EXERCISE_SIZE];
    bytes[ExerciseOffsetEnteredSetCount] = at_exercise->entered_set_count;
    if (at_exercise->sat_out) {
      bytes[ExerciseOffsetSatOut] = 1;
      prv_write_seconds(
        at_exercise->sat_out_after_seconds,
        &bytes[ExerciseOffsetSatOutAfterSeconds]
      );
    }
    for (uint8_t set = 0; set < at_exercise->entered_set_count && set < SESSION_MAX_SETS; set++) {
      uint8_t *set_bytes = &bytes[ExerciseOffsetEnteredSets + set * ENTERED_SET_SIZE];
      prv_write_seconds(at_exercise->entered_sets[set].entered_after_seconds, set_bytes);
      set_bytes[2] = at_exercise->entered_sets[set].reps;
    }
  }
}

static bool prv_all_zero(const uint8_t *bytes, size_t length) {
  for (size_t i = 0; i < length; i++) {
    if (bytes[i] != 0) {
      return false;
    }
  }
  return true;
}

// Reads one exercise's bytes for a lifter asked for planned there. An
// exercise past the session's is asked for nothing, as one the lifter's
// planned workout lacks is.
static bool prv_read_exercise(
  const uint8_t *bytes,
  const PlannedExercise *planned,
  WorkoutExercise *out
) {
  uint8_t entered_set_count = bytes[ExerciseOffsetEnteredSetCount];
  uint8_t sat_out = bytes[ExerciseOffsetSatOut];
  uint16_t sat_out_after_seconds = prv_read_seconds(&bytes[ExerciseOffsetSatOutAfterSeconds]);
  if (
    entered_set_count > planned->sets || sat_out > 1 ||
    (sat_out == 1 && entered_set_count == planned->sets) ||
    (sat_out == 0 && sat_out_after_seconds != 0)
  ) {
    return false;
  }
  *out = (WorkoutExercise){
    .entered_set_count = entered_set_count,
    .sat_out = sat_out == 1,
    .sat_out_after_seconds = sat_out_after_seconds,
  };
  const uint8_t *sets_bytes = &bytes[ExerciseOffsetEnteredSets];
  for (uint8_t set = 0; set < entered_set_count; set++) {
    const uint8_t *set_bytes = &sets_bytes[set * ENTERED_SET_SIZE];
    if (set_bytes[2] > planned->reps) {
      return false;
    }
    out->entered_sets[set] = (EnteredSet){
      .entered_after_seconds = prv_read_seconds(set_bytes),
      .reps = set_bytes[2],
    };
  }
  return prv_all_zero(
    &sets_bytes[entered_set_count * ENTERED_SET_SIZE],
    (size_t)(SESSION_MAX_SETS - entered_set_count) * ENTERED_SET_SIZE
  );
}

bool workout_persisted_decode(
  const Session *session,
  uint8_t lifter,
  const uint8_t *bytes,
  size_t length,
  Workout *out
) {
  if (length != WORKOUT_PERSISTED_SIZE || lifter >= session->lifter_count) {
    return false;
  }
  static const PlannedExercise asked_for_nothing = { .sets = 0 };
  Workout workout;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    const PlannedExercise *planned = exercise < session->exercise_count
      ? &session->exercises[exercise].planned[lifter]
      : &asked_for_nothing;
    if (!prv_read_exercise(
          &bytes[exercise * WORKOUT_PERSISTED_EXERCISE_SIZE],
          planned,
          &workout.exercises[exercise]
        )) {
      return false;
    }
  }
  *out = workout;
  return true;
}

void workouts_progress_persisted_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t out[WORKOUTS_PROGRESS_PERSISTED_SIZE]
) {
  out[ProgressOffsetVersion] = WORKOUTS_PROGRESS_PERSISTED_VERSION;
  memcpy(&out[ProgressOffsetSessionId], session->id, SESSION_ID_SIZE);
  out[ProgressOffsetPhase] = (uint8_t)workouts->phase;
  for (int i = 0; i < 4; i++) {
    out[ProgressOffsetStartedAt + i] = (workouts->started_at >> (8 * i)) & 0xff;
  }
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    out[ProgressOffsetReceivedByPhone + lifter] =
      workouts->phase == WorkoutsFinished && workouts->received_by_phone[lifter] ? 1 : 0;
  }
  out[ProgressOffsetChosenExercise] =
    workouts->has_chosen_exercise ? (uint8_t)(1 + workouts->chosen_exercise) : 0;
}

// How many bytes version persists the progress as; 0 for one no build has
// written.
static size_t prv_progress_size(uint8_t version) {
  switch (version) {
    case WORKOUTS_PROGRESS_PERSISTED_VERSION:
      return WORKOUTS_PROGRESS_PERSISTED_SIZE;
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_2:
      return WORKOUTS_PROGRESS_PERSISTED_VERSION_2_SIZE;
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_1:
      return WORKOUTS_PROGRESS_PERSISTED_VERSION_1_SIZE;
    default:
      return 0;
  }
}

bool workouts_progress_persisted_decode(
  const Session *session,
  const uint8_t *bytes,
  size_t length,
  Workouts *out
) {
  if (length == 0 || length != prv_progress_size(bytes[ProgressOffsetVersion])) {
    return false;
  }
  // Zeros past where an earlier version ends say what it is read as there.
  uint8_t progress[WORKOUTS_PROGRESS_PERSISTED_SIZE] = { 0 };
  memcpy(progress, bytes, length);
  uint8_t phase = progress[ProgressOffsetPhase];
  uint8_t chosen_exercise = progress[ProgressOffsetChosenExercise];
  if (
    !session_has_id(session, &progress[ProgressOffsetSessionId]) ||
    (phase != WorkoutsUnderway && phase != WorkoutsFinished) ||
    chosen_exercise > session->exercise_count
  ) {
    return false;
  }
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    uint8_t received = progress[ProgressOffsetReceivedByPhone + lifter];
    if (received > 1 || (received == 1 && phase != WorkoutsFinished)) {
      return false;
    }
  }
  out->phase = (WorkoutsPhase)phase;
  out->started_at = 0;
  for (int i = 0; i < 4; i++) {
    out->started_at |= (uint32_t)progress[ProgressOffsetStartedAt + i] << (8 * i);
  }
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    out->received_by_phone[lifter] = progress[ProgressOffsetReceivedByPhone + lifter] == 1;
  }
  out->has_chosen_exercise = chosen_exercise > 0;
  out->chosen_exercise = chosen_exercise > 0 ? (uint8_t)(chosen_exercise - 1) : 0;
  return true;
}
