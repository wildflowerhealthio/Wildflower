#include <string.h>

#include "workouts-persisted.h"

enum {
  ExerciseOffsetEnteredSetCount = 0,
  ExerciseOffsetEntered = 1,
  ExerciseOffsetSatOutAfterSeconds = 2,
  ExerciseOffsetWornByItsLifter = 4,
  ExerciseOffsetWornByTheOther = 5,
  ExerciseOffsetEnteredSets = 6,
  ExerciseOffsetWarmUpEnteredAfterSeconds = ExerciseOffsetEnteredSets + 4 * SESSION_MAX_SETS,
  ExerciseOffsetWarmUpTookSeconds = ExerciseOffsetWarmUpEnteredAfterSeconds + 2,
};

// The bits of [1].
enum {
  EnteredBitSatOut = 1 << 0,
  EnteredBitWarmUp = 1 << 1,
};

enum {
  SetOffsetEnteredAfterSeconds = 0,
  SetOffsetReps = 2,
  SetOffsetTookSeconds = 3,
  EnteredSetSize = 4,
};

// Version 1's, where they differ.
enum {
  Version1ExerciseOffsetEnteredSets = 4,
  Version1EnteredSetSize = 3,
};

// What [18] of the progress holds.
enum {
  ProgressNothingStarted = 0,
  ProgressSetStarted = 1,
  ProgressWarmUpStarted = 2,
};

enum {
  ProgressOffsetVersion = 0,
  ProgressOffsetSessionId = 1,
  ProgressOffsetPhase = ProgressOffsetSessionId + SESSION_ID_SIZE,
  ProgressOffsetStartedAt = ProgressOffsetPhase + 1,
  ProgressOffsetReceivedByPhone = ProgressOffsetStartedAt + 4,
  ProgressOffsetChosenExercise = ProgressOffsetReceivedByPhone + SESSION_MAX_LIFTERS,
  ProgressOffsetWearer = ProgressOffsetChosenExercise + 1,
  ProgressOffsetHasStartedSet = ProgressOffsetWearer + 1,
  ProgressOffsetStartedSetTurn = ProgressOffsetHasStartedSet + 1,
  ProgressOffsetStartedSetAt = ProgressOffsetStartedSetTurn + 3,
};

static uint16_t prv_read_seconds(const uint8_t *bytes) {
  return (uint16_t)(bytes[0] | (bytes[1] << 8));
}

static void prv_write_seconds(uint16_t seconds, uint8_t *bytes) {
  bytes[0] = seconds & 0xff;
  bytes[1] = seconds >> 8;
}

static uint32_t prv_read_moment(const uint8_t *bytes) {
  uint32_t moment = 0;
  for (int i = 0; i < 4; i++) {
    moment |= (uint32_t)bytes[i] << (8 * i);
  }
  return moment;
}

static void prv_write_moment(uint32_t moment, uint8_t *bytes) {
  for (int i = 0; i < 4; i++) {
    bytes[i] = (moment >> (8 * i)) & 0xff;
  }
}

