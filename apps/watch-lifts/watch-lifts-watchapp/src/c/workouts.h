#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"

// The workouts of a session's lifters as they are entered on the wrist: for
// each lifter, the sets entered at each exercise. Whose turn it is, which
// exercise and which set are read from the sets entered and never stored, so
// taking an entry back needs no bookkeeping. No pebble.h and no clock of its
// own: the caller passes now, in seconds since the epoch, and the host tests
// drive it (test/workouts.test.ts).

// How long workouts stay under way: 12 hours from the start. Past it nothing
// is entered (workouts_timed_out), so a set is never entered the next day
// against yesterday's start.
#define WORKOUTS_MAX_SECONDS (12 * 60 * 60)

// One set as entered: its reps, and when.
typedef struct {
  // Seconds after the workouts started, and later than every entry before it:
  // an entry made in the same second as the one before, or after the watch's
  // clock was set back, is a second after that one. So the entries have one
  // order, the one they were made in, and the latest is the one to take back.
  // WORKOUTS_MAX_SECONDS and a second for each entry there can be fit.
  uint16_t entered_after_seconds;
  uint8_t reps;
} EnteredSet;

// One lifter's sets at one exercise, in the order entered.
typedef struct {
  uint8_t entered_set_count;
  // The lifter takes no more turns at the exercise. The sets entered before
  // stay, and Strength judges the exercise on them; with none it is left
  // unjudged.
  bool sat_out;
  // Only meaningful when sat_out; an entry's time as entered_after_seconds is.
  uint16_t sat_out_after_seconds;
  EnteredSet entered_sets[SESSION_MAX_SETS];
} WorkoutExercise;

// One lifter's workout: what Strength writes as one WorkoutProcedure and its
// sets. By exercise index in the session.
typedef struct {
  WorkoutExercise exercises[SESSION_MAX_EXERCISES];
} Workout;

typedef enum {
  // The session is on the watch and nobody has pressed start.
  WorkoutsNotStarted = 0,
  // Sets are being entered.
  WorkoutsUnderway = 1,
  // Nothing more is entered or taken back.
  WorkoutsFinished = 2,
} WorkoutsPhase;

// Both lifters' workouts in one session.
typedef struct {
  WorkoutsPhase phase;
  // When start was pressed; every workout's start. Only meaningful past
  // WorkoutsNotStarted.
  uint32_t started_at;
  // By lifter index.
  Workout workouts[SESSION_MAX_LIFTERS];
  // By lifter index, and only meaningful when WorkoutsFinished: whether the
  // phone has confirmed it keeps the lifter's finished workout.
  bool received_by_phone[SESSION_MAX_LIFTERS];
} Workouts;

// The set to enter next.
typedef struct {
  uint8_t exercise;
  uint8_t lifter;
  // From 0: the lifter's entered_set_count at the exercise.
  uint8_t set;
} Turn;

// Something entered, as the menu names it before taking it back.
typedef enum {
  EntrySet = 0,
  EntrySitOut = 1,
} EntryKind;

typedef struct {
  EntryKind kind;
  uint8_t exercise;
  uint8_t lifter;
  // Only meaningful for EntrySet.
  uint8_t set;
  uint8_t reps;
} Entry;

// Where a lifter stands at one exercise.
typedef enum {
  // Fewer sets entered than asked for, and not sat out: the lifter takes
  // turns at the exercise.
  LifterHasSetsLeft = 0,
  LifterEnteredEverySet = 1,
  LifterSatOut = 2,
  // The lifter's planned workout lacks the exercise.
  LifterNotAsked = 3,
} LifterStanding;

// Empties workouts for a session just taken: WorkoutsNotStarted.
void workouts_reset(Workouts *workouts);

// WorkoutsNotStarted to WorkoutsUnderway, starting at now.
void workouts_start(Workouts *workouts, uint32_t now);

LifterStanding workouts_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
);

// The turn rule, in one place. The exercise is the first, in the session's
// order, at which some lifter has sets left (LifterHasSetsLeft). At it the
// turn is the lifter with sets left who has entered the fewest, the first
// lifter on a tie. So two lifters alternate from set 1, a lifter with more
// sets finishes them alone, and a lifter alone takes every turn. Returns
// false unless workouts are under way, and when no lifter has a set left at
// any exercise.
bool workouts_turn(const Session *session, const Workouts *workouts, Turn *turn);

// The turn once the current one's set is entered: whose line says to load
// next. Returns false when there is no current turn, or it is the last.
bool workouts_turn_after(const Session *session, const Workouts *workouts, Turn *turn);

// Enters the current turn's set at reps, which may be 0 and is at most the
// reps asked for. Returns false, entering nothing, for more reps than that,
// when there is no turn, and once workouts_timed_out.
bool workouts_enter_set(const Session *session, Workouts *workouts, uint8_t reps, uint32_t now);

// lifter sits out the current turn's exercise from here on. Returns false,
// changing nothing, unless the lifter has sets left there, and where
// workouts_enter_set would.
bool workouts_sit_out(const Session *session, Workouts *workouts, uint8_t lifter, uint32_t now);

// The latest set or sit-out entered, whichever exercise it is at. Returns
// false when nothing is entered.
bool workouts_last_entry(const Session *session, const Workouts *workouts, Entry *entry);

// When workouts_last_entry was entered, in seconds since the epoch: the
// moment the turn became the one it is. Returns false when nothing is
// entered.
bool workouts_last_entered_at(
  const Session *session,
  const Workouts *workouts,
  uint32_t *entered_at
);

// Takes workouts_last_entry back, as if it had not been entered: the turn
// returns to where it was. Returns false, changing nothing, unless workouts
// are under way with something entered.
bool workouts_take_back_last_entry(const Session *session, Workouts *workouts);

// Whether workouts are under way and now is more than WORKOUTS_MAX_SECONDS
// after started_at. The watch then finishes them (workouts_finish) before
// anything else, at start and at any press.
bool workouts_timed_out(const Workouts *workouts, uint32_t now);

// WorkoutsUnderway to WorkoutsFinished, whatever sets are left. With no set
// entered by anyone there is nothing to keep, and workouts are reset to
// WorkoutsNotStarted.
void workouts_finish(Workouts *workouts);

// When the last set was entered; every workout's end. started_at when none
// is.
uint32_t workouts_ended_at(const Workouts *workouts);

// How many sets lifter entered, over every exercise. A lifter with none has
// no workout.
uint8_t workouts_entered_set_count(const Workouts *workouts, uint8_t lifter);

// Marks lifter's finished workout as one the phone has confirmed it keeps.
// Returns false, changing nothing, unless workouts are finished and the
// lifter has a workout: a set entered.
bool workouts_mark_received_by_phone(Workouts *workouts, uint8_t lifter);

// Whether workouts are finished and the phone has confirmed every lifter's
// who has one. Nothing on the watch is then the only copy.
bool workouts_all_received_by_phone(const Workouts *workouts);
