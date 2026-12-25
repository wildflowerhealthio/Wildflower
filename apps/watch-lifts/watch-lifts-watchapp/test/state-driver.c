// Host-side driver for state.c, built and run by state.test.ts against the
// pebble.h stand-in in pebble-stand-in/. Persist storage lives in memory for
// the process, so one command line is one scenario: steps separated by ';',
// run in order, each printing one result, joined by "; ":
//   load               ->  state_load, then what the watch holds: "none", or
//                          "held" and s_session as its wire bytes
//   restart            ->  s_has_session, s_session, s_workouts and the
//                          waiting session scribbled over, then load, as the
//                          app's next run
//   arrive <bytes>     ->  state_session_arrived with the session the wire
//                          bytes decode to: "taken", "already-held", "asks"
//                          or "waits"
//   waiting            ->  the waiting session: "none", or "waiting" and its
//                          wire bytes
//   refuse             ->  state_refuse_waiting_session: "refused"
//   take-waiting       ->  state_take_waiting_session: "taken"
//   session            ->  what the watch holds, as load prints it
//   keys               ->  the persist keys written, space-separated
//   persisted <key>    ->  the bytes persisted under key, or "nothing"
//   persist <key> <n>  ->  n bytes of 0x7f written under key, as another
//                          layout might have left: "persisted"
//   changed            ->  the persist keys written or deleted since the last
//                          changed step, in order, a deleted one after '-'
//   start <now>        ->  state_start_workouts: "started"
//   enter <reps> <now>      ->  state_enter_set: "entered" or "refused"
//   sit-out <lifter> <now>  ->  state_sit_out: "sat-out" or "refused"
//   take-back          ->  state_take_back_last_entry: "taken-back" or
//                          "refused"
//   finish             ->  state_finish_workouts: "finished"
//   finish-timed-out <now>  ->  state_finish_timed_out_workouts: "timed-out"
//                          or "in-time"
//   workouts           ->  s_workouts: the phase, started_at, then for each
//                          lifter of the session " | " and the workout's
//                          persisted bytes
//   turn               ->  workouts_turn: "<exercise> <lifter> <set>", or
//                          "none"

#include <pebble.h>

#include "driver-bytes.h"
#include "../src/c/session-wire.h"
#include "../src/c/state.h"
#include "../src/c/workouts-persisted.h"

#define MAX_PERSISTED 16
// pebble.h's PERSIST_DATA_MAX_LENGTH.
#define MAX_PERSISTED_SIZE 256

// The persist storage stand-in: one slot per key written.
typedef struct {
  uint32_t key;
  size_t size;
  uint8_t data[MAX_PERSISTED_SIZE];
} PersistedValue;

static PersistedValue s_persisted[MAX_PERSISTED];
static int s_persisted_count;

// What the changed step prints: each key written or deleted since the last.
#define MAX_CHANGES 64
typedef struct {
  uint32_t key;
  bool deleted;
} PersistChange;

static PersistChange s_changes[MAX_CHANGES];
static int s_change_count;

static void prv_note_change(uint32_t key, bool deleted) {
  if (s_change_count == MAX_CHANGES) {
    fprintf(stderr, "too many persist changes between changed steps\n");
    exit(1);
  }
  s_changes[s_change_count++] = (PersistChange){ .key = key, .deleted = deleted };
}

static PersistedValue *prv_find(uint32_t key) {
  for (int i = 0; i < s_persisted_count; i++) {
    if (s_persisted[i].key == key) {
      return &s_persisted[i];
    }
  }
  return NULL;
}

int persist_get_size(const uint32_t key) {
  PersistedValue *found = prv_find(key);
  return found == NULL ? E_DOES_NOT_EXIST : (int)found->size;
}

int persist_read_data(const uint32_t key, void *buffer, const size_t buffer_size) {
  PersistedValue *found = prv_find(key);
  if (found == NULL) {
    return E_DOES_NOT_EXIST;
  }
  size_t size = found->size < buffer_size ? found->size : buffer_size;
  memcpy(buffer, found->data, size);
  return (int)size;
}

int persist_write_data(const uint32_t key, const void *data, const size_t size) {
  if (size > MAX_PERSISTED_SIZE) {
    fprintf(stderr, "persisted value too large\n");
    exit(1);
  }
  PersistedValue *found = prv_find(key);
  if (found == NULL) {
    if (s_persisted_count == MAX_PERSISTED) {
      fprintf(stderr, "persist storage full\n");
      exit(1);
    }
    found = &s_persisted[s_persisted_count++];
    found->key = key;
  }
  found->size = size;
  memcpy(found->data, data, size);
  prv_note_change(key, false);
  return (int)size;
}

status_t persist_delete(const uint32_t key) {
  PersistedValue *found = prv_find(key);
  if (found == NULL) {
    return E_DOES_NOT_EXIST;
  }
  // The values after it move up, so keys stays in the order first written.
  s_persisted_count--;
  for (PersistedValue *value = found; value < &s_persisted[s_persisted_count]; value++) {
    *value = *(value + 1);
  }
  prv_note_change(key, true);
  return 0;
}

static void prv_print_session(void) {
  if (!s_has_session) {
    printf("none");
    return;
  }
  uint8_t bytes[SESSION_WIRE_SIZE];
  session_wire_encode(&s_session, bytes);
  printf("held ");
  driver_bytes_print(bytes, sizeof(bytes));
}

static Session prv_take_session(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  Session session;
  if (!session_wire_decode(bytes, length, &session)) {
    fprintf(stderr, "the arriving session's bytes don't decode\n");
    exit(1);
  }
  free(bytes);
  return session;
}

