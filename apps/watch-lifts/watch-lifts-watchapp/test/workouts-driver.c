// Host-side driver for workouts.c, workouts-persisted.c, rest.c,
// finished-workout-wire.c and workouts-text.c, built and run by
// workouts.test.ts, rest.test.ts,
// finished-workout-wire.test.ts and workouts-text.test.ts. One command line is one scenario: a session's wire bytes,
// which must decode, then '|', then steps separated by ';', run in order on
// workouts that begin reset, each printing one result, joined by "; ":
//   start <now>             ->  workouts_start, the watch on the first lifter:
//                               "started"
//   change-wearer <lifter> <now>  ->  workouts_change_wearer: "changed" or
//                               "refused"
//   wearer                  ->  workouts_wearer: the lifter, or "none"
//   start-set <now>         ->  workouts_start_set by the lifter whose turn it
//                               is: "set-started" or "refused"
//   start-set-of <lifter> <now>  ->  workouts_start_set by that lifter, the
//                               same way
//   cancel-set-start        ->  workouts_cancel_set_start: "cancelled" or
//                               "refused"
//   can-warm-up <lifter>    ->  workouts_can_warm_up: "yes" or "no"
//   start-warm-up-of <lifter> <now>  ->  workouts_start_warm_up by that
//                               lifter: "warm-up-started" or "refused"
//   enter-warm-up <now>     ->  workouts_enter_warm_up: "entered" or
//                               "refused"
//   started-set             ->  workouts_started_set: "<exercise> <lifter>
//                               <set> <started_at>", with " warm-up" after it
//                               for a warm-up, or "none"
//   facts <exercise> <lifter> <set>  ->  of a set entered: its took_seconds,
//                               then its wearer, "not-known", "its-lifter" or
//                               "the-other"
//   entered-reps <exercise> <lifter>  ->  the reps of each set entered and a
//                               dash for each left, "5 5 4 - -", "sat out" with
//                               none and "not in workout" where not asked
//   turn                    ->  workouts_turn: "<exercise> <lifter> <set>", or
//                               "none"
//   exercise-under-way      ->  workouts_exercise_under_way: the exercise, or
//                               "none"
//   enter <reps> <now>      ->  workouts_enter_set: "entered" or "refused"
//   enter-short <reps-short> <now>  ->  workouts_enter_set at that many
//                               reps fewer than the turn is asked for, no
//                               fewer than 0: "entered" or "refused"
//   sit-out <lifter> <now>  ->  workouts_sit_out: "sat-out" or "refused"
//   last-entry              ->  workouts_last_entry: "set <exercise> <lifter>
//                               <set> <reps>", "sit-out <exercise> <lifter>",
//                               "warm-up <exercise> <lifter> <took_seconds>",
//                               or "none"
//   take-back               ->  workouts_take_back_entry of
//                               workouts_last_entry, at the start:
//                               "taken-back" or "refused"
//   take-back-set <exercise> <lifter> <set> <entered_after_seconds> <now>  ->
//                               workouts_take_back_entry of that set:
//                               "taken-back" or "refused"
//   take-back-sit-out <exercise> <lifter> <entered_after_seconds> <now>  ->
//                               the same, of that sit-out
//   take-back-warm-up <exercise> <lifter> <entered_after_seconds> <now>  ->
//                               the same, of that warm-up
//   change-reps <exercise> <lifter> <set> <entered_after_seconds> <reps> <now>  ->
//                               workouts_change_reps: "changed" or "refused"
//   change-reps-of-sit-out <exercise> <lifter> <entered_after_seconds> <reps> <now>  ->
//                               the same, of that sit-out
//   change-reps-of-warm-up <exercise> <lifter> <entered_after_seconds> <reps> <now>  ->
//                               the same, of that warm-up
//   choose <exercise> <now>  ->  workouts_choose_exercise: "chosen" or
//                               "refused"
//   finish                  ->  workouts_finish, then the phase as phase
//                               prints it
//   last-entered-at         ->  workouts_last_entered_at, or "none"
//   timed-out <now>         ->  workouts_timed_out: "yes" or "no"
//   rest                    ->  rest_before_turn: "<lifter> <since>
//                               <length_seconds>", with " after-warm-up"
//                               after it for a rest after a warm-up, or
//                               "none"
//   rest-of <lifter>        ->  rest_of_lifter, as rest prints
//   rest-before <exercise> <lifter> <set>  ->  rest_before_entered_set of that
//                               set as workouts_next_entry gives it, or "none"
//   rest-before-warm-up <exercise> <lifter>  ->  the same, of that warm-up
//   rested <now>            ->  of rest_before_turn's rest, which there must
//                               be: rest_seconds_rested, then "enough" or
//                               "not-enough" as rest_rested_enough says
//   vibration-at            ->  rest_vibration_at, or "none"
//   phase                   ->  "not-started", "underway" or "finished"
//   ended-at                ->  workouts_ended_at
//   entered-set-count <lifter>      ->  workouts_entered_set_count
//   standing <exercise> <lifter>    ->  workouts_lifter_standing:
//                               "has-sets-left", "entered-every-set",
//                               "sat-out" or "not-asked"
//   workouts                ->  everything the workouts hold: the phase,
//                               started_at, then for each lifter of the
//                               session " | " and the workout's persisted
//                               bytes
//   progress                ->  the progress's persisted bytes
//   decode-workout <lifter> <bytes>  ->  workout_persisted_decode into the
//                               lifter's workout: "decoded", or "rejected"
//                               then "untouched" or "changed", whether it
//                               left the workout as it was
//   decode-progress <bytes>  ->  workouts_progress_persisted_decode into the
//                               workouts: "decoded" or "rejected"
//   mark-received <lifter>  ->  workouts_mark_received_by_phone: "marked" or
//                               "refused"
//   all-received            ->  workouts_all_received_by_phone: "yes" or "no"
//   finished-workout <lifter> [<samples>]  ->  the bytes
//                               finished_workout_wire_encode writes for the
//                               lifter's workout, given room for that many
//                               heart rate samples, or for all without it
//   heart-rate <lifter> <beats_per_minute> <now>  ->  heart_rate_trace_add in
//                               the workouts: "kept" or "refused"
//   decode-received <bytes>  ->  finished_workout_received_wire_decode: the
//                               lifter, or "rejected"
//   wire-sizes              ->  finished-workout-wire.h's sizes and offsets,
//                               in the order prv_print_wire_sizes prints them
//   earlier-progress-versions  ->  each earlier version of the progress and
//                               its size, the first version first
//   sizes                   ->  WORKOUT_PERSISTED_SIZE,
//                               WORKOUT_PERSISTED_VERSION_1_SIZE,
//                               WORKOUTS_PROGRESS_PERSISTED_SIZE and
//                               WORKOUTS_MAX_SECONDS
//   text <words> ...        ->  what one workouts-text.c function writes:
//     set-of-sets <set> <sets>           workouts_text_format_set_of_sets
//     set <set>                          workouts_text_format_set
//     load <halves>                      workouts_text_format_load
//     load-and-reps <halves> <reps>      workouts_text_format_load_and_reps
//     bar-loading-in-full <halves>       workouts_text_format_bar_loading
//     bar-loading-in-short <halves>      the same, in short
//     reps-of-asked-for <reps> <asked>   workouts_text_format_reps_of_asked_for
//     duration <seconds>                 workouts_text_format_duration
//     took <seconds>                     workouts_text_format_took
//     reps-of <reps> <asked>             workouts_text_format_reps_of
//     sets-and-reps <exercise>           workouts_text_format_sets_and_reps
//     meanwhile <lifter> <now>           workouts_text_format_meanwhile, of
//                                        that lifter while the set under way is
//                                        the other's
//     rest <now>                         workouts_text_format_rest, of
//                                        rest_before_turn's rest
//     rest-in-short <now>                the same rest, by
//                                        workouts_text_format_rest_in_short
//     finished-workout-place <lifter>    workouts_text_finished_workout_place
// Every buffer of persisted bytes or of text is malloc'd at exactly its size,
// so the tests' AddressSanitizer build fails on any read or write past it.

