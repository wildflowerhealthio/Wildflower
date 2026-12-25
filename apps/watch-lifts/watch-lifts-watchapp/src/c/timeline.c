#include <stdbool.h>

#include "timeline.h"

static void prv_add_stop(Timeline *timeline, Stop stop) {
  timeline->stops[timeline->stop_count++] = stop;
}

static bool prv_is_at_exercise(const Stop *stop, uint8_t exercise) {
  switch (stop->kind) {
    case StopExercise:
      return stop->exercise == exercise;
    case StopEntry:
      return stop->entry.exercise == exercise;
    case StopTurn:
      return stop->turn.exercise == exercise;
    case StopStart:
    case StopFinish:
      return false;
  }
  return false;
}

// Adds a stop at exercise, under a new heading unless the stop before is at it
// too.
static void prv_add_stop_at_exercise(Timeline *timeline, uint8_t exercise, Stop stop) {
  if (
    timeline->stop_count == 0 ||
    !prv_is_at_exercise(&timeline->stops[timeline->stop_count - 1], exercise)
  ) {
    prv_add_stop(timeline, (Stop){ .kind = StopExercise, .exercise = exercise });
  }
  prv_add_stop(timeline, stop);
}

// The first stop that is neither an entry nor a heading: the start, else the
// current turn, else the finish.
static uint16_t prv_find_now(const Timeline *timeline) {
  uint16_t now = 0;
  while (timeline->stops[now].kind == StopEntry || timeline->stops[now].kind == StopExercise) {
    now++;
  }
  return now;
}

void timeline_make(const Session *session, const Workouts *workouts, Timeline *timeline) {
  timeline->stop_count = 0;
  if (workouts->phase == WorkoutsNotStarted) {
    prv_add_stop(timeline, (Stop){ .kind = StopStart });
  }
  EntriesPassed entries_passed = { 0 };
  Entry entry;
  while (workouts_next_entry(session, workouts, &entries_passed, &entry)) {
    prv_add_stop_at_exercise(timeline, entry.exercise, (Stop){ .kind = StopEntry, .entry = entry });
  }
  TurnsPassed turns_passed = { 0 };
  Turn turn;
  while (workouts_next_turn(session, workouts, &turns_passed, &turn)) {
    prv_add_stop_at_exercise(timeline, turn.exercise, (Stop){ .kind = StopTurn, .turn = turn });
  }
  prv_add_stop(timeline, (Stop){ .kind = StopFinish });
  timeline->now = prv_find_now(timeline);
}
