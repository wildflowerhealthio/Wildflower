#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"

// The workouts of a session's lifters as they are entered on the wrist: for
// each lifter, the sets entered at each exercise, and beside them the exercise
// the lifters chose. Whose turn it is, which exercise and which set are read
// from those every time and never stored. No pebble.h and no clock of its own:
// the caller passes now, in seconds since the epoch, and the host tests drive
// it (test/workouts.test.ts).

// How long workouts stay under way: 12 hours from the start. Past it nothing
// is entered (workouts_timed_out), so a set is never entered the next day
// against yesterday's start.
#define WORKOUTS_MAX_SECONDS (12 * 60 * 60)

// How many seconds a set can be kept as having taken. One started and ended
// sooner was entered after the fact, with two quick presses, and one ended
// later is one whose lifter forgot to: how long either took is not known. Nor
// is it for one whose entry was moved a second on (entered_after_seconds), as
// one made in the same second as another entry is, nor for one the watch's
// clock was set back around. So a set of a known time lies within the workouts,
// started no sooner than the set or warm-up before it was entered; and so does
// a warm-up of a known time.
#define SET_MIN_TOOK_SECONDS 5
#define SET_MAX_TOOK_SECONDS 255
// How many seconds a warm-up can be kept as having taken: longer than a set
// can, and otherwise as a set's. One ended later was left running.
#define WARM_UP_MAX_TOOK_SECONDS (60 * 60)

// Who had the watch on when a set was started, as its lifter sees it. It says
// nothing of when that was: SetWearerWasItsLifter stands on a set whose
// took_seconds is not known too, so what was measured during a set is its
// lifter's only where both are known.
typedef enum {
  // The set was not started on the watch, or nobody had said who has it on.
  SetWearerNotKnown = 0,
  SetWearerWasItsLifter = 1,
  SetWearerWasTheOther = 2,
} SetWearer;

// One set as entered: its reps, when, how long it took and who had the watch
// on.
typedef struct {
  // Seconds after the workouts started, and later than every entry standing
  // when it was made: an entry made in the same second as the latest, or after
  // the watch's clock was set back, is a second after that one. So the entries
  // have one order, the one they were made in. Past WORKOUTS_MAX_SECONDS there
  // is room for thousands of entries a second apart.
  uint16_t entered_after_seconds;
  uint8_t reps;
  // SET_MIN_TOOK_SECONDS to SET_MAX_TOOK_SECONDS, or 0 when it is not known.
  uint8_t took_seconds;
  SetWearer wearer;
} EnteredSet;

// A lifter's warm-up before their first set at one exercise: started and ended
// on the watch as a set is, with nothing counted in it. Not one of the sets:
// it is no workout, and goes to the phone only as its end and how long it
// took, which the page writes the heart rate over.
typedef struct {
  bool is_entered;
  // When it was ended, as EnteredSet's entered_after_seconds.
  uint16_t entered_after_seconds;
  // SET_MIN_TOOK_SECONDS to WARM_UP_MAX_TOOK_SECONDS, or 0 when it is not
  // known, as a set's is not.
  uint16_t took_seconds;
} EnteredWarmUp;