void workout_persisted_encode(const Workout *workout, uint8_t out[WORKOUT_PERSISTED_SIZE]) {
  memset(out, 0, WORKOUT_PERSISTED_SIZE);
  out[0] = WORKOUT_PERSISTED_VERSION;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    const WorkoutExercise *at_exercise = &workout->exercises[exercise];
    uint8_t *bytes = &out[1 + exercise * WORKOUT_PERSISTED_EXERCISE_SIZE];
    bytes[ExerciseOffsetEnteredSetCount] = at_exercise->entered_set_count;
    if (at_exercise->sat_out) {
      bytes[ExerciseOffsetEntered] |= EnteredBitSatOut;
      prv_write_seconds(
        at_exercise->sat_out_after_seconds,
        &bytes[ExerciseOffsetSatOutAfterSeconds]
      );
    }
    const EnteredWarmUp *warm_up = &at_exercise->warm_up;
    if (warm_up->is_entered) {
      bytes[ExerciseOffsetEntered] |= EnteredBitWarmUp;
      prv_write_seconds(
        warm_up->entered_after_seconds,
        &bytes[ExerciseOffsetWarmUpEnteredAfterSeconds]
      );
      prv_write_seconds(warm_up->took_seconds, &bytes[ExerciseOffsetWarmUpTookSeconds]);
    }
    for (uint8_t set = 0; set < at_exercise->entered_set_count && set < SESSION_MAX_SETS; set++) {
      const EnteredSet *entered_set = &at_exercise->entered_sets[set];
      if (entered_set->wearer == SetWearerWasItsLifter) {
        bytes[ExerciseOffsetWornByItsLifter] |= 1 << set;
      } else if (entered_set->wearer == SetWearerWasTheOther) {
        bytes[ExerciseOffsetWornByTheOther] |= 1 << set;
      }
      uint8_t *set_bytes = &bytes[ExerciseOffsetEnteredSets + set * EnteredSetSize];
      prv_write_seconds(
        entered_set->entered_after_seconds,
        &set_bytes[SetOffsetEnteredAfterSeconds]
      );
      set_bytes[SetOffsetReps] = entered_set->reps;
      set_bytes[SetOffsetTookSeconds] = entered_set->took_seconds;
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

// Version 2's bytes as this version writes them, with no warm-up entered.
static void prv_update_version_2(
  const uint8_t bytes[WORKOUT_PERSISTED_VERSION_2_SIZE],
  uint8_t out[WORKOUT_PERSISTED_SIZE]
) {
  memset(out, 0, WORKOUT_PERSISTED_SIZE);
  out[0] = WORKOUT_PERSISTED_VERSION;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    memcpy(
      &out[1 + exercise * WORKOUT_PERSISTED_EXERCISE_SIZE],
      &bytes[1 + exercise * WORKOUT_PERSISTED_VERSION_2_EXERCISE_SIZE],
      WORKOUT_PERSISTED_VERSION_2_EXERCISE_SIZE
    );
  }
}

// Version 1's bytes as this version writes them, neither of the facts it
// lacks known.
static void prv_update_version_1(
  const uint8_t bytes[WORKOUT_PERSISTED_VERSION_1_SIZE],
  uint8_t out[WORKOUT_PERSISTED_SIZE]
) {
  memset(out, 0, WORKOUT_PERSISTED_SIZE);
  out[0] = WORKOUT_PERSISTED_VERSION;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    const uint8_t *from = &bytes[exercise * WORKOUT_PERSISTED_VERSION_1_EXERCISE_SIZE];
    uint8_t *to = &out[1 + exercise * WORKOUT_PERSISTED_EXERCISE_SIZE];
    memcpy(to, from, Version1ExerciseOffsetEnteredSets);
    for (uint8_t set = 0; set < SESSION_MAX_SETS; set++) {
      memcpy(
        &to[ExerciseOffsetEnteredSets + set * EnteredSetSize],
        &from[Version1ExerciseOffsetEnteredSets + set * Version1EnteredSetSize],
        Version1EnteredSetSize
      );
    }
  }
}

// Whether bits has one only for sets below set_count.
static bool prv_are_bits_of_sets(uint8_t bits, uint8_t set_count) {
  return (bits >> set_count) == 0;
}

