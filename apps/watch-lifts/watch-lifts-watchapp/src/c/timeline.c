#include "timeline.h"

static void prv_add_stop(Timeline *timeline, Stop stop) {
  timeline->stops[timeline->stop_count++] = stop;
}

StopPlace timeline_stop_place(const Timeline *timeline, uint16_t index) {
  if (index == timeline->now) {
    return CurrentStop;
  }
  return index < timeline->now ? PastStop : StopToCome;
}

bool timeline_stop_exercise(const Stop *stop, uint8_t *exercise) {
  switch (stop->kind) {
    case StopExercise:
      *exercise = stop->exercise;
      return true;
    case StopEntry:
      *exercise = stop->entry.exercise;
      return true;
    case StopTurn:
      *exercise = stop->turn.exercise;
      return true;
    case StopStart:
    case StopFinish:
      return false;
  }
  return false;
}

// Adds a stop at exercise, under a new heading unless the stop before, the
// start at first, is at it too.
static void prv_add_stop_at_exercise(Timeline *timeline, uint8_t exercise, Stop stop) {
  uint8_t exercise_before;
  const Stop *stop_before = &timeline->stops[timeline->stop_count - 1];
  if (!timeline_stop_exercise(stop_before, &exercise_before) || exercise_before != exercise) {
    prv_add_stop(timeline, (Stop){ .kind = StopExercise, .exercise = exercise });
  }
  prv_add_stop(timeline, stop);
}

void timeline_make(const Session *session, const Workouts *workouts, Timeline *timeline) {
  timeline->stop_count = 0;
  prv_add_stop(timeline, (Stop){ .kind = StopStart });
  EntriesPassed entries_passed = { 0 };
  Entry entry;
  while (workouts_next_entry(session, workouts, &entries_passed, &entry)) {
    prv_add_stop_at_exercise(timeline, entry.exercise, (Stop){ .kind = StopEntry, .entry = entry });
  }
  bool has_turn = false;
  uint16_t current_turn = 0;
  TurnsPassed turns_passed = { 0 };
  Turn turn;
  while (workouts_next_turn(session, workouts, &turns_passed, &turn)) {
    prv_add_stop_at_exercise(timeline, turn.exercise, (Stop){ .kind = StopTurn, .turn = turn });
    if (!has_turn) {
      has_turn = true;
      current_turn = timeline->stop_count - 1;
    }
  }
  prv_add_stop(timeline, (Stop){ .kind = StopFinish });
  if (workouts->phase == WorkoutsNotStarted) {
    timeline->now = 0;
  } else {
    timeline->now = has_turn ? current_turn : timeline->stop_count - 1;
  }
}
