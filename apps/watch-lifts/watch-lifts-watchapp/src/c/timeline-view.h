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

// A lifter as the wearer of the watch, or nobody yet.
typedef struct {
  bool has_lifter;
  // By index. Only meaningful when has_lifter.
  uint8_t lifter;
} WearerAnswer;

typedef struct {
  // The index in the timeline's stops of the one on the card.
  uint16_t cursor;
  // What is asked about that stop.
  TimelineQuestion question;
  // The answer so far to a question of reps.
  uint8_t reps;
  // One Down below 0, the answer is something else: to sit the exercise out for
  // the set under way, and to take back a set entered. reps is then 0.
  bool answers_other_than_reps;
  // The answer so far to QuestionWearer. Until there is one Select does
  // nothing: nobody has the watch on because a press meant for something else
  // said so.
  WearerAnswer wearer;
  // Whether Select does nothing for now. It is set where the second half of a
  // double press, or one press too many, would do what can't be undone or is
  // hard to notice: as the finish becomes the stop that is now, as "Finish?"
  // is asked, as who has the watch on is asked with a lifter already chosen,
  // and as the answer becomes one other than reps. The window clears it once a
  // second has passed without a Select, and a press that moves on or chooses
  // clears it too.
  bool ignores_select;
  // Whether that second starts now, again if it was running: ignores_select was
  // set by the press just made, or that was a Select it ignored. So a run of
  // presses with no pause does nothing however long it is.
  bool starts_ignoring_select;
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
  // For ActStartSet and ActSitOut.
  uint8_t lifter;
  // For ActChangeReps and ActTakeBackEntry.
  Entry entry;
} TimelineAct;

// Whether Select gives an answer to what is asked: there is one, whichever it
// is, but for who has the watch on, until a lifter is chosen.
bool timeline_view_has_answer(const TimelineView *view);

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
// asked, Up and Down change the answer, Select gives it, and Back asks no more
// and cancels the start of the set under way. Held in a question of reps, Down
// goes straight below 0, and Up from there back to the reps the question
// started at; any other press held counts as one, so a slow press is not lost.
//
// wearer_offered is where QuestionWearer starts (state_wearer_to_offer). From
// nobody, Up chooses the first lifter and Down the second.
TimelineAct timeline_view_press(
  const Session *session,
  const Workouts *workouts,
  const Timeline *timeline,
  WearerAnswer wearer_offered,
  TimelinePress press,
  TimelineView *view
);
