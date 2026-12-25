// Host-side driver for workouts.c and workouts-persisted.c, built and run by
// workouts.test.ts. One command line is one scenario: a session's wire bytes,
// which must decode, then '|', then steps separated by ';', run in order on
// workouts that begin reset, each printing one result, joined by "; ":
//   start <now>             ->  workouts_start: "started"
//   turn                    ->  workouts_turn: "<exercise> <lifter> <set>", or
//                               "none"
//   turn-after              ->  workouts_turn_after, as turn prints
//   enter <reps> <now>      ->  workouts_enter_set: "entered" or "refused"
//   sit-out <lifter> <now>  ->  workouts_sit_out: "sat-out" or "refused"
//   last-entry              ->  workouts_last_entry: "set <exercise> <lifter>
//                               <set> <reps>", "sit-out <exercise> <lifter>",
//                               or "none"
//   take-back               ->  workouts_take_back_last_entry: "taken-back" or
//                               "refused"
//   finish                  ->  workouts_finish, then the phase as phase
//                               prints it
//   timed-out <now>         ->  workouts_timed_out: "yes" or "no"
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
//   sizes                   ->  WORKOUT_PERSISTED_SIZE,
//                               WORKOUTS_PROGRESS_PERSISTED_SIZE and
//                               WORKOUTS_MAX_SECONDS
// Every buffer of persisted bytes is malloc'd at exactly its size, so the
// tests' AddressSanitizer build fails on any read or write past it.

#include <stdbool.h>

#include "driver-bytes.h"
#include "../src/c/session-wire.h"
#include "../src/c/workouts-persisted.h"
#include "../src/c/workouts.h"

#define MAX_SCENARIO_LINE 32768

static Session s_session;
static Workouts s_workouts;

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
  } else {
    printf("set %u %u %u %u", entry.exercise, entry.lifter, entry.set, entry.reps);
  }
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
    workouts_start(&s_workouts, prv_take_number(&args));
    printf("started");
  } else if (prv_is_command(step, "turn", &args)) {
    bool has_turn = workouts_turn(&s_session, &s_workouts, &turn);
    prv_print_turn(has_turn, turn);
  } else if (prv_is_command(step, "turn-after", &args)) {
    bool has_turn = workouts_turn_after(&s_session, &s_workouts, &turn);
    prv_print_turn(has_turn, turn);
  } else if (prv_is_command(step, "enter", &args)) {
    uint8_t reps = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    printf(workouts_enter_set(&s_session, &s_workouts, reps, now) ? "entered" : "refused");
  } else if (prv_is_command(step, "sit-out", &args)) {
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    uint32_t now = prv_take_number(&args);
    printf(workouts_sit_out(&s_session, &s_workouts, lifter, now) ? "sat-out" : "refused");
  } else if (prv_is_command(step, "last-entry", &args)) {
    prv_print_last_entry();
  } else if (prv_is_command(step, "take-back", &args)) {
    printf(workouts_take_back_last_entry(&s_session, &s_workouts) ? "taken-back" : "refused");
  } else if (prv_is_command(step, "finish", &args)) {
    workouts_finish(&s_workouts);
    prv_print_phase();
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
  } else if (prv_is_command(step, "sizes", &args)) {
    printf(
      "%d %d %d",
      (int)WORKOUT_PERSISTED_SIZE,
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