static SetWearer prv_read_wearer(const uint8_t *exercise_bytes, uint8_t set) {
  if ((exercise_bytes[ExerciseOffsetWornByItsLifter] >> set) & 1) {
    return SetWearerWasItsLifter;
  }
  bool was_the_other = (exercise_bytes[ExerciseOffsetWornByTheOther] >> set) & 1;
  return was_the_other ? SetWearerWasTheOther : SetWearerNotKnown;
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
  uint8_t entered = bytes[ExerciseOffsetEntered];
  bool sat_out = (entered & EnteredBitSatOut) != 0;
  bool has_warm_up = (entered & EnteredBitWarmUp) != 0;
  uint16_t sat_out_after_seconds = prv_read_seconds(&bytes[ExerciseOffsetSatOutAfterSeconds]);
  uint8_t worn_by_its_lifter = bytes[ExerciseOffsetWornByItsLifter];
  uint8_t worn_by_the_other = bytes[ExerciseOffsetWornByTheOther];
  uint16_t warm_up_took_seconds = prv_read_seconds(&bytes[ExerciseOffsetWarmUpTookSeconds]);
  if (
    entered_set_count > planned->sets || (entered & ~(EnteredBitSatOut | EnteredBitWarmUp)) != 0 ||
    (sat_out && entered_set_count == planned->sets) || (!sat_out && sat_out_after_seconds != 0) ||
    !prv_are_bits_of_sets(worn_by_its_lifter | worn_by_the_other, entered_set_count) ||
    (worn_by_its_lifter & worn_by_the_other) != 0 || (has_warm_up && planned->sets == 0) ||
    (!has_warm_up && !prv_all_zero(&bytes[ExerciseOffsetWarmUpEnteredAfterSeconds], 4)) ||
    (warm_up_took_seconds != 0 && warm_up_took_seconds < SET_MIN_TOOK_SECONDS) ||
    warm_up_took_seconds > WARM_UP_MAX_TOOK_SECONDS
  ) {
    return false;
  }
  *out = (WorkoutExercise){
    .entered_set_count = entered_set_count,
    .sat_out = sat_out,
    .sat_out_after_seconds = sat_out_after_seconds,
    .warm_up = {
      .is_entered = has_warm_up,
      .entered_after_seconds = prv_read_seconds(&bytes[ExerciseOffsetWarmUpEnteredAfterSeconds]),
      .took_seconds = warm_up_took_seconds,
    },
  };
  const uint8_t *sets_bytes = &bytes[ExerciseOffsetEnteredSets];
  for (uint8_t set = 0; set < entered_set_count; set++) {
    const uint8_t *set_bytes = &sets_bytes[set * EnteredSetSize];
    uint8_t took_seconds = set_bytes[SetOffsetTookSeconds];
    if (
      set_bytes[SetOffsetReps] > SESSION_MAX_REPS ||
      (took_seconds != 0 && took_seconds < SET_MIN_TOOK_SECONDS)
    ) {
      return false;
    }
    out->entered_sets[set] = (EnteredSet){
      .entered_after_seconds = prv_read_seconds(&set_bytes[SetOffsetEnteredAfterSeconds]),
      .reps = set_bytes[SetOffsetReps],
      .took_seconds = took_seconds,
      .wearer = prv_read_wearer(bytes, set),
    };
  }
  return prv_all_zero(
    &sets_bytes[entered_set_count * EnteredSetSize],
    (size_t)(SESSION_MAX_SETS - entered_set_count) * EnteredSetSize
  );
}

bool workout_persisted_decode(
  const Session *session,
  uint8_t lifter,
  const uint8_t *bytes,
  size_t length,
  Workout *out
) {
  uint8_t updated[WORKOUT_PERSISTED_SIZE];
  // An earlier version's [1] is 1 or 0: none has a warm-up.
  bool is_earlier_version = length != WORKOUT_PERSISTED_SIZE;
  if (length == WORKOUT_PERSISTED_VERSION_1_SIZE) {
    prv_update_version_1(bytes, updated);
    bytes = updated;
  } else if (
    length == WORKOUT_PERSISTED_VERSION_2_SIZE && bytes[0] == WORKOUT_PERSISTED_VERSION_2
  ) {
    prv_update_version_2(bytes, updated);
    bytes = updated;
  } else if (length != WORKOUT_PERSISTED_SIZE || bytes[0] != WORKOUT_PERSISTED_VERSION) {
    return false;
  }
  if (lifter >= session->lifter_count) {
    return false;
  }
  static const PlannedExercise asked_for_nothing = { .sets = 0 };
  Workout workout;
  for (uint8_t exercise = 0; exercise < SESSION_MAX_EXERCISES; exercise++) {
    const PlannedExercise *planned = exercise < session->exercise_count
      ? &session->exercises[exercise].planned[lifter]
      : &asked_for_nothing;
    if (
      !prv_read_exercise(
        &bytes[1 + exercise * WORKOUT_PERSISTED_EXERCISE_SIZE],
        planned,
        &workout.exercises[exercise]
      ) ||
      (is_earlier_version && workout.exercises[exercise].warm_up.is_entered)
    ) {
      return false;
    }
  }
  *out = workout;
  return true;
}

// [18] of the progress of workouts.
static uint8_t prv_started_byte(const Workouts *workouts) {
  if (!workouts->has_started_set) {
    return ProgressNothingStarted;
  }
  return workouts->started_set.is_warm_up ? ProgressWarmUpStarted : ProgressSetStarted;
}