// One lifter's sets at one exercise, in the order entered, and the warm-up
// before them. What is past the count, the time of a sit-out there is none of
// and a warm-up not entered are zero, so workouts with the same entries are the
// same bytes however they were reached.
typedef struct {
  uint8_t entered_set_count;
  // The lifter takes no more turns at the exercise. The sets entered before
  // stay, and Strength judges the exercise on them; with none it is left
  // unjudged.
  bool sat_out;
  // Only meaningful when sat_out; an entry's time as entered_after_seconds is.
  uint16_t sat_out_after_seconds;
  EnteredSet entered_sets[SESSION_MAX_SETS];
  // Entered before the first of them, if at all.
  EnteredWarmUp warm_up;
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

// The set to enter next (workouts_turn), or one a lifter can start in its
// place (workouts_turn_of_lifter).
typedef struct {
  uint8_t exercise;
  uint8_t lifter;
  // From 0: the lifter's entered_set_count at the exercise.
  uint8_t set;
} Turn;

// A set the lifter is doing, or their warm-up before one: started, and not
// ended yet.
typedef struct {
  // Which set it is, and whose: either lifter can start theirs, whoever's turn
  // it was. For a warm-up, the lifter's first set at the exercise, which it is
  // before.
  Turn turn;
  // Seconds since the epoch.
  uint32_t started_at;
  bool is_warm_up;
} StartedSet;

// Both lifters' workouts in one session.
typedef struct {
  WorkoutsPhase phase;
  // When start was pressed; every workout's start. Only meaningful past
  // WorkoutsNotStarted.
  uint32_t started_at;
  // The exercise the lifters chose to do, by index in the session: the one
  // under way while a lifter has sets left there. Entering a set keeps it, and
  // so does the last one there, after which the session's order says what is
  // next. Stored because nothing entered says it before the first set there.
  bool has_chosen_exercise;
  // Only meaningful when has_chosen_exercise, and otherwise 0.
  uint8_t chosen_exercise;
  // The lifter who has the watch on, by index, as the lifters said
  // (workouts_wearer). Nobody has in workouts an earlier build started.
  bool has_wearer;
  // Only meaningful when has_wearer, and otherwise 0.
  uint8_t wearer;
  // The set started last, until it is entered, sat out or cancelled. Read it
  // through workouts_started_set.
  bool has_started_set;
  // Only meaningful when has_started_set, and otherwise zero.
  StartedSet started_set;
  // By lifter index.
  Workout workouts[SESSION_MAX_LIFTERS];
  // By lifter index, and only meaningful when WorkoutsFinished: whether the
  // phone has confirmed it keeps the lifter's finished workout.
  bool received_by_phone[SESSION_MAX_LIFTERS];
} Workouts;

// Something entered.
typedef enum {
  EntrySet = 0,
  EntrySitOut = 1,
  EntryWarmUp = 2,
} EntryKind;

typedef struct {
  EntryKind kind;
  uint8_t exercise;
  uint8_t lifter;
  // Only meaningful for EntrySet: its place among the lifter's sets at the
  // exercise, from 0, and its reps.
  uint8_t set;
  uint8_t reps;
  // Only meaningful for EntrySet and EntryWarmUp: EnteredSet's or
  // EnteredWarmUp's.
  uint16_t took_seconds;
  // As EnteredSet's.
  uint16_t entered_after_seconds;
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

// WorkoutsNotStarted to WorkoutsUnderway, starting at now with the watch on
// wearer.
void workouts_start(Workouts *workouts, uint8_t wearer, uint32_t now);

// Who has the watch on: a lifter alone, and otherwise the lifter last said to.
// Returns false when neither tells.
bool workouts_wearer(const Session *session, const Workouts *workouts, uint8_t *wearer);

// wearer has the watch on from now on; the sets started before keep who had it
// on then. Returns false, changing nothing, for a lifter the session lacks,
// and where workouts_choose_exercise would for any exercise.
bool workouts_change_wearer(
  const Session *session,
  Workouts *workouts,
  uint8_t wearer,
  uint32_t now
);

LifterStanding workouts_lifter_standing(
  const Session *session,
  const Workouts *workouts,
  uint8_t exercise,
  uint8_t lifter
);

// The turn rule, in one place. The exercise under way is the chosen one while
// some lifter has sets left there (LifterHasSetsLeft), and otherwise the
// first, in the session's order, at which some lifter has. At it the turn is
// that of the set under way (workouts_started_set), or when none is, of the
// lifter with sets left who has entered the fewest, a warm-up before any set
// counting as half of one. On a tie it is whoever entered the first set there,
// and before that set whoever entered the first warm-up there; before either,
// whoever entered the first set at the exercise the lifters did last; and
// before any set, the first lifter. So two lifters alternate from set 1 in the
// order they chose, the other's warm-up is offered after one lifter's, a
// lifter with more sets finishes them alone, and a lifter alone takes every
// turn. Returns false unless workouts are under way, and when no lifter has a
// set left at any exercise.
bool workouts_turn(const Session *session, const Workouts *workouts, Turn *turn);

// The set lifter can start now (workouts_start_set): their next at the
// exercise under way, whether or not the turn is theirs. Returns false where
// workouts_turn does, and when the lifter has no sets left there.
bool workouts_turn_of_lifter(
  const Session *session,
  const Workouts *workouts,
  uint8_t lifter,
  Turn *turn
);

// The exercise the lifters are doing: that of the set under way, and otherwise
// the turn's, when they chose it or did the last thing entered there. Returns
// false where workouts_turn does, and once an exercise is done, until they
// choose the next or start a set there.
bool workouts_exercise_under_way(
  const Session *session,
  const Workouts *workouts,
  uint8_t *exercise
);

// The lifters do exercise now, leaving the one under way with the sets entered
// there. Returns false, changing nothing, unless some lifter has sets left at
// exercise, while a set is under way, and where nothing can be entered: unless
// workouts are under way, and once workouts_timed_out.
bool workouts_choose_exercise(
  const Session *session,
  Workouts *workouts,
  uint8_t exercise,
  uint32_t now
);

// lifter starts their set at the exercise under way, in turn or not: the turn
// is then theirs until it is ended or cancelled. Returns false, changing
// nothing, where workouts_turn_of_lifter does, while a set is under way, and
// once workouts_timed_out.
bool workouts_start_set(const Session *session, Workouts *workouts, uint8_t lifter, uint32_t now);

// Whether lifter can start a warm-up now: they can start their first set at
// the exercise under way (workouts_turn_of_lifter), and have entered no
// warm-up there.
bool workouts_can_warm_up(const Session *session, const Workouts *workouts, uint8_t lifter);

// lifter starts their warm-up at the exercise under way: it is under way as a
// set is (workouts_started_set, is_warm_up) until it is entered or cancelled.
// Returns false, changing nothing, unless workouts_can_warm_up, while a set or
// a warm-up is under way, and once workouts_timed_out.
bool workouts_start_warm_up(
  const Session *session,
  Workouts *workouts,
  uint8_t lifter,
  uint32_t now
);

// Ends the warm-up under way and enters it, with how long it took as a set's
// is kept. Returns false, entering nothing, when none is under way and once
// workouts_timed_out.
bool workouts_enter_warm_up(const Session *session, Workouts *workouts, uint32_t now);

// The set under way, or warm-up: the one started, while it is still its
// lifter's next at the exercise under way, and for a warm-up while they have
// entered none there. A start whose set or warm-up has since been entered,
// which is what a restart finds when the entry was persisted and the end of
// the start was not, is none under way.
bool workouts_started_set(
  const Session *session,
  const Workouts *workouts,
  StartedSet *started_set
);

// The set or warm-up under way was not started after all. Returns false,
// changing nothing, when none is.
bool workouts_cancel_set_start(const Session *session, Workouts *workouts);

// Enters the turn's set at reps, from 0 to SESSION_MAX_REPS: a lifter
// can do more than the reps asked for. When it was started
// (workouts_start_set) that is its end, and it is kept with how long it took
// and who had the watch on. Returns false, entering nothing, for more reps than
// that, when there is no turn, while a warm-up is under way, and once
// workouts_timed_out.
bool workouts_enter_set(const Session *session, Workouts *workouts, uint8_t reps, uint32_t now);

// lifter sits out the current turn's exercise from here on, and with it a set
// of theirs under way. Returns false, changing nothing, unless the lifter has
// sets left there, and where workouts_enter_set would.
bool workouts_sit_out(const Session *session, Workouts *workouts, uint8_t lifter, uint32_t now);

// The latest set, sit-out or warm-up entered, whichever exercise it is at.
// Returns false when nothing is entered.
bool workouts_last_entry(const Session *session, const Workouts *workouts, Entry *entry);

// When workouts_last_entry was entered, in seconds since the epoch. Returns
// false when nothing is entered.
bool workouts_last_entered_at(
  const Session *session,
  const Workouts *workouts,
  uint32_t *entered_at
);

// How far a walk of the entries has come (workouts_next_entry): by lifter and
// exercise index, how many entries it has passed.
typedef struct {
  uint8_t entry_counts[SESSION_MAX_LIFTERS][SESSION_MAX_EXERCISES];
} EntriesPassed;

// Walks the entries in the order they were made, across exercises: the first
// from a passed of { 0 }, and the one after on each call. Returns false after
// the last.
bool workouts_next_entry(
  const Session *session,
  const Workouts *workouts,
  EntriesPassed *passed,
  Entry *entry
);

// Changes the reps of a set already entered, at any exercise. When it was
// entered, how long it took and who had the watch on stay. entry is the set as
// a walk or workouts_last_entry gives it; its place and its time must match, so
// an Entry read before another was taken back never changes the set now in its
// place. Returns false, changing nothing, for more than SESSION_MAX_REPS, a
// sit-out or a set not entered, while a set is under way, unless workouts are
// under way, and once workouts_timed_out.
bool workouts_change_reps(
  const Session *session,
  Workouts *workouts,
  const Entry *entry,
  uint8_t reps,
  uint32_t now
);

// Takes entry back, as if it had not been entered. It is matched as
// workouts_change_reps matches a set, so an Entry already taken back is
// refused. The lifter's sets after it at the exercise move up one, keeping
// their times; a warm-up taken back can be taken again until their first set
// there. Taking back workouts_last_entry makes its exercise the one
// under way, and so does taking back an earlier one while none is; otherwise the
// exercise under way stays (workouts_exercise_under_way). Returns false,
// changing nothing, for something not entered, while a set is under way, unless
// workouts are under way, and once workouts_timed_out.
bool workouts_take_back_entry(
  const Session *session,
  Workouts *workouts,
  const Entry *entry,
  uint32_t now
);

// Whether workouts are under way and now is more than WORKOUTS_MAX_SECONDS
// after started_at. The watch then finishes them (workouts_finish) before
// anything else, at start and at any press.
bool workouts_timed_out(const Workouts *workouts, uint32_t now);

// WorkoutsUnderway to WorkoutsFinished, whatever sets are left. With no set
// entered by anyone there is nothing to keep, a warm-up being no workout, and
// workouts are reset to WorkoutsNotStarted.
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
