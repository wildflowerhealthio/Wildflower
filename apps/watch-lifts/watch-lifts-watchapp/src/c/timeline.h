#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// The workouts as one line of stops: what has been entered, the turn now, and
// what is to come. Derived from the session and the workouts every time and
// never stored, so it can't disagree with them. No pebble.h, and the host
// tests drive it (test/timeline.test.ts).

typedef enum {
  // Starting the workouts.
  StopStart = 0,
  // The heading of the stops after it, which are all at one exercise.
  StopExercise = 1,
  // A set or a sit-out entered.
  StopEntry = 2,
  // A set to enter: the current turn's, or one to come.
  StopTurn = 3,
  // Finishing the workouts.
  StopFinish = 4,
} StopKind;

typedef struct {
  StopKind kind;
  // Only meaningful for StopExercise.
  uint8_t exercise;
  // Only meaningful for StopEntry. What workouts_change_reps and
  // workouts_take_back_entry take.
  Entry entry;
  // Only meaningful for StopTurn.
  Turn turn;
} Stop;

// Room for every stop of any session. An entry or a turn takes up one of the
// sets asked for, a sit-out one of those it leaves out, and each has at most
// one heading; then the start and the finish.
#define TIMELINE_MAX_STOPS (2 * SESSION_MAX_LIFTERS * SESSION_MAX_EXERCISES * SESSION_MAX_SETS + 2)

// Over 2 KB, more than the watch's stack has to spare: keep it on the heap or
// static.
typedef struct {
  uint16_t stop_count;
  // The index in stops of the stop that is now. Those before it are past, and
  // those after it to come. An exercise's heading comes before its first set,
  // so the current turn's can be among the past ones.
  uint16_t now;
  Stop stops[TIMELINE_MAX_STOPS];
} Timeline;

// Where a stop is from now.
typedef enum {
  PastStop = 0,
  CurrentStop = 1,
  StopToCome = 2,
} StopPlace;

StopPlace timeline_stop_place(const Timeline *timeline, uint16_t index);

// The exercise stop is at. Returns false for the start and the finish, which
// are at none.
bool timeline_stop_exercise(const Stop *stop, uint8_t *exercise);

// Fills timeline with the stops, in order:
//   - the start, which is now before the workouts are started;
//   - each entry, in the order made (workouts_next_entry);
//   - each turn left, in the order the turn rule gives them if every set is
//     entered (workouts_next_turn). While workouts are under way the first is
//     now;
//   - the finish, which is now when no turn is left or workouts are finished.
// Wherever the exercise is not that of the stop before, its heading comes
// first.
void timeline_make(const Session *session, const Workouts *workouts, Timeline *timeline);
