#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// The workouts as a log that unfolds: a line for each thing that has happened,
// and at its end what can be chosen now, each choice the log's next line. No
// set to come is listed but the next. Read from what the watch holds every
// time and never stored, so it can't disagree with it. No pebble.h, and the
// host tests drive it (test/workout-log.test.ts).

// A lifter as the wearer of the watch, or nobody.
typedef struct {
  bool has_lifter;
  // By index. Only meaningful when has_lifter.
  uint8_t lifter;
} WearerAnswer;

// What the watch holds that the log is read from.
typedef struct {
  // NULL while the watch holds no session.
  const Session *session;
  // Only meaningful with a session.
  const Workouts *workouts;
  // The session that waits on the workouts under way (s_waiting_session); NULL
  // when none does.
  const Session *waiting_session;
  // Who to offer first when asking who has the watch on
  // (state_wearer_to_offer).
  WearerAnswer wearer_offered;
} HeldWorkouts;

typedef enum {
  // The session, as the phone sent it.
  LinePlan = 0,
  // Who has the watch on.
  LineWearer,
  // The heading of the lines after it, which are all at one exercise.
  LineExercise,
  // A set, a sit-out or a warm-up entered.
  LineEntry,
  // The workouts are finished.
  LineFinished,
  // Cancel the workouts under way: above the plan once they have begun.
  LineCancelWorkout,
} LogLineKind;

typedef struct {
  LogLineKind kind;
  // Only meaningful for LineExercise.
  uint8_t exercise;
  // Only meaningful for LineEntry. What workouts_change_reps and
  // workouts_take_back_entry take.
  Entry entry;
} LogLine;

// What is at the end of the log.
typedef enum {
  // Nothing to choose: the phone has sent no session.
  EndWaitsForPlan = 0,
  // The plan, to be read before the start.
  EndShowsPlan,
  // Who has the watch on, before the start.
  EndAsksWearer,
  // The exercise to start with, or to do once the one before is done.
  EndAsksExercise,
  // Whose set is next, at the exercise under way.
  EndOffersSet,
  // Nothing to choose: a set is under way.
  EndHasSetUnderWay,
  // Nothing to choose: a warm-up is under way.
  EndHasWarmUpUnderWay,
  // No set is left.
  EndIsAllDone,
  // Whether to finish with sets left.
  EndAsksToFinish,
  // Whether to drop the workouts under way for the session waiting.
  EndAsksToTakeNewPlan,
  // The workouts are finished and the phone has not confirmed them all.
  EndIsSending,
  // Whether to discard them.
  EndAsksToDiscard,
  // Nothing to choose: every finished workout is on the phone.
  EndIsOnPhone,
  // Whether to cancel the workouts under way.
  EndAsksToCancel,
} LogEnd;

// What the lifters asked for at the end of the log, that nothing held says:
// it is over what the end would otherwise be, until it is answered.
typedef enum {
  AskedNothing = 0,
  AskedToStart,
  AskedToFinish,
  AskedToTakeNewPlan,
  AskedToDiscard,
  AskedToCancel,
} LogAsked;

typedef enum {
  ChoiceStart = 0,
  // lifter has the watch on.
  ChoiceWearer,
  ChoiceExercise,
  // lifter's next set at the exercise under way.
  ChoiceSet,
  // lifter's warm-up before their first set at the exercise under way.
  ChoiceWarmUp,
  // Asks whether to, first.
  ChoiceFinishEarly,
  ChoiceFinish,
  // Asks whether to drop the workouts, first. Always the last choice, so a
  // session that arrives moves nothing.
  ChoiceNewPlan,
  // Goes on with the workouts, for EndAsksToFinish, EndAsksToTakeNewPlan and
  // EndAsksToCancel.
  ChoiceKeepLifting,
  ChoiceTakeNewPlan,
  // Asks whether to, first.
  ChoiceDiscard,
  // Goes on waiting for the phone.
  ChoiceKeepWorkouts,
  ChoiceDiscardForGood,
  // Asks whether to, first: for EndAsksToFinish, as the line above the plan
  // does.
  ChoiceCancelWorkout,
  ChoiceCancelForGood,
} LogChoiceKind;

typedef struct {
  LogChoiceKind kind;
  // Only meaningful for ChoiceWearer, ChoiceSet and ChoiceWarmUp.
  uint8_t lifter;
  // Only meaningful for ChoiceExercise.
  uint8_t exercise;
} LogChoice;

