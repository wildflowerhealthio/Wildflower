// Host-side driver for state.c, rest-vibration.c, and the log with its guard
// (workout-log.c, log-view.c, log-layout.c and windows/appear-guard.c), built
// against the pebble.h stand-in in pebble-stand-in/ and run by state.test.ts,
// workout-log.test.ts, log-view.test.ts and log-layout.test.ts. Persist storage,
// the wakeup and the timers live in memory for the process, so one command line
// is one scenario: steps separated by ';', run in order, each printing one
// result, joined by "; ":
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
//                          "waits" or "left". It is SESSION_ARRIVES_AT
//   arrive-at <now> <bytes>  ->  the same, at now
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
//   start <now>        ->  state_start_workouts, the watch on the first
//                          lifter: "started"
//   start-set <now>    ->  state_start_set by the lifter whose turn it is:
//                          "set-started" or "refused"
//   start-set-of <lifter> <now>  ->  state_start_set by that lifter, the same
//                          way
//   start-warm-up-of <lifter> <now>  ->  state_start_warm_up by that lifter:
//                          "warm-up-started" or "refused"
//   enter-warm-up <now>  ->  state_enter_warm_up: "entered" or "refused"
//   cancel-set-start <now>  ->  state_cancel_set_start: "cancelled" or
//                          "refused"
//   confirm-cancel <now>  ->  state_confirm_set_start_cancelled: "confirmed"
//   change-wearer <lifter> <now>  ->  state_change_wearer: "changed" or
//                          "refused"
//   wearer-to-offer    ->  state_wearer_to_offer: a lifter, or "nobody"
//   started-set        ->  workouts_started_set: "<exercise> <lifter> <set>
//                          <started_at>", with " warm-up" after it for a
//                          warm-up, or "none"
//   open               ->  log_view_open, as the window does when it is pushed,
//                          after every act and for a session taken: "opened"
//   refresh            ->  log_view_refresh, as the window does for what changes
//                          without a press: "refreshed"
//   press <button> <now>  ->  log_view_press of select, up, down, back, hold-up
//                          or hold-down, what it does done by state_do, and the
//                          view opened again after that: "stay", "leave",
//                          "done", or "timed-out" where that finished the
//                          workouts instead
//   pass <ms>          ->  that long without a press; the second for which the
//                          view ignores Select runs down, on the window's own
//                          guard: "passed"
//   ignoring           ->  whether a Select now would be ignored: "yes" or "no"
//   view               ->  the end of the log, " | " the stop the cursor is at,
//                          " | " what is changed there with the answer so far,
//                          " | " what Select does
//   log                ->  the lines, " | " the end, with "who-goes-first" after
//                          it when that is asked, " | " the choices, each list
//                          joined by ", "
//   layout             ->  log_layout_make: "<offset> <highlight_top>
//                          <highlight_height> <select_middle> <pinned exercise
//                          or none> |" and each item's height
//   mark-layout        ->  the layout now is the one the way step goes from:
//                          "marked"
//   way <ms>           ->  log_layout_on_the_way from the layout marked to the
//                          one now, as layout prints one
//   unanswered         ->  state_has_unanswered_session: "yes" or "no"
//   arrived-at         ->  s_session_arrived_at
//   enter <reps> <now>      ->  state_enter_set: "entered" or "refused"
//   sit-out <lifter> <now>  ->  state_sit_out: "sat-out" or "refused"
//   take-back <now>    ->  state_take_back_entry of workouts_last_entry:
//                          "taken-back" or "refused"
//   take-back-set <exercise> <lifter> <set> <entered_after_seconds> <now>  ->
//                          state_take_back_entry of that set: "taken-back"
//                          or "refused"
//   take-back-warm-up <exercise> <lifter> <entered_after_seconds> <now>  ->
//                          the same, of that warm-up
//   offers-warm-up-again <exercise> <lifter> <entered_after_seconds>  ->
//                          workout_log_offers_warm_up_again of that warm-up:
//                          "yes" or "no"
//   take-back-sit-out <exercise> <lifter> <entered_after_seconds> <now>  ->
//                          the same, of that sit-out
//   change-reps <exercise> <lifter> <set> <entered_after_seconds> <reps> <now>  ->
//                          state_change_reps: "changed" or "refused"
//   choose <exercise> <now>  ->  state_choose_exercise: "chosen" or "refused"
//   finish             ->  state_finish_workouts: "finished"
//   heart-rate <beats_per_minute> <now>  ->  state_add_heart_rate: "measured"
//   persist-heart-rate ->  state_persist_heart_rate: "persisted"
//   heart-rate-of <lifter>  ->  heart_rate_trace_samples_of: the lifter's
//                          samples, or "none"
//   received <lifter>  ->  state_finished_workout_received: "received" or
//                          "refused"
//   all-received       ->  workouts_all_received_by_phone: "yes" or "no"
//   discard            ->  state_discard_finished_workouts: "discarded"
//   cancel-workouts    ->  state_cancel_workouts: "cancelled"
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
#include "../src/c/log-layout.h"
#include "../src/c/log-view.h"
#include "../src/c/rest-vibration.h"
#include "../src/c/rest.h"
#include "../src/c/session-wire.h"
#include "../src/c/state.h"
#include "../src/c/windows/appear-guard.h"
#include "../src/c/workouts-persisted.h"