#include <stdbool.h>

#include "driver-bytes.h"
#include "driver-progress-versions.h"
#include "../src/c/finished-workout-wire.h"
#include "../src/c/rest.h"
#include "../src/c/session-wire.h"
#include "../src/c/workouts-persisted.h"
#include "../src/c/workouts-text.h"
#include "../src/c/workouts.h"

#define MAX_SCENARIO_LINE 32768

static Session s_session;
static Workouts s_workouts;
static HeartRateTrace s_heart_rate_trace;

// Takes the number that starts *args, leaving *args after it.
static uint32_t prv_take_number(char **args) {
  return (uint32_t)strtoul(*args, args, 10);
}

static void prv_print_turn(bool has_turn, Turn turn) {
  if (has_turn) {
    printf("%u %u %u", turn.exercise, turn.lifter, turn.set);
  } else {
    printf("none");
  }
}

static void prv_print_phase(void) {
  static const char *const phases[] = { "not-started", "underway", "finished" };
  printf("%s", phases[s_workouts.phase]);
}

static void prv_print_workout(uint8_t lifter) {
  uint8_t *bytes = malloc(WORKOUT_PERSISTED_SIZE);
  workout_persisted_encode(&s_workouts.workouts[lifter], bytes);
  driver_bytes_print(bytes, WORKOUT_PERSISTED_SIZE);
  free(bytes);
}