// Room for every line of any session: an entry takes up one of the sets asked
// for, or a sit-out one of those it leaves out, or is a lifter's one warm-up
// at an exercise, and each has at most one heading; then the exercise under
// way with nothing entered there, the plan, the wearer, and the finish or,
// while the workouts are under way, the line that cancels them.
#define WORKOUT_LOG_MAX_LINES \
  (2 * SESSION_MAX_LIFTERS * SESSION_MAX_EXERCISES * (SESSION_MAX_SETS + 1) + 4)
// Both lifters' warm-ups and sets, or as many exercises, finishing and the new
// plan.
#define WORKOUT_LOG_MAX_CHOICES (2 * SESSION_MAX_LIFTERS + SESSION_MAX_EXERCISES + 2)

// How many of the plan's exercises are on the screen at once. A longer plan is
// read an exercise at a time.
#define WORKOUT_LOG_PLAN_EXERCISES_AT_ONCE 3

// Over 2 KB, more than the watch's stack has to spare: keep it on the heap or
// static.
typedef struct {
  uint16_t line_count;
  uint8_t choice_count;
  LogEnd end;
  // The index of the plan's line: 1 under the line that cancels the workouts,
  // and otherwise 0.
  uint8_t plan_line;
  // How many places Up and Down stop at in the plan's line, one for each
  // exercise that can be the first on the screen. Before the start the plan is
  // open, those places are the end's, and this is 0.
  uint8_t plan_stop_count;
  // How many there are at the end before its first choice: those of the open
  // plan, or one where the lifters begin on no choice: there is something to
  // read first, or nobody to offer as the wearer.
  uint8_t end_stop_count;
  // The index of the choice the lifters begin on, where end_stop_count is 0: the
  // first, but the lifter to offer when asking who has the watch on.
  uint8_t choice_offered;
  // Whether nothing is entered at the exercise under way and either lifter can
  // start it.
  bool asks_who_goes_first;
  // Whether what is in a line can be changed: until the workouts are finished.
  bool takes_changes;
  LogChoice choices[WORKOUT_LOG_MAX_CHOICES];
  LogLine lines[WORKOUT_LOG_MAX_LINES];
} WorkoutLog;

// One place Up and Down stop at.
typedef enum {
  StopLine = 0,
  // The end of the log, on no choice.
  StopEnd,
  StopChoice,
} LogStopKind;

typedef struct {
  LogStopKind kind;
  // The line or the choice, by index.
  uint16_t index;
  // Which of the plan's exercises is the first on the screen, while this is
  // one of the stops in it.
  uint8_t plan_exercise;
} LogStop;

// Fills log with the lines, in order:
//   - the line that cancels the workouts, while they are under way and have
//     begun: the lifters have got as far as an exercise;
//   - the plan, once there is a session;
//   - the wearer, for two lifters once the workouts are started;
//   - each entry, in the order made (workouts_next_entry), under its exercise's
//     heading wherever that is not the exercise of the entry before;
//   - the heading of the exercise under way, when nothing is entered under it;
//   - the finish.
// Then its end and the choices there. asked counts for nothing where what is
// held gives no such question.
void workout_log_make(const HeldWorkouts *held, LogAsked asked, WorkoutLog *log);

// Whether taking back entry, a warm-up, offers it again at the end of the log:
// its lifter has entered no set and no sit-out at its exercise, and the
// exercise is the one under way once it is taken back, as
// workouts_take_back_entry leaves it.
bool workout_log_offers_warm_up_again(
  const Session *session,
  const Workouts *workouts,
  const Entry *entry
);

// Whether the plan's line is open while no stop is in it: before the start.
bool workout_log_has_open_plan(const WorkoutLog *log);

uint16_t workout_log_stop_count(const WorkoutLog *log);

// The stop at index, below workout_log_stop_count, from the first line on.
LogStop workout_log_stop(const WorkoutLog *log, uint16_t index);

// The index of the stop at the line at index, and for the plan's, of the last
// in it.
uint16_t workout_log_stop_of_line(const WorkoutLog *log, uint16_t line);

// The index of the stop the lifters come to at the end of the log: the first
// there, or the choice offered.
uint16_t workout_log_stop_to_come_to(const WorkoutLog *log);

// The index of the first stop at the end of the log.
uint16_t workout_log_first_stop_of_end(const WorkoutLog *log);

// The heading line at or over the line at index. Returns false when there is
// none.
bool workout_log_heading_over(const WorkoutLog *log, uint16_t line, uint16_t *heading);
