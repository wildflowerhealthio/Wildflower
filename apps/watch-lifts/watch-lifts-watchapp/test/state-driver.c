// Host-side driver for state.c and rest-vibration.c, built and run by
// state.test.ts against the pebble.h stand-in in pebble-stand-in/. Persist
// storage, the wakeup and the timer live in memory for the process, so one
// command line is one scenario: steps separated by ';',
// run in order, each printing one result, joined by "; ":
//   load               ->  state_load, then what the watch holds: "none", or
//                          "held" and s_session as its wire bytes
//   restart            ->  s_has_session, s_session, s_workouts and the
//                          waiting session scribbled over and the timer gone,
//                          then load, as the app's next run
//   launch <user|wakeup> <now>  ->  rest_vibration_at_launch in an app that
//                          was started that way: "vibrated" or "quiet"
//   vibration-at       ->  rest_vibration_at of the session and workouts
//                          held, or "none"
//   rest-vibration     ->  the vibration scheduled: "timer <ms>" when a timer
//                          is, "wakeup <at>" when a wakeup is, both
//                          space-separated, or "none"
//   fire-timer         ->  the timer's callback, as Pebble calls it when the
//                          time is up: "vibrated" or "quiet"
//   refuse-wakeups     ->  wakeup_schedule answers E_RANGE from here on:
//                          "refusing"
//   arrive <bytes>     ->  state_session_arrived with the session the wire
//                          bytes decode to: "taken", "already-held", "asks",
//                          "waits" or "left"
//   waiting            ->  the waiting session: "none", or "waiting" and its
//                          wire bytes
//   refuse             ->  state_refuse_waiting_session: "refused"
//   take-waiting       ->  state_take_waiting_session: "taken"
//   session            ->  what the watch holds, as load prints it
//   keys               ->  the persist keys written, space-separated
//   persisted <key>    ->  the bytes persisted under key, or "nothing"
//   persist <key> <n>  ->  n bytes of 0x7f written under key, as another
//                          layout might have left: "persisted"
//   persist-bytes <key> <bytes>  ->  those bytes written under key, as an
//                          earlier build left them: "persisted"
//   earlier-progress-versions  ->  each earlier version of the progress and
//                          its size, the first version first
//   changed            ->  the persist keys written or deleted since the last
//                          changed step, in order, a deleted one after '-'
//   start <now>        ->  state_start_workouts: "started"
//   enter <reps> <now>      ->  state_enter_set: "entered" or "refused"
//   sit-out <lifter> <now>  ->  state_sit_out: "sat-out" or "refused"
//   take-back <now>    ->  state_take_back_last_entry: "taken-back" or
//                          "refused"
//   take-back-set <exercise> <lifter> <set> <entered_after_seconds> <now>  ->
//                          state_take_back_entry of that set: "taken-back"
//                          or "refused"
//   change-reps <exercise> <lifter> <set> <entered_after_seconds> <reps> <now>  ->
//                          state_change_reps: "changed" or "refused"
//   choose <exercise> <now>  ->  state_choose_exercise: "chosen" or "refused"
//   finish             ->  state_finish_workouts: "finished"
//   received <lifter>  ->  state_finished_workout_received: "received" or
//                          "refused"
//   all-received       ->  workouts_all_received_by_phone: "yes" or "no"
//   discard            ->  state_discard_finished_workouts: "discarded"
//   finish-timed-out <now>  ->  state_finish_timed_out_workouts: "timed-out"
//                          or "in-time"
//   workouts           ->  s_workouts: the phase, started_at, then for each
//                          lifter of the session " | " and the workout's
//                          persisted bytes
//   turn               ->  workouts_turn: "<exercise> <lifter> <set>", or
//                          "none"

#include <pebble.h>

#include "driver-bytes.h"
#include "driver-progress-versions.h"
#include "../src/c/rest-vibration.h"
#include "../src/c/rest.h"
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
#define MAX_CHANGES 512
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

// The wakeup stand-in: an app here schedules one at a time.
static bool s_has_wakeup;
static WakeupId s_wakeup_id;
static time_t s_wakeup_at;
static bool s_refuses_wakeups;

WakeupId wakeup_schedule(time_t timestamp, int32_t cookie, bool notify_if_missed) {
  (void)cookie;
  (void)notify_if_missed;
  if (s_refuses_wakeups) {
    return E_RANGE;
  }
  if (s_has_wakeup) {
    fprintf(stderr, "a second wakeup scheduled before the first was cancelled\n");
    exit(1);
  }
  s_has_wakeup = true;
  s_wakeup_at = timestamp;
  return ++s_wakeup_id;
}

void wakeup_cancel(WakeupId wakeup_id) {
  if (s_has_wakeup && wakeup_id == s_wakeup_id) {
    s_has_wakeup = false;
  }
}

static AppLaunchReason s_launch_reason = APP_LAUNCH_USER;

AppLaunchReason launch_reason(void) {
  return s_launch_reason;
}

// The timer stand-in: one at a time, never run by a clock; the fire-timer
// step calls it.
struct AppTimer {
  uint32_t timeout_ms;
  AppTimerCallback callback;
  void *callback_data;
};

static AppTimer s_timer;
static bool s_has_timer;