static void prv_print_last_entry(void) {
  Entry entry;
  if (!workouts_last_entry(&s_session, &s_workouts, &entry)) {
    printf("none");
  } else if (entry.kind == EntrySitOut) {
    printf("sit-out %u %u", entry.exercise, entry.lifter);
  } else if (entry.kind == EntryWarmUp) {
    printf("warm-up %u %u %u", entry.exercise, entry.lifter, entry.took_seconds);
  } else {
    printf("set %u %u %u %u", entry.exercise, entry.lifter, entry.set, entry.reps);
  }
}

static void prv_take_back(const Entry *entry, uint32_t now) {
  bool taken_back = workouts_take_back_entry(&s_session, &s_workouts, entry, now);
  printf(taken_back ? "taken-back" : "refused");
}

static void prv_take_back_last_entry(void) {
  Entry last_entry;
  if (workouts_last_entry(&s_session, &s_workouts, &last_entry)) {
    prv_take_back(&last_entry, s_workouts.started_at);
  } else {
    printf("refused");
  }
}

// Which entry of kind the numbers that start *args name, leaving *args after
// them.
static Entry prv_take_entry(EntryKind kind, char **args) {
  Entry entry = { .kind = kind };
  entry.exercise = (uint8_t)prv_take_number(args);
  entry.lifter = (uint8_t)prv_take_number(args);
  if (kind == EntrySet) {
    entry.set = (uint8_t)prv_take_number(args);
  }
  entry.entered_after_seconds = (uint16_t)prv_take_number(args);
  return entry;
}

static void prv_take_back_entry(EntryKind kind, char *args) {
  Entry entry = prv_take_entry(kind, &args);
  prv_take_back(&entry, prv_take_number(&args));
}

static void prv_change_reps(EntryKind kind, char *args) {
  Entry entry = prv_take_entry(kind, &args);
  uint8_t reps = (uint8_t)prv_take_number(&args);
  uint32_t now = prv_take_number(&args);
  bool changed = workouts_change_reps(&s_session, &s_workouts, &entry, reps, now);
  printf(changed ? "changed" : "refused");
}

static void prv_print_standing(char *args) {
  static const char *const standings[] = {
    "has-sets-left",
    "entered-every-set",
    "sat-out",
    "not-asked",
  };
  uint8_t exercise = (uint8_t)prv_take_number(&args);
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  printf("%s", standings[workouts_lifter_standing(&s_session, &s_workouts, exercise, lifter)]);
}

static void prv_decode_workout(char *args) {
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  Workout before = s_workouts.workouts[lifter];
  if (workout_persisted_decode(&s_session, lifter, bytes, length, &s_workouts.workouts[lifter])) {
    printf("decoded");
  } else {
    bool untouched = memcmp(&before, &s_workouts.workouts[lifter], sizeof(before)) == 0;
    printf("rejected %s", untouched ? "untouched" : "changed");
  }
  free(bytes);
}

static void prv_decode_progress(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  bool decoded = workouts_progress_persisted_decode(&s_session, bytes, length, &s_workouts);
  printf(decoded ? "decoded" : "rejected");
  free(bytes);
}