static void prv_arrive(char *args) {
  static const char *const arrivals[] = { "taken", "already-held", "asks", "waits" };
  Session session = prv_take_session(args);
  printf("%s", arrivals[state_session_arrived(&session)]);
}

static void prv_print_workouts(void) {
  static const char *const phases[] = { "not-started", "underway", "finished" };
  printf("%s %lu", phases[s_workouts.phase], (unsigned long)s_workouts.started_at);
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    uint8_t bytes[WORKOUT_PERSISTED_SIZE];
    workout_persisted_encode(&s_workouts.workouts[lifter], bytes);
    printf(" | ");
    driver_bytes_print(bytes, sizeof(bytes));
  }
}

static void prv_print_changes(void) {
  for (int i = 0; i < s_change_count; i++) {
    printf(
      "%s%s%u",
      i == 0 ? "" : " ",
      s_changes[i].deleted ? "-" : "",
      (unsigned)s_changes[i].key
    );
  }
  s_change_count = 0;
}

// Takes the number that starts *args, leaving *args after it.
static uint32_t prv_take_number(char **args) {
  return (uint32_t)strtoul(*args, args, 10);
}

static void prv_enter(char *args) {
  uint8_t reps = (uint8_t)prv_take_number(&args);
  printf(state_enter_set(reps, prv_take_number(&args)) ? "entered" : "refused");
}

static void prv_sit_out(char *args) {
  uint8_t lifter = (uint8_t)prv_take_number(&args);
  printf(state_sit_out(lifter, prv_take_number(&args)) ? "sat-out" : "refused");
}

static void prv_print_turn(void) {
  Turn turn;
  if (workouts_turn(&s_session, &s_workouts, &turn)) {
    printf("%u %u %u", turn.exercise, turn.lifter, turn.set);
  } else {
    printf("none");
  }
}

static void prv_persisted(const char *args) {
  PersistedValue *found = prv_find((uint32_t)strtoul(args, NULL, 10));
  if (found == NULL) {
    printf("nothing");
  } else {
    driver_bytes_print(found->data, found->size);
  }
}

static void prv_persist(const char *args) {
  unsigned key = 0, size = 0;
  sscanf(args, "%u %u", &key, &size);
  uint8_t data[MAX_PERSISTED_SIZE];
  memset(data, 0x7f, sizeof(data));
  persist_write_data(key, data, size);
  printf("persisted");
}

static void prv_step(char *step) {
  while (*step == ' ') {
    step++;
  }
  if (strcmp(step, "load") == 0) {
    state_load();
    prv_print_session();
  } else if (strcmp(step, "restart") == 0) {
    memset(&s_session, 0x55, sizeof(s_session));
    memset(&s_workouts, 0x55, sizeof(s_workouts));
    memset(&s_waiting_session, 0x55, sizeof(s_waiting_session));
    s_has_waiting_session = true;
    s_has_session = true;
    state_load();
    prv_print_session();
  } else if (strncmp(step, "arrive ", 7) == 0) {
    prv_arrive(step + 7);
  } else if (strcmp(step, "session") == 0) {
    prv_print_session();
  } else if (strcmp(step, "keys") == 0) {
    for (int i = 0; i < s_persisted_count; i++) {
      printf(i == 0 ? "%u" : " %u", (unsigned)s_persisted[i].key);
    }
  } else if (strncmp(step, "persisted ", 10) == 0) {
    prv_persisted(step + 10);
  } else if (strncmp(step, "persist ", 8) == 0) {
    prv_persist(step + 8);
  } else if (strcmp(step, "waiting") == 0) {
    if (s_has_waiting_session) {
      uint8_t bytes[SESSION_WIRE_SIZE];
      session_wire_encode(&s_waiting_session, bytes);
      printf("waiting ");
      driver_bytes_print(bytes, sizeof(bytes));
    } else {
      printf("none");
    }
  } else if (strcmp(step, "refuse") == 0) {
    state_refuse_waiting_session();
    printf("refused");
  } else if (strcmp(step, "take-waiting") == 0) {
    state_take_waiting_session();
    printf("taken");
  } else if (strcmp(step, "changed") == 0) {
    prv_print_changes();
  } else if (strncmp(step, "start ", 6) == 0) {
    state_start_workouts((uint32_t)strtoul(step + 6, NULL, 10));
    printf("started");
  } else if (strncmp(step, "enter ", 6) == 0) {
    prv_enter(step + 6);
  } else if (strncmp(step, "sit-out ", 8) == 0) {
    prv_sit_out(step + 8);
  } else if (strcmp(step, "take-back") == 0) {
    printf(state_take_back_last_entry() ? "taken-back" : "refused");
  } else if (strcmp(step, "finish") == 0) {
    state_finish_workouts();
    printf("finished");
  } else if (strncmp(step, "finish-timed-out ", 17) == 0) {
    bool timed_out = state_finish_timed_out_workouts((uint32_t)strtoul(step + 17, NULL, 10));
    printf(timed_out ? "timed-out" : "in-time");
  } else if (strcmp(step, "workouts") == 0) {
    prv_print_workouts();
  } else if (strcmp(step, "turn") == 0) {
    prv_print_turn();
  } else {
    fprintf(stderr, "unknown step: %s\n", step);
    exit(1);
  }
}

int main(void) {
  static char line[8 * MAX_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    // Split by hand: a step's own parsing uses strtok.
    char *step = line;
    while (step != NULL) {
      char *next = strchr(step, ';');
      if (next != NULL) {
        *next++ = '\0';
      }
      if (step != line) {
        printf("; ");
      }
      prv_step(step);
      step = next;
    }
    printf("\n");
  }
  return 0;
}