AppTimer *app_timer_register(uint32_t timeout_ms, AppTimerCallback callback, void *callback_data) {
  if (s_has_timer) {
    fprintf(stderr, "a second timer registered before the first was cancelled\n");
    exit(1);
  }
  s_timer = (AppTimer){
    .timeout_ms = timeout_ms,
    .callback = callback,
    .callback_data = callback_data,
  };
  s_has_timer = true;
  return &s_timer;
}

void app_timer_cancel(AppTimer *timer_handle) {
  (void)timer_handle;
  s_has_timer = false;
}

static int s_vibration_count;

void vibes_double_pulse(void) {
  s_vibration_count++;
}

// Whether the watch has vibrated since it had vibrated vibration_count_before times.
static void prv_print_whether_vibrated(int vibration_count_before) {
  printf(s_vibration_count > vibration_count_before ? "vibrated" : "quiet");
}

static void prv_launch(char *args) {
  s_launch_reason = strncmp(args, "wakeup ", 7) == 0 ? APP_LAUNCH_WAKEUP : APP_LAUNCH_USER;
  uint32_t now = (uint32_t)strtoul(strchr(args, ' ') + 1, NULL, 10);
  int vibration_count_before = s_vibration_count;
  rest_vibration_at_launch(&s_session, &s_workouts, now);
  prv_print_whether_vibrated(vibration_count_before);
}

static void prv_fire_timer(void) {
  if (!s_has_timer) {
    fprintf(stderr, "no timer to fire\n");
    exit(1);
  }
  // Pebble forgets a timer as it calls it.
  s_has_timer = false;
  int vibration_count_before = s_vibration_count;
  s_timer.callback(s_timer.callback_data);
  prv_print_whether_vibrated(vibration_count_before);
}

static void prv_print_rest_vibration(void) {
  if (s_has_timer) {
    printf("timer %lu", (unsigned long)s_timer.timeout_ms);
  }
  if (s_has_wakeup) {
    printf("%swakeup %lu", s_has_timer ? " " : "", (unsigned long)s_wakeup_at);
  }
  if (!s_has_timer && !s_has_wakeup) {
    printf("none");
  }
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
  static const char *const arrivals[] = { "taken", "already-held", "asks", "waits", "left" };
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

static void prv_choose(char *args) {
  uint8_t exercise = (uint8_t)prv_take_number(&args);
  printf(state_choose_exercise(exercise, prv_take_number(&args)) ? "chosen" : "refused");
}

// Which set the numbers that start *args name, leaving *args after them.
static Entry prv_take_set(char **args) {
  Entry entry = { .kind = EntrySet };
  entry.exercise = (uint8_t)prv_take_number(args);
  entry.lifter = (uint8_t)prv_take_number(args);
  entry.set = (uint8_t)prv_take_number(args);
  entry.entered_after_seconds = (uint16_t)prv_take_number(args);
  return entry;
}

static void prv_change_reps(char *args) {
  Entry entry = prv_take_set(&args);
  uint8_t reps = (uint8_t)prv_take_number(&args);
  printf(state_change_reps(&entry, reps, prv_take_number(&args)) ? "changed" : "refused");
}

static void prv_take_back_set(char *args) {
  Entry entry = prv_take_set(&args);
  printf(state_take_back_entry(&entry, prv_take_number(&args)) ? "taken-back" : "refused");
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
    s_has_timer = false;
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
  } else if (strcmp(step, "earlier-progress-versions") == 0) {
    driver_print_earlier_progress_versions();
  } else if (strncmp(step, "persist-bytes ", 14) == 0) {
    char *args = step + 14;
    uint32_t key = (uint32_t)strtoul(args, &args, 10);
    size_t length;
    uint8_t *bytes = driver_bytes_parse(args, &length);
    persist_write_data(key, bytes, length);
    free(bytes);
    printf("persisted");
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
  } else if (strncmp(step, "take-back ", 10) == 0) {
    uint32_t now = (uint32_t)strtoul(step + 10, NULL, 10);
    printf(state_take_back_last_entry(now) ? "taken-back" : "refused");
  } else if (strncmp(step, "take-back-set ", 14) == 0) {
    prv_take_back_set(step + 14);
  } else if (strncmp(step, "change-reps ", 12) == 0) {
    prv_change_reps(step + 12);
  } else if (strncmp(step, "choose ", 7) == 0) {
    prv_choose(step + 7);
  } else if (strncmp(step, "launch ", 7) == 0) {
    prv_launch(step + 7);
  } else if (strcmp(step, "vibration-at") == 0) {
    uint32_t at;
    if (rest_vibration_at(&s_session, &s_workouts, &at)) {
      printf("%lu", (unsigned long)at);
    } else {
      printf("none");
    }
  } else if (strcmp(step, "rest-vibration") == 0) {
    prv_print_rest_vibration();
  } else if (strcmp(step, "fire-timer") == 0) {
    prv_fire_timer();
  } else if (strcmp(step, "refuse-wakeups") == 0) {
    s_refuses_wakeups = true;
    printf("refusing");
  } else if (strcmp(step, "finish") == 0) {
    state_finish_workouts();
    printf("finished");
  } else if (strncmp(step, "received ", 9) == 0) {
    uint8_t lifter = (uint8_t)strtoul(step + 9, NULL, 10);
    printf(state_finished_workout_received(lifter) ? "received" : "refused");
  } else if (strcmp(step, "all-received") == 0) {
    printf(workouts_all_received_by_phone(&s_workouts) ? "yes" : "no");
  } else if (strcmp(step, "discard") == 0) {
    state_discard_finished_workouts();
    printf("discarded");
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