#define MAX_PERSISTED 32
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
#define MAX_CHANGES 1024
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

// The timer stand-in, never run by a clock. The app registers two here, each
// one at a time: the rest vibration's, with no context, which the fire-timer
// step calls, and the guard's (windows/appear-guard.c), which the pass step does.
struct AppTimer {
  bool is_running;
  uint32_t timeout_ms;
  AppTimerCallback callback;
  void *callback_data;
};

static AppTimer s_rest_timer;
static AppTimer s_guard_timer;

AppTimer *app_timer_register(uint32_t timeout_ms, AppTimerCallback callback, void *callback_data) {
  AppTimer *timer = callback_data == NULL ? &s_rest_timer : &s_guard_timer;
  if (timer->is_running) {
    fprintf(stderr, "a second timer registered before the first was cancelled\n");
    exit(1);
  }
  *timer = (AppTimer){
    .is_running = true,
    .timeout_ms = timeout_ms,
    .callback = callback,
    .callback_data = callback_data,
  };
  return timer;
}

void app_timer_cancel(AppTimer *timer_handle) {
  timer_handle->is_running = false;
}

// Calls timer's callback: Pebble forgets a timer as it does.
static void prv_run_timer(AppTimer *timer) {
  timer->is_running = false;
  timer->callback(timer->callback_data);
}

static int s_vibration_count;

void vibes_enqueue_custom_pattern(VibePattern pattern) {
  // Any pattern counts as one vibration.
  (void)pattern;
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
  if (!s_rest_timer.is_running) {
    fprintf(stderr, "no timer to fire\n");
    exit(1);
  }
  int vibration_count_before = s_vibration_count;
  prv_run_timer(&s_rest_timer);
  prv_print_whether_vibrated(vibration_count_before);
}