// rest_before_turn's rest, for a step that is only asked while there is one.
static Rest prv_take_rest(void) {
  Rest rest;
  if (!rest_before_turn(&s_session, &s_workouts, &rest)) {
    fprintf(stderr, "no rest\n");
    exit(1);
  }
  return rest;
}

static void prv_print_rest(bool has_rest, Rest rest) {
  if (has_rest) {
    printf("%u %lu %u", rest.lifter, (unsigned long)rest.since, rest.length_seconds);
    if (rest.is_after_warm_up) {
      printf(" after-warm-up");
    }
  } else {
    printf("none");
  }
}

static void prv_print_rested(char *args) {
  Rest rest = prv_take_rest();
  uint32_t now = prv_take_number(&args);
  printf(
    "%lu %s",
    (unsigned long)rest_seconds_rested(&rest, now),
    rest_rested_enough(&rest, now) ? "enough" : "not-enough"
  );
}

// What a rule gives as a moment, when it gives one.
static void prv_print_moment(bool has_moment, uint32_t moment) {
  if (has_moment) {
    printf("%lu", (unsigned long)moment);
  } else {
    printf("none");
  }
}

// Prints how long the lifter had rested before a set or warm-up, of kind,
// found among the entries.
static void prv_print_rest_before(EntryKind kind, char *args) {
  Entry wanted = { .kind = kind };
  wanted.exercise = (uint8_t)prv_take_number(&args);
  wanted.lifter = (uint8_t)prv_take_number(&args);
  if (kind == EntrySet) {
    wanted.set = (uint8_t)prv_take_number(&args);
  }
  EntriesPassed passed = { 0 };
  Entry entry;
  while (workouts_next_entry(&s_session, &s_workouts, &passed, &entry)) {
    if (
      entry.kind == kind && entry.exercise == wanted.exercise && entry.lifter == wanted.lifter &&
      entry.set == wanted.set
    ) {
      uint32_t seconds = 0;
      bool is_known = rest_before_entered_set(&s_session, &s_workouts, &entry, &seconds);
      prv_print_moment(is_known, seconds);
      return;
    }
  }
  printf("none");
}

static void prv_print_started_set(void) {
  StartedSet started_set;
  bool is_started = workouts_started_set(&s_session, &s_workouts, &started_set);
  prv_print_turn(is_started, started_set.turn);
  if (is_started) {
    printf(" %lu", (unsigned long)started_set.started_at);
  }
  if (is_started && started_set.is_warm_up) {
    printf(" warm-up");
  }
}

static void prv_start_set(uint8_t lifter, uint32_t now) {
  bool started = workouts_start_set(&s_session, &s_workouts, lifter, now);
  printf(started ? "set-started" : "refused");
}

static void prv_print_entered_reps(char *args) {
  uint8_t exercise = (uint8_t)prv_take_number(&args);
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  const WorkoutExercise *at_exercise = &s_workouts.workouts[lifter].exercises[exercise];
  uint8_t sets = s_session.exercises[exercise].planned[lifter].sets;
  if (sets == 0) {
    printf("not in workout");
  } else if (at_exercise->sat_out && at_exercise->entered_set_count == 0) {
    printf("sat out");
  }
  bool has_reps = sets > 0 && !(at_exercise->sat_out && at_exercise->entered_set_count == 0);
  for (uint8_t set = 0; has_reps && set < sets; set++) {
    if (set < at_exercise->entered_set_count) {
      printf("%s%u", set == 0 ? "" : " ", at_exercise->entered_sets[set].reps);
    } else {
      printf("%s-", set == 0 ? "" : " ");
    }
  }
}

static void prv_print_facts(char *args) {
  static const char *const wearers[] = { "not-known", "its-lifter", "the-other" };
  Entry entry = prv_take_entry(EntrySet, &args);
  const EnteredSet *entered_set =
    &s_workouts.workouts[entry.lifter].exercises[entry.exercise].entered_sets[entry.set];
  printf("%u %s", entered_set->took_seconds, wearers[entered_set->wearer]);
}