void workouts_progress_persisted_encode(
  const Session *session,
  const Workouts *workouts,
  uint8_t out[WORKOUTS_PROGRESS_PERSISTED_SIZE]
) {
  out[ProgressOffsetVersion] = WORKOUTS_PROGRESS_PERSISTED_VERSION;
  memcpy(&out[ProgressOffsetSessionId], session->id, SESSION_ID_SIZE);
  out[ProgressOffsetPhase] = (uint8_t)workouts->phase;
  prv_write_moment(workouts->started_at, &out[ProgressOffsetStartedAt]);
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    out[ProgressOffsetReceivedByPhone + lifter] =
      workouts->phase == WorkoutsFinished && workouts->received_by_phone[lifter] ? 1 : 0;
  }
  out[ProgressOffsetChosenExercise] =
    workouts->has_chosen_exercise ? (uint8_t)(1 + workouts->chosen_exercise) : 0;
  out[ProgressOffsetWearer] = workouts->has_wearer ? (uint8_t)(1 + workouts->wearer) : 0;
  const StartedSet *started_set = &workouts->started_set;
  out[ProgressOffsetHasStartedSet] = prv_started_byte(workouts);
  out[ProgressOffsetStartedSetTurn] = started_set->turn.exercise;
  out[ProgressOffsetStartedSetTurn + 1] = started_set->turn.lifter;
  out[ProgressOffsetStartedSetTurn + 2] = started_set->turn.set;
  prv_write_moment(started_set->started_at, &out[ProgressOffsetStartedSetAt]);
}

// How many bytes version persists the progress as; 0 for one no build has
// written.
static size_t prv_progress_size(uint8_t version) {
  switch (version) {
    case WORKOUTS_PROGRESS_PERSISTED_VERSION:
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_4:
      return WORKOUTS_PROGRESS_PERSISTED_SIZE;
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_3:
      return WORKOUTS_PROGRESS_PERSISTED_VERSION_3_SIZE;
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_2:
      return WORKOUTS_PROGRESS_PERSISTED_VERSION_2_SIZE;
    case WORKOUTS_PROGRESS_PERSISTED_VERSION_1:
      return WORKOUTS_PROGRESS_PERSISTED_VERSION_1_SIZE;
    default:
      return 0;
  }
}

// Reads the set or warm-up started from the progress's bytes. Returns false
// for bytes workouts_progress_persisted_encode never writes for workouts of
// session in phase.
static bool prv_read_started_set(
  const Session *session,
  const uint8_t progress[WORKOUTS_PROGRESS_PERSISTED_SIZE],
  uint8_t phase,
  StartedSet *started_set
) {
  uint8_t started = progress[ProgressOffsetHasStartedSet];
  bool can_be_warm_up = progress[ProgressOffsetVersion] == WORKOUTS_PROGRESS_PERSISTED_VERSION;
  const uint8_t *turn = &progress[ProgressOffsetStartedSetTurn];
  *started_set = (StartedSet){
    .turn = { .exercise = turn[0], .lifter = turn[1], .set = turn[2] },
    .started_at = prv_read_moment(&progress[ProgressOffsetStartedSetAt]),
    .is_warm_up = started == ProgressWarmUpStarted,
  };
  if (started == ProgressNothingStarted) {
    return prv_all_zero(turn, WORKOUTS_PROGRESS_PERSISTED_SIZE - ProgressOffsetStartedSetTurn);
  }
  bool is_started = started == ProgressSetStarted ||
    (started == ProgressWarmUpStarted && can_be_warm_up && started_set->turn.set == 0);
  return is_started && phase == WorkoutsUnderway &&
    started_set->turn.exercise < session->exercise_count &&
    started_set->turn.lifter < session->lifter_count;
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
  uint8_t wearer = progress[ProgressOffsetWearer];
  StartedSet started_set;
  if (
    !session_has_id(session, &progress[ProgressOffsetSessionId]) ||
    (phase != WorkoutsUnderway && phase != WorkoutsFinished) ||
    chosen_exercise > session->exercise_count || wearer > session->lifter_count ||
    !prv_read_started_set(session, progress, phase, &started_set)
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
  out->started_at = prv_read_moment(&progress[ProgressOffsetStartedAt]);
  for (uint8_t lifter = 0; lifter < SESSION_MAX_LIFTERS; lifter++) {
    out->received_by_phone[lifter] = progress[ProgressOffsetReceivedByPhone + lifter] == 1;
  }
  out->has_chosen_exercise = chosen_exercise > 0;
  out->chosen_exercise = chosen_exercise > 0 ? (uint8_t)(chosen_exercise - 1) : 0;
  out->has_wearer = wearer > 0;
  out->wearer = wearer > 0 ? (uint8_t)(wearer - 1) : 0;
  out->has_started_set = progress[ProgressOffsetHasStartedSet] != ProgressNothingStarted;
  out->started_set = started_set;
  return true;
}