static void prv_print_rest_vibration(void) {
  if (s_rest_timer.is_running) {
    printf("timer %lu", (unsigned long)s_rest_timer.timeout_ms);
  }
  if (s_has_wakeup) {
    printf("%swakeup %lu", s_rest_timer.is_running ? " " : "", (unsigned long)s_wakeup_at);
  }
  if (!s_rest_timer.is_running && !s_has_wakeup) {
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

// When a session arrives whose step doesn't say.
#define SESSION_ARRIVES_AT 1799999000u

static void prv_arrive(char *args, uint32_t now) {
  static const char *const arrivals[] = { "taken", "already-held", "asks", "waits", "left" };
  Session session = prv_take_session(args);
  printf("%s", arrivals[state_session_arrived(&session, now)]);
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

// Takes back the sit-out or warm-up, of kind, the numbers that start args name.
static void prv_take_back_entry_of_kind(EntryKind kind, char *args) {
  Entry entry = { .kind = kind };
  entry.exercise = (uint8_t)prv_take_number(&args);
  entry.lifter = (uint8_t)prv_take_number(&args);
  entry.entered_after_seconds = (uint16_t)prv_take_number(&args);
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

static void prv_start_set(uint8_t lifter, uint32_t now) {
  printf(state_start_set(lifter, now) ? "set-started" : "refused");
}

static void prv_print_started_set(void) {
  StartedSet started_set;
  if (workouts_started_set(&s_session, &s_workouts, &started_set)) {
    const Turn *turn = &started_set.turn;
    printf("%u %u %u ", turn->exercise, turn->lifter, turn->set);
    printf("%lu", (unsigned long)started_set.started_at);
    if (started_set.is_warm_up) {
      printf(" warm-up");
    }
  } else {
    printf("none");
  }
}

static void prv_take_back_last_entry(uint32_t now) {
  Entry last_entry;
  bool taken_back = workouts_last_entry(&s_session, &s_workouts, &last_entry) &&
    state_take_back_entry(&last_entry, now);
  printf(taken_back ? "taken-back" : "refused");
}

static LogView s_view;
static AppearGuard s_select_guard;

static void prv_guard_select(void) {
  if (s_view.starts_ignoring_select) {
    appear_guard_start(&s_select_guard);
  }
}

static void prv_open(void) {
  HeldWorkouts held = state_held_workouts();
  log_view_open(&held, &s_view);
  prv_guard_select();
}

static void prv_refresh(void) {
  HeldWorkouts held = state_held_workouts();
  log_view_refresh(&held, &s_view);
  prv_guard_select();
}

static void prv_press(char *args) {
  static const char *const presses[] = { "select", "up", "down", "back", "hold-up", "hold-down" };
  char *now_text = strchr(args, ' ');
  *now_text++ = '\0';
  uint32_t now = (uint32_t)strtoul(now_text, NULL, 10);
  state_confirm_set_start_cancelled(now);
  int press = 0;
  while (strcmp(presses[press], args) != 0) {
    press++;
  }
  if (!appear_guard_ignores_press(&s_select_guard)) {
    s_view.ignores_select = false;
  }
  HeldWorkouts held = state_held_workouts();
  LogAct act = log_view_press(&held, (LogPress)press, &s_view);
  prv_guard_select();
  if (act.kind == ActLeaveApp) {
    printf("leave");
  } else if (!state_do(&act, now)) {
    prv_open();
    printf("timed-out");
  } else if (act.kind == ActNone) {
    printf("stay");
  } else {
    prv_open();
    printf("done");
  }
}

static void prv_pass(uint32_t passed_ms) {
  if (!s_guard_timer.is_running) {
    return;
  }
  if (passed_ms >= s_guard_timer.timeout_ms) {
    prv_run_timer(&s_guard_timer);
  } else {
    s_guard_timer.timeout_ms -= passed_ms;
  }
}

static void prv_print_line(const LogLine *line) {
  const Entry *entry = &line->entry;
  switch (line->kind) {
    case LinePlan:
      printf("plan");
      break;
    case LineWearer:
      printf("wearer");
      break;
    case LineExercise:
      printf("exercise %u", line->exercise);
      break;
    case LineEntry:
      if (entry->kind == EntrySitOut) {
        printf("sit-out %u %u", entry->exercise, entry->lifter);
      } else if (entry->kind == EntryWarmUp) {
        printf("warm-up %u %u", entry->exercise, entry->lifter);
      } else {
        printf("set %u %u %u %u", entry->exercise, entry->lifter, entry->set, entry->reps);
      }
      break;
    case LineFinished:
      printf("finished");
      break;
    case LineCancelWorkout:
      printf("cancel-workout");
      break;
  }
}

static void prv_print_choice(const LogChoice *choice) {
  static const char *const kinds[] = {
    "start",        "wearer",        "exercise",         "set-of",         "warm-up-of",
    "finish-early", "finish",        "new-plan",         "keep-lifting",   "take-new-plan",
    "discard",      "keep-workouts", "discard-for-good", "cancel-workout", "cancel-for-good",
  };
  printf("%s", kinds[choice->kind]);
  if (choice->kind == ChoiceWearer || choice->kind == ChoiceSet || choice->kind == ChoiceWarmUp) {
    printf(" %u", choice->lifter);
  } else if (choice->kind == ChoiceExercise) {
    printf(" %u", choice->exercise);
  }
}

static void prv_print_end(void) {
  static const char *const ends[] = {
    "waits-for-plan", "shows-plan",        "asks-wearer", "asks-exercise",  "offers-set",
    "set-under-way",  "warm-up-under-way", "all-done",    "asks-to-finish", "asks-to-take-new-plan",
    "sending",        "asks-to-discard",   "on-phone",    "asks-to-cancel",
  };
  printf("%s", ends[s_view.log.end]);
}

static void prv_print_wearer(WearerAnswer wearer) {
  if (wearer.has_lifter) {
    printf("%u", wearer.lifter);
  } else {
    printf("nobody");
  }
}

static void prv_print_changed(void) {
  if (s_view.log.end == EndHasSetUnderWay || s_view.edit == EditReps) {
    if (s_view.answers_other_than_reps) {
      printf("reps other");
    } else {
      printf("reps %u", s_view.reps);
    }
  } else if (s_view.edit == EditWearer) {
    printf("wearer ");
    prv_print_wearer(s_view.wearer);
  } else {
    printf(s_view.edit == EditSitOut || s_view.edit == EditWarmUp ? "take-back" : "nothing");
  }
}

static void prv_print_view(void) {
  static const char *const selects[] = { "nothing", "starts", "answers", "changes" };
  LogStop stop = log_view_stop(&s_view);
  prv_print_end();
  printf(" | ");
  switch (stop.kind) {
    case StopLine:
      prv_print_line(&s_view.log.lines[stop.index]);
      break;
    case StopEnd:
      printf("end");
      break;
    case StopChoice:
      prv_print_choice(&s_view.log.choices[stop.index]);
      break;
  }
  if (stop.plan_exercise > 0) {
    printf(" from %u", stop.plan_exercise);
  }
  printf(" | ");
  prv_print_changed();
  printf(" | %s", selects[log_view_select(&s_view)]);
}

static void prv_print_log(void) {
  for (uint16_t line = 0; line < s_view.log.line_count; line++) {
    printf(line == 0 ? "" : ", ");
    prv_print_line(&s_view.log.lines[line]);
  }
  printf(" | ");
  prv_print_end();
  printf(s_view.log.asks_who_goes_first ? " who-goes-first | " : " | ");
  for (uint8_t choice = 0; choice < s_view.log.choice_count; choice++) {
    printf(choice == 0 ? "" : ", ");
    prv_print_choice(&s_view.log.choices[choice]);
  }
}

static LogLayout s_marked_layout;

static LogLayout *prv_make_layout(void) {
  LogLayout *layout = malloc(sizeof(LogLayout));
  log_layout_make(&s_session, &s_view, layout);
  return layout;
}

static void prv_print_and_free_layout(LogLayout *layout) {
  printf(
    "%d %d %d %d ",
    layout->offset,
    layout->highlight_top,
    layout->highlight_height,
    log_layout_select_middle(&s_view, layout)
  );
  uint8_t exercise;
  if (log_layout_pinned_exercise(&s_view, layout, &exercise)) {
    printf("%u |", exercise);
  } else {
    printf("none |");
  }
  for (uint16_t item = 0; item < layout->item_count; item++) {
    printf(" %d", layout->heights[item]);
  }
  free(layout);
}

static void prv_print_way(uint32_t elapsed_ms) {
  LogLayout *to = prv_make_layout();
  if (s_marked_layout.item_count != to->item_count) {
    log_layout_below(to, &s_marked_layout);
  }
  LogLayout *shown = malloc(sizeof(LogLayout));
  log_layout_on_the_way(&s_marked_layout, to, elapsed_ms, shown);
  free(to);
  prv_print_and_free_layout(shown);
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
    memset(&s_heart_rate_trace, 0x55, sizeof(s_heart_rate_trace));
    memset(&s_waiting_session, 0x55, sizeof(s_waiting_session));
    s_session_arrived_at = 0x55555555;
    s_has_waiting_session = true;
    s_has_session = true;
    s_rest_timer.is_running = false;
    s_guard_timer.is_running = false;
    state_load();
    prv_print_session();
  } else if (strncmp(step, "arrive ", 7) == 0) {
    prv_arrive(step + 7, SESSION_ARRIVES_AT);
  } else if (strncmp(step, "arrive-at ", 10) == 0) {
    char *args = step + 10;
    uint32_t now = prv_take_number(&args);
    prv_arrive(args, now);
  } else if (strcmp(step, "arrived-at") == 0) {
    printf("%lu", (unsigned long)s_session_arrived_at);
  } else if (strcmp(step, "unanswered") == 0) {
    printf(state_has_unanswered_session() ? "yes" : "no");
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
    state_start_workouts(0, (uint32_t)strtoul(step + 6, NULL, 10));
    printf("started");
  } else if (strncmp(step, "start-set ", 10) == 0) {
    Turn turn = { 0 };
    workouts_turn(&s_session, &s_workouts, &turn);
    prv_start_set(turn.lifter, (uint32_t)strtoul(step + 10, NULL, 10));
  } else if (strncmp(step, "start-set-of ", 13) == 0) {
    char *args = step + 13;
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    prv_start_set(lifter, prv_take_number(&args));
  } else if (strncmp(step, "start-warm-up-of ", 17) == 0) {
    char *args = step + 17;
    uint8_t lifter = (uint8_t)prv_take_number(&args);
    printf(state_start_warm_up(lifter, prv_take_number(&args)) ? "warm-up-started" : "refused");
  } else if (strncmp(step, "enter-warm-up ", 14) == 0) {
    uint32_t now = (uint32_t)strtoul(step + 14, NULL, 10);
    printf(state_enter_warm_up(now) ? "entered" : "refused");
  } else if (strncmp(step, "cancel-set-start ", 17) == 0) {
    uint32_t now = (uint32_t)strtoul(step + 17, NULL, 10);
    printf(state_cancel_set_start(now) ? "cancelled" : "refused");
  } else if (strncmp(step, "confirm-cancel ", 15) == 0) {
    state_confirm_set_start_cancelled((uint32_t)strtoul(step + 15, NULL, 10));
    printf("confirmed");
  } else if (strncmp(step, "change-wearer ", 14) == 0) {
    char *args = step + 14;
    uint8_t wearer = (uint8_t)prv_take_number(&args);
    printf(state_change_wearer(wearer, prv_take_number(&args)) ? "changed" : "refused");
  } else if (strcmp(step, "wearer-to-offer") == 0) {
    prv_print_wearer(state_wearer_to_offer());
  } else if (strncmp(step, "pass ", 5) == 0) {
    prv_pass((uint32_t)strtoul(step + 5, NULL, 10));
    printf("passed");
  } else if (strcmp(step, "started-set") == 0) {
    prv_print_started_set();
  } else if (strcmp(step, "open") == 0) {
    prv_open();
    printf("opened");
  } else if (strcmp(step, "ignoring") == 0) {
    bool ignores = s_view.ignores_select && appear_guard_ignores_press(&s_select_guard);
    printf(ignores ? "yes" : "no");
  } else if (strcmp(step, "refresh") == 0) {
    prv_refresh();
    printf("refreshed");
  } else if (strcmp(step, "log") == 0) {
    prv_print_log();
  } else if (strcmp(step, "layout") == 0) {
    prv_print_and_free_layout(prv_make_layout());
  } else if (strcmp(step, "mark-layout") == 0) {
    log_layout_make(&s_session, &s_view, &s_marked_layout);
    printf("marked");
  } else if (strncmp(step, "way ", 4) == 0) {
    prv_print_way((uint32_t)strtoul(step + 4, NULL, 10));
  } else if (strncmp(step, "press ", 6) == 0) {
    prv_press(step + 6);
  } else if (strcmp(step, "view") == 0) {
    prv_print_view();
  } else if (strncmp(step, "enter ", 6) == 0) {
    prv_enter(step + 6);
  } else if (strncmp(step, "sit-out ", 8) == 0) {
    prv_sit_out(step + 8);
  } else if (strncmp(step, "take-back ", 10) == 0) {
    prv_take_back_last_entry((uint32_t)strtoul(step + 10, NULL, 10));
  } else if (strncmp(step, "offers-warm-up-again ", 21) == 0) {
    char *args = step + 21;
    Entry entry = { .kind = EntryWarmUp };
    entry.exercise = (uint8_t)prv_take_number(&args);
    entry.lifter = (uint8_t)prv_take_number(&args);
    entry.entered_after_seconds = (uint16_t)prv_take_number(&args);
    bool offers = workout_log_offers_warm_up_again(&s_session, &s_workouts, &entry);
    printf(offers ? "yes" : "no");
  } else if (strncmp(step, "take-back-warm-up ", 18) == 0) {
    prv_take_back_entry_of_kind(EntryWarmUp, step + 18);
  } else if (strncmp(step, "take-back-sit-out ", 18) == 0) {
    prv_take_back_entry_of_kind(EntrySitOut, step + 18);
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
  } else if (strncmp(step, "heart-rate ", 11) == 0) {
    char *args = step + 11;
    int32_t beats_per_minute = (int32_t)prv_take_number(&args);
    state_add_heart_rate(beats_per_minute, prv_take_number(&args));
    printf("measured");
  } else if (strcmp(step, "persist-heart-rate") == 0) {
    state_persist_heart_rate();
    printf("persisted");
  } else if (strncmp(step, "heart-rate-of ", 14) == 0) {
    uint8_t samples[HEART_RATE_TRACE_MAX_SAMPLES];
    uint8_t lifter = (uint8_t)strtoul(step + 14, NULL, 10);
    uint16_t count =
      heart_rate_trace_samples_of(&s_heart_rate_trace, lifter, WORKOUTS_MAX_SECONDS, samples);
    if (count == 0) {
      printf("none");
    }
    driver_bytes_print(samples, count);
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
  } else if (strcmp(step, "cancel-workouts") == 0) {
    state_cancel_workouts();
    printf("cancelled");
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
