#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workout-log.h"
#include "workouts.h"

// Where the lifters are in the log, what they are changing there, and what each
// press does. No pebble.h, and the host tests drive it (test/log-view.test.ts);
// windows/log-window.c draws it.

// What the lifters are changing in a line of the log.
typedef enum {
  EditNothing = 0,
  // The reps of a set entered.
  EditReps,
  // Whether a sit-out stands: there is nothing else to change about it.
  EditSitOut,
  // Whether a warm-up stands, the same way.
  EditWarmUp,
  // Who has the watch on.
  EditWearer,
} LogEdit;

// Over 2 KB, as WorkoutLog is: keep it on the heap or static.
typedef struct {
  WorkoutLog log;
  LogAsked asked;
  // Which session it is asked of. Only meaningful for AskedToTakeNewPlan.
  uint8_t asked_session_id[SESSION_ID_SIZE];
  // Whether the line above the plan asked it, which the lifters go back to
  // when they keep lifting. Only meaningful for AskedToCancel.
  bool is_asked_from_top;
  // The index of the stop the lifters are at (workout_log_stop).
  uint16_t cursor;
  // Of the line the cursor is at.
  LogEdit edit;
  // The reps so far, of the set under way and for EditReps.
  uint8_t reps;
  // One Down below 0, the answer is something else: to sit the exercise out for
  // the set under way, and to take back a set entered. reps is then 0.
  bool answers_other_than_reps;
  // The answer so far to EditWearer. Until there is one Select does nothing.
  WearerAnswer wearer;
  // Whether Select does nothing for now. It is set where the second half of a
  // double press, or one press too many, would do what can't be undone or is
  // hard to notice: as the cursor comes to finishing once every set is done, or
  // to the lifter offered as the wearer, as anything else is asked, as a question
  // closes without a press, and as the answer becomes one other than reps. The window
  // clears it once a second has passed without a Select, and a press that moves
  // on or changes the answer clears it too.
  bool ignores_select;
  // Whether that second starts now, again if it was running: ignores_select was
  // set by the press just made, or that was a Select it ignored. So a run of
  // presses with no pause does nothing however long it is.
  bool starts_ignoring_select;
} LogView;

typedef enum {
  PressSelect = 0,
  PressUp = 1,
  PressDown = 2,
  PressBack = 3,
  HoldUp = 4,
  HoldDown = 5,
} LogPress;

// What Select does where the cursor is. The side bar's icon says it.
typedef enum {
  SelectDoesNothing = 0,
  // Starts the workouts or a set.
  SelectStarts,
  // Takes the choice, or gives the answer.
  SelectAnswers,
  // Changes what is in the line.
  SelectChanges,
} LogSelect;

// What a press does beyond the view, by the function of state.h that does it.
typedef enum {
  ActNone = 0,
  ActLeaveApp,
  ActStartWorkouts,
  ActChangeWearer,
  ActChooseExercise,
  ActStartSet,
  ActStartWarmUp,
  // Cancels the start of the set or warm-up under way.
  ActCancelSetStart,
  ActEnterSet,
  ActEnterWarmUp,
  ActSitOut,
  ActChangeReps,
  ActTakeBackEntry,
  ActFinishWorkouts,
  ActRefuseWaitingSession,
  ActTakeWaitingSession,
  ActDiscardFinishedWorkouts,
  ActCancelWorkouts,
} LogActKind;

typedef struct {
  LogActKind kind;
  // For ActStartWorkouts and ActChangeWearer.
  uint8_t wearer;
  // For ActChooseExercise.
  uint8_t exercise;
  // For ActEnterSet and ActChangeReps.
  uint8_t reps;
  // For ActStartSet, ActStartWarmUp and ActSitOut.
  uint8_t lifter;
  // For ActChangeReps and ActTakeBackEntry.
  Entry entry;
} LogAct;

// The view as the app opens and after every act: at the end of the log, on its
// first choice, with nothing asked.
void log_view_open(const HeldWorkouts *held, LogView *view);

// Reads the log again when what is held changed without a press: a session
// arrived or is no longer waiting, or the phone confirmed a workout. The
// lifters stay where they are and go on with what they were changing or were
// asked, unless there is no such place or question any more: another session
// waiting is another question.
void log_view_refresh(const HeldWorkouts *held, LogView *view);

LogStop log_view_stop(const LogView *view);

// Whether Up and Down change an answer, and not where the cursor is.
bool log_view_changes_answer(const LogView *view);

LogSelect log_view_select(const LogView *view);

// Makes press on view and returns what else it does. Once that is done, open
// the view again.
//
// Up and Down go a stop back and on, and held to the heading before and to the
// end of the log; Select takes the choice, or changes what is in the line; Back
// goes to the end of the log, then away from what is asked there, then to the
// first choice, and from there leaves the app. While a set is under way or a
// line is changed, Up and Down change the answer, Select gives it, and Back
// cancels the start of the set or leaves the line as it was. While a warm-up
// is under way Up and Down do nothing, Select ends it, and Back cancels its
// start; Select does nothing for the second after it starts, so the second
// half of a double press does not enter it as it begins. Held in an answer
// of reps, Down goes straight below 0, and Up from there back to the reps the
// answer started at. Any other press held counts as one, so a slow press is not
// lost.
LogAct log_view_press(const HeldWorkouts *held, LogPress press, LogView *view);