static void prv_enter_short(char *args) {
  uint8_t reps_short = (uint8_t)prv_take_number(&args);
  uint32_t now = prv_take_number(&args);
  Turn turn;
  if (!workouts_turn(&s_session, &s_workouts, &turn)) {
    printf("refused");
    return;
  }
  uint8_t reps_asked_for = s_session.exercises[turn.exercise].planned[turn.lifter].reps;
  uint8_t reps = reps_short < reps_asked_for ? (uint8_t)(reps_asked_for - reps_short) : 0;
  printf(workouts_enter_set(&s_session, &s_workouts, reps, now) ? "entered" : "refused");
}

static void prv_print_finished_workout(char *args) {
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  // Room for so many heart rate samples; for all there can be when not said.
  size_t capacity = *args == ' ' ? FINISHED_WORKOUT_WIRE_MIN_SIZE + prv_take_number(&args)
                                 : FINISHED_WORKOUT_WIRE_MAX_SIZE;
  uint8_t *bytes = malloc(capacity);
  size_t size = finished_workout_wire_encode(
    &s_session,
    &s_workouts,
    &s_heart_rate_trace,
    lifter,
    bytes,
    capacity
  );
  driver_bytes_print(bytes, size);
  free(bytes);
}

static void prv_heart_rate(char *args) {
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  int32_t beats_per_minute = (int32_t)prv_take_number(&args);
  uint32_t now = prv_take_number(&args);
  bool kept =
    heart_rate_trace_add(&s_heart_rate_trace, s_workouts.started_at, now, lifter, beats_per_minute);
  printf(kept ? "kept" : "refused");
}

static void prv_decode_received(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  uint8_t lifter;
  if (finished_workout_received_wire_decode(&s_session, bytes, length, &lifter)) {
    printf("%u", lifter);
  } else {
    printf("rejected");
  }
  free(bytes);
}

static void prv_print_wire_sizes(void) {
  printf(
    "%d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d",
    (int)FINISHED_WORKOUT_WIRE_MIN_SIZE,
    FINISHED_WORKOUT_WIRE_VERSION,
    (int)FINISHED_WORKOUT_RECEIVED_WIRE_SIZE,
    (int)FINISHED_WORKOUT_WIRE_OUTBOX_SIZE(FINISHED_WORKOUT_WIRE_MIN_SIZE),
    (int)FINISHED_WORKOUT_WIRE_EXERCISE_SIZE,
    FinishedWorkoutWireOffsetSessionId,
    FinishedWorkoutWireOffsetLifter,
    FinishedWorkoutWireOffsetStartedAt,
    FinishedWorkoutWireOffsetEndedAt,
    FinishedWorkoutWireOffsetExercises,
    FinishedWorkoutWireOffsetSetTimes,
    (int)FINISHED_WORKOUT_WIRE_EXERCISE_SET_TIMES_SIZE,
    HEART_RATE_TRACE_PERIOD_SECONDS,
    HEART_RATE_TRACE_MAX_SAMPLES,
    FinishedWorkoutWireOffsetWarmUps,
    FINISHED_WORKOUT_WIRE_WARM_UP_SIZE
  );
}

static void prv_print_and_free(char *text) {
  printf("%s", text);
  free(text);
}

// The words for loading the session's bar for the load args hold.
static void prv_print_bar_loading(char *args, BarLoadingLength length) {
  Load load = { .halves = (uint16_t)prv_take_number(&args) };
  char *text = malloc(WORKOUTS_TEXT_BAR_LOADING_SIZE);
  workouts_text_format_bar_loading(text, &s_session, load, length);
  prv_print_and_free(text);
}

static bool prv_is_command(char *step, const char *command, char **args);

