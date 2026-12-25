#include <stdio.h>

#include "session-text.h"

void session_text_format_load(char text[SESSION_TEXT_LOAD_SIZE], Load load) {
  snprintf(text, SESSION_TEXT_LOAD_SIZE, "%u%s", load.halves / 2u, load.halves % 2 ? ".5" : "");
}

void session_text_format_quarters(char text[SESSION_TEXT_QUARTERS_SIZE], uint16_t quarters) {
  static const char *const fractions[] = { "", ".25", ".5", ".75" };
  snprintf(text, SESSION_TEXT_QUARTERS_SIZE, "%u%s", quarters / 4u, fractions[quarters % 4]);
}

void session_text_format_lifters(char text[SESSION_TEXT_LIFTERS_SIZE], const Session *session) {
  if (session->lifter_count == 1) {
    snprintf(text, SESSION_TEXT_LIFTERS_SIZE, "%s", session->lifter_names[0]);
  } else {
    snprintf(
      text,
      SESSION_TEXT_LIFTERS_SIZE,
      "%s and %s",
      session->lifter_names[0],
      session->lifter_names[1]
    );
  }
}

void session_text_format_unit_and_bar(
  char text[SESSION_TEXT_UNIT_AND_BAR_SIZE],
  const Session *session
) {
  char bar[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(bar, session->bar);
  snprintf(
    text,
    SESSION_TEXT_UNIT_AND_BAR_SIZE,
    "%s, %s bar",
    session->unit == LoadUnitKilogram ? "kg" : "lb",
    bar
  );
}

// Whether every lifter with sets at the exercise is asked for the same sets
// x reps; shared is then theirs.
static bool prv_shared_sets_and_reps(
  const Session *session,
  uint8_t exercise,
  const PlannedExercise **shared
) {
  *shared = NULL;
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    const PlannedExercise *planned = &session->exercises[exercise].planned[lifter];
    if (planned->sets == 0) {
      continue;
    }
    if (*shared == NULL) {
      *shared = planned;
    } else if (planned->sets != (*shared)->sets || planned->reps != (*shared)->reps) {
      return false;
    }
  }
  return *shared != NULL;
}

static void prv_format_sets_and_reps(
  char text[SESSION_TEXT_SETS_AND_REPS_SIZE],
  const PlannedExercise *planned
) {
  // The caps keep both within two digits; the remainders hold the text to its
  // size whatever a caller passes.
  snprintf(
    text,
    SESSION_TEXT_SETS_AND_REPS_SIZE,
    "%ux%u",
    planned->sets % 10u,
    planned->reps % 100u
  );
}

void session_text_format_shared_sets_and_reps(
  char text[SESSION_TEXT_SETS_AND_REPS_SIZE],
  const Session *session,
  uint8_t exercise
) {
  const PlannedExercise *shared;
  if (prv_shared_sets_and_reps(session, exercise, &shared)) {
    prv_format_sets_and_reps(text, shared);
  } else {
    text[0] = '\0';
  }
}

void session_text_format_planned(
  char text[SESSION_TEXT_PLANNED_SIZE],
  const Session *session,
  uint8_t exercise,
  uint8_t lifter
) {
  const PlannedExercise *planned = &session->exercises[exercise].planned[lifter];
  if (planned->sets == 0) {
    snprintf(text, SESSION_TEXT_PLANNED_SIZE, "-");
    return;
  }
  char load[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(load, planned->load);
  const PlannedExercise *shared;
  if (prv_shared_sets_and_reps(session, exercise, &shared)) {
    snprintf(text, SESSION_TEXT_PLANNED_SIZE, "%s", load);
  } else {
    char sets_and_reps[SESSION_TEXT_SETS_AND_REPS_SIZE];
    prv_format_sets_and_reps(sets_and_reps, planned);
    snprintf(text, SESSION_TEXT_PLANNED_SIZE, "%s %s", load, sets_and_reps);
  }
}

void session_text_format_per_side(
  char text[SESSION_TEXT_PER_SIDE_SIZE],
  const Session *session,
  Load load
) {
  LoadPerSide per_side = session_load_per_side(session, load);
  if (per_side.below_bar) {
    snprintf(text, SESSION_TEXT_PER_SIDE_SIZE, "less than the bar");
    return;
  }
  char quarters[SESSION_TEXT_QUARTERS_SIZE];
  session_text_format_quarters(quarters, per_side.quarters);
  snprintf(text, SESSION_TEXT_PER_SIDE_SIZE, "%s/side", quarters);
}

void session_text_format_exercises_shown(
  char text[SESSION_TEXT_EXERCISES_SHOWN_SIZE],
  uint8_t first,
  uint8_t shown_count,
  uint8_t exercise_count
) {
  if (shown_count >= exercise_count) {
    text[0] = '\0';
    return;
  }
  // The remainders keep each count to the one digit the caps give it.
  snprintf(
    text,
    SESSION_TEXT_EXERCISES_SHOWN_SIZE,
    "%u-%u of %u",
    (first + 1u) % 10u,
    ((unsigned)first + shown_count) % 10u,
    exercise_count % 10u
  );
}
