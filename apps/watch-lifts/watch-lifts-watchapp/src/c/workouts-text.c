#include <stdio.h>

#include "workouts-text.h"

// The caps keep sets within one digit and reps within two; the remainders
// below hold each text to its size whatever a caller passes.

void workouts_text_format_set(char text[WORKOUTS_TEXT_SET_SIZE], uint8_t set, uint8_t sets) {
  snprintf(text, WORKOUTS_TEXT_SET_SIZE, "set %u/%u", (set + 1u) % 10u, sets % 10u);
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

void workouts_text_format_reps(char text[WORKOUTS_TEXT_REPS_SIZE], uint8_t reps) {
  snprintf(text, WORKOUTS_TEXT_REPS_SIZE, "x %u", reps % 100u);
}

void workouts_text_format_load_and_reps(
  char text[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE],
  const Session *session,
  Load load,
  uint8_t reps
) {
  char load_text[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load_text, session, load);
  char reps_text[WORKOUTS_TEXT_REPS_SIZE];
  workouts_text_format_reps(reps_text, reps);
  snprintf(text, WORKOUTS_TEXT_LOAD_AND_REPS_SIZE, "%s %s", load_text, reps_text);
}

void workouts_text_format_bar_loading(
  char text[WORKOUTS_TEXT_BAR_LOADING_SIZE],
  const BarLoading *loading,
  BarLoadingLength length
) {
  bool in_full = length == BarLoadingInFull;
  if (loading->kind == LoadBelowBar) {
    snprintf(text, WORKOUTS_TEXT_BAR_LOADING_SIZE, in_full ? "less than the bar" : "below the bar");
    return;
  }
  size_t written = 0;
  for (size_t i = 0; i < loading->plate_weight_count; i++) {
    const PlatesOfWeight *plates = &loading->plates[i];
    char count[sizeof("10x")] = "";
    if (plates->count > 1) {
      snprintf(count, sizeof(count), "%ux", plates->count % 100u);
    }
    char weight[SESSION_TEXT_QUARTERS_SIZE];
    session_text_format_quarters(weight, plates->weight_quarters);
    written += (size_t)snprintf(
      &text[written],
      WORKOUTS_TEXT_BAR_LOADING_SIZE - written,
      "%s%s%s",
      i == 0 ? "" : "+",
      count,
      weight
    );
  }
  bool is_short = loading->remainder_quarters > 0;
  const char *after_plates = in_full ? " a side" : "";
  const char *without_plates = in_full || !is_short ? "empty bar" : "bar";
  written += (size_t)snprintf(
    &text[written],
    WORKOUTS_TEXT_BAR_LOADING_SIZE - written,
    "%s",
    loading->plate_weight_count > 0 ? after_plates : without_plates
  );
  if (is_short) {
    char remainder[SESSION_TEXT_QUARTERS_SIZE];
    session_text_format_quarters(remainder, loading->remainder_quarters);
    snprintf(&text[written], WORKOUTS_TEXT_BAR_LOADING_SIZE - written, ", %s short", remainder);
  }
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

void workouts_text_format_last_set_short(
  char text[WORKOUTS_TEXT_LAST_SET_SHORT_SIZE],
  uint8_t reps_short
) {
  snprintf(text, WORKOUTS_TEXT_LAST_SET_SHORT_SIZE, "last set %u short", reps_short % 100u);
}

void workouts_text_format_rest(char text[WORKOUTS_TEXT_REST_SIZE], const Rest *rest, uint32_t now) {
  // The text holds three digits of minutes, and stops there.
  static const uint32_t most_seconds = 999u * 60u + 59u;
  uint32_t seconds_rested = rest_seconds_rested(rest, now);
  uint32_t seconds_shown = seconds_rested < most_seconds ? seconds_rested : most_seconds;
  snprintf(
    text,
    WORKOUTS_TEXT_REST_SIZE,
    "%s %u:%02u",
    rest_rested_enough(rest, now) ? "rested" : "rest",
    (unsigned)(seconds_shown / 60u % 1000u),
    (unsigned)(seconds_shown % 60u)
  );
}

void workouts_text_format_sets_entered(
  char text[WORKOUTS_TEXT_SETS_ENTERED_SIZE],
  uint8_t entered_set_count,
  uint8_t sets
) {
  snprintf(
    text,
    WORKOUTS_TEXT_SETS_ENTERED_SIZE,
    "%u of %u sets entered",
    entered_set_count % 10u,
    sets % 10u
  );
}

void workouts_text_format_next_exercise(
  char text[WORKOUTS_TEXT_NEXT_EXERCISE_SIZE],
  const Session *session,
  uint8_t exercise,
  uint8_t lifter
) {
  char load_text[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load_text, session, session->exercises[exercise].planned[lifter].load);
  snprintf(
    text,
    WORKOUTS_TEXT_NEXT_EXERCISE_SIZE,
    "next: %s %s",
    load_text,
    session->exercises[exercise].name
  );
}

void workouts_text_format_entry(
  char text[WORKOUTS_TEXT_ENTRY_SIZE],
  const Session *session,
  const Entry *entry
) {
  const char *lifter_name = session->lifter_names[entry->lifter];
  if (entry->kind == EntrySitOut) {
    snprintf(text, WORKOUTS_TEXT_ENTRY_SIZE, "%s sat out", lifter_name);
    return;
  }
  snprintf(
    text,
    WORKOUTS_TEXT_ENTRY_SIZE,
    "%s set %u, %u %s",
    lifter_name,
    (entry->set + 1u) % 10u,
    entry->reps % 100u,
    entry->reps == 1 ? "rep" : "reps"
  );
}

void workouts_text_format_at_exercise(
  char text[WORKOUTS_TEXT_AT_EXERCISE_SIZE],
  const Session *session,
  uint8_t exercise
) {
  snprintf(text, WORKOUTS_TEXT_AT_EXERCISE_SIZE, "at %s", session->exercises[exercise].name);
}

void workouts_text_format_sits_out(
  char text[WORKOUTS_TEXT_SITS_OUT_SIZE],
  const Session *session,
  uint8_t lifter
) {
  snprintf(text, WORKOUTS_TEXT_SITS_OUT_SIZE, "%s sits out", session->lifter_names[lifter]);
}

void workouts_text_format_entered_reps(
  char text[WORKOUTS_TEXT_ENTERED_REPS_SIZE],
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
) {
  const WorkoutExercise *at_exercise = &workouts->workouts[lifter].exercises[exercise];
  uint8_t sets = session->exercises[exercise].planned[lifter].sets;
  if (sets == 0) {
    snprintf(text, WORKOUTS_TEXT_ENTERED_REPS_SIZE, "not in workout");
    return;
  }
  if (at_exercise->sat_out && at_exercise->entered_set_count == 0) {
    snprintf(text, WORKOUTS_TEXT_ENTERED_REPS_SIZE, "sat out");
    return;
  }
  size_t length = 0;
  for (uint8_t set = 0; set < sets && set < SESSION_MAX_SETS; set++) {
    const char *separator = set == 0 ? "" : " ";
    int written = set < at_exercise->entered_set_count
      ? snprintf(
          &text[length],
          WORKOUTS_TEXT_ENTERED_REPS_SIZE - length,
          "%s%u",
          separator,
          at_exercise->entered_sets[set].reps % 100u
        )
      : snprintf(&text[length], WORKOUTS_TEXT_ENTERED_REPS_SIZE - length, "%s-", separator);
    length += (size_t)written;
  }
}

void workouts_text_format_entered_set_count(
  char text[WORKOUTS_TEXT_ENTERED_SET_COUNT_SIZE],
  uint8_t entered_set_count
) {
  if (entered_set_count == 0) {
    snprintf(text, WORKOUTS_TEXT_ENTERED_SET_COUNT_SIZE, "no sets");
  } else {
    snprintf(
      text,
      WORKOUTS_TEXT_ENTERED_SET_COUNT_SIZE,
      "%u %s",
      entered_set_count,
      entered_set_count == 1 ? "set" : "sets"
    );
  }
}

const char *workouts_text_finished_workout_place(const Workouts *workouts, uint8_t lifter) {
  if (workouts_entered_set_count(workouts, lifter) == 0) {
    return "no sets";
  }
  return workouts->received_by_phone[lifter] ? "on the phone" : "waiting";
}