static void prv_text(char *words) {
  while (*words == ' ') {
    words++;
  }
  char *args;
  if (prv_is_command(words, "set-of-sets", &args)) {
    uint8_t set = (uint8_t)prv_take_number(&args);
    char *text = malloc(WORKOUTS_TEXT_SET_OF_SETS_SIZE);
    workouts_text_format_set_of_sets(text, set, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "set", &args)) {
    char *text = malloc(WORKOUTS_TEXT_SET_SIZE);
    workouts_text_format_set(text, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "load", &args)) {
    char *text = malloc(WORKOUTS_TEXT_LOAD_SIZE);
    Load load = { .halves = (uint16_t)prv_take_number(&args) };
    workouts_text_format_load(text, &s_session, load);
    prv_print_and_free(text);
  } else if (prv_is_command(words, "load-and-reps", &args)) {
    Load load = { .halves = (uint16_t)prv_take_number(&args) };
    char *text = malloc(WORKOUTS_TEXT_LOAD_AND_REPS_SIZE);
    workouts_text_format_load_and_reps(text, &s_session, load, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "bar-loading-in-full", &args)) {
    prv_print_bar_loading(args, BarLoadingInFull);
  } else if (prv_is_command(words, "bar-loading-in-short", &args)) {
    prv_print_bar_loading(args, BarLoadingInShort);
  } else if (prv_is_command(words, "reps-of-asked-for", &args)) {
    uint8_t reps = (uint8_t)prv_take_number(&args);
    char *text = malloc(WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE);
    workouts_text_format_reps_of_asked_for(text, reps, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "duration", &args)) {
    char *text = malloc(WORKOUTS_TEXT_DURATION_SIZE);
    workouts_text_format_duration(text, prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "took", &args)) {
    char *text = malloc(WORKOUTS_TEXT_TOOK_SIZE);
    workouts_text_format_took(text, (uint16_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "reps-of", &args)) {
    uint8_t reps = (uint8_t)prv_take_number(&args);
    char *text = malloc(WORKOUTS_TEXT_REPS_OF_SIZE);
    workouts_text_format_reps_of(text, reps, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "sets-and-reps", &args)) {
    char *text = malloc(WORKOUTS_TEXT_SETS_AND_REPS_SIZE);
    workouts_text_format_sets_and_reps(text, &s_session, (uint8_t)prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "meanwhile", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    StartedSet started_set;
    if (!workouts_started_set(&s_session, &s_workouts, &started_set)) {
      fprintf(stderr, "no set under way\n");
      exit(1);
    }
    char *text = malloc(WORKOUTS_TEXT_MEANWHILE_SIZE);
    workouts_text_format_meanwhile(
      text,
      &s_session,
      &s_workouts,
      &started_set.turn,
      lifter,
      prv_take_number(&args)
    );
    prv_print_and_free(text);
  } else if (prv_is_command(words, "rest", &args)) {
    Rest rest = prv_take_rest();
    char *text = malloc(WORKOUTS_TEXT_REST_SIZE);
    workouts_text_format_rest(text, &rest, prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "rest-in-short", &args)) {
    Rest rest = prv_take_rest();
    char *text = malloc(WORKOUTS_TEXT_REST_SIZE);
    workouts_text_format_rest_in_short(text, &rest, prv_take_number(&args));
    prv_print_and_free(text);
  } else if (prv_is_command(words, "finished-workout-place", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    printf("%s", workouts_text_finished_workout_place(&s_workouts, lifter));
  } else {
    fprintf(stderr, "unknown words: %s\n", words);
    exit(1);
  }
}

// Whether step is command, alone or followed by arguments, which *args is
// then left at.
static bool prv_is_command(char *step, const char *command, char **args) {
  size_t length = strlen(command);
  if (strncmp(step, command, length) != 0 || (step[length] != '\0' && step[length] != ' ')) {
    return false;
  }
  *args = step + length;
  return true;
}

static void prv_step(char *step) {
  while (*step == ' ') {
    step++;
  }
  char *args;
  Turn turn = { 0 };
  if (prv_is_command(step, "start", &args)) {
    workouts_start(&s_workouts, 0, prv_take_number(&args));
    printf("started");
  } else if (prv_is_command(step, "change-wearer", &args)) {
    uint8_t wearer = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    bool changed = workouts_change_wearer(&s_session, &s_workouts, wearer, now);
    printf(changed ? "changed" : "refused");
  } else if (prv_is_command(step, "wearer", &args)) {
    uint8_t wearer = 0;
    bool has_wearer = workouts_wearer(&s_session, &s_workouts, &wearer);
    prv_print_moment(has_wearer, wearer);
  } else if (prv_is_command(step, "start-set", &args)) {
    workouts_turn(&s_session, &s_workouts, &turn);
    prv_start_set(turn.lifter, prv_take_number(&args));
  } else if (prv_is_command(step, "start-set-of", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    prv_start_set(lifter, prv_take_number(&args));
  } else if (prv_is_command(step, "can-warm-up", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    printf(workouts_can_warm_up(&s_session, &s_workouts, lifter) ? "yes" : "no");
  } else if (prv_is_command(step, "start-warm-up-of", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    bool started = workouts_start_warm_up(&s_session, &s_workouts, lifter, prv_take_number(&args));
    printf(started ? "warm-up-started" : "refused");
  } else if (prv_is_command(step, "enter-warm-up", &args)) {
    bool entered = workouts_enter_warm_up(&s_session, &s_workouts, prv_take_number(&args));
    printf(entered ? "entered" : "refused");
  } else if (prv_is_command(step, "cancel-set-start", &args)) {
    printf(workouts_cancel_set_start(&s_session, &s_workouts) ? "cancelled" : "refused");
  } else if (prv_is_command(step, "started-set", &args)) {
    prv_print_started_set();
  } else if (prv_is_command(step, "facts", &args)) {
    prv_print_facts(args);
  } else if (prv_is_command(step, "entered-reps", &args)) {
    prv_print_entered_reps(args);
  } else if (prv_is_command(step, "turn", &args)) {
    bool has_turn = workouts_turn(&s_session, &s_workouts, &turn);
    prv_print_turn(has_turn, turn);
  } else if (prv_is_command(step, "exercise-under-way", &args)) {
    uint8_t exercise = 0;
    bool has_exercise = workouts_exercise_under_way(&s_session, &s_workouts, &exercise);
    prv_print_moment(has_exercise, exercise);
  } else if (prv_is_command(step, "enter", &args)) {
    uint8_t reps = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    printf(workouts_enter_set(&s_session, &s_workouts, reps, now) ? "entered" : "refused");
  } else if (prv_is_command(step, "enter-short", &args)) {
    prv_enter_short(args);
  } else if (prv_is_command(step, "sit-out", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    printf(workouts_sit_out(&s_session, &s_workouts, lifter, now) ? "sat-out" : "refused");
  } else if (prv_is_command(step, "last-entry", &args)) {
    prv_print_last_entry();
  } else if (prv_is_command(step, "take-back", &args)) {
    prv_take_back_last_entry();
  } else if (prv_is_command(step, "take-back-set", &args)) {
    prv_take_back_entry(EntrySet, args);
  } else if (prv_is_command(step, "take-back-sit-out", &args)) {
    prv_take_back_entry(EntrySitOut, args);
  } else if (prv_is_command(step, "take-back-warm-up", &args)) {
    prv_take_back_entry(EntryWarmUp, args);
  } else if (prv_is_command(step, "change-reps", &args)) {
    prv_change_reps(EntrySet, args);
  } else if (prv_is_command(step, "change-reps-of-sit-out", &args)) {
    prv_change_reps(EntrySitOut, args);
  } else if (prv_is_command(step, "change-reps-of-warm-up", &args)) {
    prv_change_reps(EntryWarmUp, args);
  } else if (prv_is_command(step, "choose", &args)) {
    uint8_t exercise = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    bool chosen = workouts_choose_exercise(&s_session, &s_workouts, exercise, now);
    printf(chosen ? "chosen" : "refused");
  } else if (prv_is_command(step, "finish", &args)) {
    workouts_finish(&s_workouts);
    prv_print_phase();
  } else if (prv_is_command(step, "last-entered-at", &args)) {
    uint32_t entered_at = 0;
    bool has_entry = workouts_last_entered_at(&s_session, &s_workouts, &entered_at);
    prv_print_moment(has_entry, entered_at);
  } else if (prv_is_command(step, "rest", &args)) {
    Rest rest;
    bool has_rest = rest_before_turn(&s_session, &s_workouts, &rest);
    prv_print_rest(has_rest, rest);
  } else if (prv_is_command(step, "rest-of", &args)) {
    Rest rest;
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    bool has_rest = rest_of_lifter(&s_session, &s_workouts, lifter, &rest);
    prv_print_rest(has_rest, rest);
  } else if (prv_is_command(step, "rest-before", &args)) {
    prv_print_rest_before(EntrySet, args);
  } else if (prv_is_command(step, "rest-before-warm-up", &args)) {
    prv_print_rest_before(EntryWarmUp, args);
  } else if (prv_is_command(step, "rested", &args)) {
    prv_print_rested(args);
  } else if (prv_is_command(step, "vibration-at", &args)) {
    uint32_t at = 0;
    bool vibrates = rest_vibration_at(&s_session, &s_workouts, &at);
    prv_print_moment(vibrates, at);
  } else if (prv_is_command(step, "timed-out", &args)) {
    printf(workouts_timed_out(&s_workouts, prv_take_number(&args)) ? "yes" : "no");
  } else if (prv_is_command(step, "phase", &args)) {
    prv_print_phase();
  } else if (prv_is_command(step, "ended-at", &args)) {
    printf("%lu", (unsigned long)workouts_ended_at(&s_workouts));
  } else if (prv_is_command(step, "entered-set-count", &args)) {
    printf("%u", workouts_entered_set_count(&s_workouts, (uint8_t)prv_take_number(&args)));
  } else if (prv_is_command(step, "standing", &args)) {
    prv_print_standing(args);
  } else if (prv_is_command(step, "workouts", &args)) {
    prv_print_phase();
    printf(" %lu", (unsigned long)s_workouts.started_at);
    for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
      printf(" | ");
      prv_print_workout(lifter);
    }
  } else if (prv_is_command(step, "progress", &args)) {
    uint8_t *bytes = malloc(WORKOUTS_PROGRESS_PERSISTED_SIZE);
    workouts_progress_persisted_encode(&s_session, &s_workouts, bytes);
    driver_bytes_print(bytes, WORKOUTS_PROGRESS_PERSISTED_SIZE);
    free(bytes);
  } else if (prv_is_command(step, "decode-workout", &args)) {
    prv_decode_workout(args);
  } else if (prv_is_command(step, "decode-progress", &args)) {
    prv_decode_progress(args);
  } else if (prv_is_command(step, "text", &args)) {
    prv_text(args);
  } else if (prv_is_command(step, "mark-received", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    printf(workouts_mark_received_by_phone(&s_workouts, lifter) ? "marked" : "refused");
  } else if (prv_is_command(step, "all-received", &args)) {
    printf(workouts_all_received_by_phone(&s_workouts) ? "yes" : "no");
  } else if (prv_is_command(step, "finished-workout", &args)) {
    prv_print_finished_workout(args);
  } else if (prv_is_command(step, "decode-received", &args)) {
    prv_decode_received(args);
  } else if (prv_is_command(step, "heart-rate", &args)) {
    prv_heart_rate(args);
  } else if (prv_is_command(step, "wire-sizes", &args)) {
    prv_print_wire_sizes();
  } else if (prv_is_command(step, "earlier-progress-versions", &args)) {
    driver_print_earlier_progress_versions();
  } else if (prv_is_command(step, "sizes", &args)) {
    printf(
      "%d %d %d %d",
      (int)WORKOUT_PERSISTED_SIZE,
      (int)WORKOUT_PERSISTED_VERSION_1_SIZE,
      (int)WORKOUTS_PROGRESS_PERSISTED_SIZE,
      WORKOUTS_MAX_SECONDS
    );
  } else {
    fprintf(stderr, "unknown step: %s\n", step);
    exit(1);
  }
}

static void prv_take_session(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  if (!session_wire_decode(bytes, length, &s_session)) {
    fprintf(stderr, "the session's bytes don't decode\n");
    exit(1);
  }
  free(bytes);
}

int main(void) {
  static char line[MAX_SCENARIO_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    char *step = strchr(line, '|');
    if (step == NULL) {
      fprintf(stderr, "no '|' between the session and the steps\n");
      return 1;
    }
    *step++ = '\0';
    prv_take_session(line);
    workouts_reset(&s_workouts);
    heart_rate_trace_reset(&s_heart_rate_trace);
    // Split by hand: a step's own parsing uses strtok.
    bool first = true;
    while (step != NULL) {
      char *next = strchr(step, ';');
      if (next != NULL) {
        *next++ = '\0';
      }
      if (!first) {
        printf("; ");
      }
      first = false;
      prv_step(step);
      step = next;
    }
    printf("\n");
  }
  return 0;
}
