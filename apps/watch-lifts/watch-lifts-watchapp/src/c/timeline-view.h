#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "timeline.h"
#include "workouts.h"

// Where the lifters are on the timeline, what it asks them, and what each
// press does. No pebble.h, and the host tests drive it
// (test/timeline-view.test.ts); windows/timeline-window.c draws it.

typedef enum {
  QuestionNone = 0,
  // How many reps the set under way comes to: it is up from the start of the
  // set to its end.
  QuestionRepsOfStartedSet,
  // How many reps a set already entered was, to change them.
  QuestionRepsOfEnteredSet,
  // Whether to take back a sit-out: there is nothing else to change about it.
  QuestionTakeBackSitOut,
  QuestionWearer,
  QuestionFinish,
} TimelineQuestion;

typedef struct {
  // The index in the timeline's stops of the one on the card.
  uint16_t cursor;
  // What is asked about that stop.
  TimelineQuestion question;
  // The answer so far to a question of reps.
  uint8_t reps;
  // One Up past the reps asked for, the answer is something else: to sit the
  // exercise out for the set under way, and to take back a set entered.
  // reps is then the reps asked for.
  bool answers_other_than_reps;
  // The answer so far to QuestionWearer: a lifter, by index.
  uint8_t wearer;
} TimelineView;

typedef enum {
  PressSelect = 0,
  PressUp = 1,
  PressDown = 2,
  PressBack = 3,
  HoldUp = 4,
  HoldDown = 5,
} TimelinePress;

// What Select does to the stop on the card while nothing is asked. The side
// bar's icon says it.
typedef enum {
  SelectDoesNothing = 0,
  // Starts the workouts, at the exercise on the card when it is one's; two
  // lifters are first asked who has the watch on.
  SelectStartsWorkouts,
  // Asks who has the watch on from now on.
  SelectChangesWearer,
  SelectStartsSet,
  // Puts the card's exercise under way.
  SelectChoosesExercise,
  // Asks what to change the entry to.
  SelectChangesEntry,
  // Asks whether to finish.
  SelectFinishes,
} TimelineSelect;

// What a press does beyond the view, by the function of state.h that does it.
typedef enum {
  ActNone = 0,
  ActLeaveApp,
  // With has_exercise, state_choose_exercise follows state_start_workouts.
  ActStartWorkouts,
  ActChangeWearer,
  ActChooseExercise,
  ActStartSet,
  ActCancelSetStart,
  ActEnterSet,
  ActSitOut,
  ActChangeReps,
  ActTakeBackEntry,
  ActFinishWorkouts,
} TimelineActKind;

typedef struct {
  TimelineActKind kind;
  // For ActStartWorkouts and ActChangeWearer.
  uint8_t wearer;
  // For ActStartWorkouts.
  bool has_exercise;
  // For ActChooseExercise, and ActStartWorkouts when has_exercise.
  uint8_t exercise;
  // For ActEnterSet and ActChangeReps.
  uint8_t reps;
  // For ActSitOut.
  uint8_t lifter;
  // For ActChangeReps and ActTakeBackEntry.
  Entry entry;
} TimelineAct;

// The view as the app opens and after every act: the stop that is now, with
// the reps of the set under way asked, from the reps asked for, when one is.
TimelineView timeline_view_make(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline
);

// The reps the set of stop was asked for: an entry's or a turn's.
uint8_t timeline_view_reps_asked_for(const Session *session, const Stop *stop);

TimelineSelect timeline_view_select(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  const TimelineView *view
);

// Makes press on view and returns what else it does. The timeline and the view
// are out of date once that is done: make both again.
//
// With nothing asked, Up and Down go a stop back and on, and held to the next
// exercise's heading, now, the start or the finish; Back returns to now, and
// at now leaves the app; Select does timeline_view_select. With something
// asked, Up and Down change the answer, a held one like a press; Select gives
// it; Back asks no more, and cancels the start of the set under way.
//
// wearer_offered is where QuestionWearer starts (state_wearer_to_offer).
TimelineAct timeline_view_press(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  uint8_t wearer_offered,
  TimelinePress press,
  TimelineView *view
);
