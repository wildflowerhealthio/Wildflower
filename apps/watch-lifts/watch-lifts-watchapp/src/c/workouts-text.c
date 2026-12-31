#include <stdio.h>

#include "workouts-text.h"

// The caps keep sets within one digit and reps within two; the remainders
// below hold each text to its size whatever a caller passes.

void workouts_text_format_set_of_sets(
  char text[WORKOUTS_TEXT_SET_OF_SETS_SIZE],
  uint8_t set,
  uint8_t sets
) {
  snprintf(text, WORKOUTS_TEXT_SET_OF_SETS_SIZE, "%u of %u", (set + 1u) % 10u, sets % 10u);
}

void workouts_text_format_set(char text[WORKOUTS_TEXT_SET_SIZE], uint8_t set) {
  snprintf(text, WORKOUTS_TEXT_SET_SIZE, "set %u", (set + 1u) % 10u);
}

void workouts_text_format_load(
  char text[WORKOUTS_TEXT_LOAD_SIZE],
  const Session *session,
  Load load
) {
  char load_text[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(load_text, load);
  snprintf(
    text,
    WORKOUTS_TEXT_LOAD_SIZE,
    "%s %s",
    load_text,
    session->unit == LoadUnitKilogram ? "kg" : "lb"
  );
}

void workouts_text_format_load_and_reps(
  char text[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE],
  const Session *session,
  Load load,
  uint8_t reps
) {
  char load_text[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load_text, session, load);
  snprintf(text, WORKOUTS_TEXT_LOAD_AND_REPS_SIZE, "%s x %u", load_text, reps % 100u);
}

void workouts_text_format_bar_loading(
  char text[WORKOUTS_TEXT_BAR_LOADING_SIZE],
  const Session *session,
  Load load,
  BarLoadingLength length
) {
  bool in_full = length == BarLoadingInFull;
  LoadPerSide per_side = session_load_per_side(session, load);
  if (per_side.below_bar) {
    snprintf(text, WORKOUTS_TEXT_BAR_LOADING_SIZE, in_full ? "less than the bar" : "below the bar");
    return;
  }
  if (per_side.quarters == 0) {
    snprintf(text, WORKOUTS_TEXT_BAR_LOADING_SIZE, "empty bar");
    return;
  }
  char weight[SESSION_TEXT_QUARTERS_SIZE];
  session_text_format_quarters(weight, per_side.quarters);
  snprintf(text, WORKOUTS_TEXT_BAR_LOADING_SIZE, in_full ? "%s a side" : "%s/side", weight);
}

void workouts_text_format_reps_of(
  char text[WORKOUTS_TEXT_REPS_OF_SIZE],
  uint8_t reps,
  uint8_t reps_asked_for
) {
  snprintf(text, WORKOUTS_TEXT_REPS_OF_SIZE, "%u of %u", reps % 100u, reps_asked_for % 100u);
}

void workouts_text_format_reps_of_asked_for(
  char text[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE],
  uint8_t reps,
  uint8_t reps_asked_for
) {
  snprintf(
    text,
    WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE,
    "%u of %u reps",
    reps % 100u,
    reps_asked_for % 100u
  );
}

void workouts_text_format_duration(char text[WORKOUTS_TEXT_DURATION_SIZE], uint32_t seconds) {
  // The text holds three digits of minutes, and stops there.
  static const uint32_t most_seconds = 999u * 60u + 59u;
  uint32_t seconds_shown = seconds < most_seconds ? seconds : most_seconds;
  snprintf(
    text,
    WORKOUTS_TEXT_DURATION_SIZE,
    "%u:%02u",
    (unsigned)(seconds_shown / 60u % 1000u),
    (unsigned)(seconds_shown % 60u)
  );
}

const char *workouts_text_rest_word(const Rest *rest, uint32_t now) {
  return rest_rested_enough(rest, now) ? "rested" : "rest";
}

void workouts_text_format_rest(char text[WORKOUTS_TEXT_REST_SIZE], const Rest *rest, uint32_t now) {
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, rest_seconds_rested(rest, now));
  const char *word = rest_rested_enough(rest, now) ? "rested" : "resting";
  snprintf(text, WORKOUTS_TEXT_REST_SIZE, "%s %s", word, duration);
}

void workouts_text_format_rest_in_short(
  char text[WORKOUTS_TEXT_REST_SIZE],
  const Rest *rest,
  uint32_t now
) {
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, rest_seconds_rested(rest, now));
  snprintf(text, WORKOUTS_TEXT_REST_SIZE, "%s %s", workouts_text_rest_word(rest, now), duration);
}

void workouts_text_format_took(char text[WORKOUTS_TEXT_TOOK_SIZE], uint16_t took_seconds) {
  if (took_seconds == 0) {
    snprintf(text, WORKOUTS_TEXT_TOOK_SIZE, "not timed");
    return;
  }
  snprintf(text, WORKOUTS_TEXT_TOOK_SIZE, "took %u:%02u", took_seconds / 60u, took_seconds % 60u);
}

void workouts_text_format_sets_and_reps(
  char text[WORKOUTS_TEXT_SETS_AND_REPS_SIZE],
  const Session *session,
  uint8_t exercise
) {
  size_t length = 0;
  const PlannedExercise *planned_before = NULL;
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    const PlannedExercise *planned = &session->exercises[exercise].planned[lifter];
    bool is_as_before = planned_before != NULL && planned_before->sets == planned->sets &&
      planned_before->reps == planned->reps;
    if (planned->sets == 0 || is_as_before) {
      continue;
    }
    length += (size_t)snprintf(
      &text[length],
      WORKOUTS_TEXT_SETS_AND_REPS_SIZE - length,
      "%s%ux%u",
      planned_before == NULL ? "" : ", ",
      planned->sets % 10u,
      planned->reps % 100u
    );
    planned_before = planned;
  }
}

void workouts_text_format_meanwhile(
  char text[WORKOUTS_TEXT_MEANWHILE_SIZE],
  const Session *session,
  const Workouts *workouts,
  const Turn *turn_under_way,
  uint8_t other_lifter,
  uint32_t now
) {
  uint8_t exercise = turn_under_way->exercise;
  switch (workouts_lifter_standing(session, workouts, exercise, other_lifter)) {
    case LifterHasSetsLeft:
      break;
    case LifterEnteredEverySet:
      snprintf(text, WORKOUTS_TEXT_MEANWHILE_SIZE, "done here");
      return;
    case LifterSatOut:
      snprintf(text, WORKOUTS_TEXT_MEANWHILE_SIZE, "sat out");
      return;
    case LifterNotAsked:
      text[0] = '\0';
      return;
  }
  Rest rest;
  if (rest_of_lifter(session, workouts, other_lifter, &rest)) {
    workouts_text_format_rest(text, &rest, now);
    return;
  }
  char load[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load, session, session->exercises[exercise].planned[other_lifter].load);
  snprintf(text, WORKOUTS_TEXT_MEANWHILE_SIZE, "next, %s", load);
}

const char *workouts_text_finished_workout_place(const Workouts *workouts, uint8_t lifter) {
  if (workouts_entered_set_count(workouts, lifter) == 0) {
    return "no sets";
  }
  return workouts->received_by_phone[lifter] ? "on the phone" : "sending";
}
