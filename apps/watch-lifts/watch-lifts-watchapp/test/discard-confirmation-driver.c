// Host-side driver for discard-confirmation.c and the appear-guard.c under
// it, built and run by discard-confirmation.test.ts against the pebble.h
// stand-in in pebble-stand-in/. One command line is one scenario on one
// DiscardConfirmation: steps separated by ';', run in order, each printing
// one result, joined by "; ":
//   start          ->  discard_confirmation_start: "started"
//   hold           ->  discard_confirmation_on_select_held: "ignored", "asks"
//                      or "discards"
//   press          ->  discard_confirmation_ignores_press: "ignored" or
//                      "counts"
//   keep           ->  discard_confirmation_keep: "kept"
//   asks           ->  whether "Discard these workouts?" is asked: "yes" or
//                      "no"
//   second-passes  ->  the timer running, if any, fires: "passed"
//   stop           ->  discard_confirmation_stop: "stopped"
//   timers         ->  how many timers are running
// The timer stand-in holds one timer at a time, and exits when a second is
// registered while one runs or one is cancelled that is not running: the
// guard never leaves a timer behind.

#include <pebble.h>

#include "../src/c/windows/discard-confirmation.h"

struct AppTimer {
  bool running;
  uint32_t timeout_ms;
  AppTimerCallback callback;
  void *callback_data;
};

static AppTimer s_timer;

AppTimer *app_timer_register(uint32_t timeout_ms, AppTimerCallback callback, void *callback_data) {
  if (s_timer.running) {
    fprintf(stderr, "a timer registered while one is running\n");
    exit(1);
  }
  s_timer = (AppTimer){
    .running = true,
    .timeout_ms = timeout_ms,
    .callback = callback,
    .callback_data = callback_data,
  };
  return &s_timer;
}

void app_timer_cancel(AppTimer *timer_handle) {
  if (timer_handle != &s_timer || !s_timer.running) {
    fprintf(stderr, "a timer cancelled that is not running\n");
    exit(1);
  }
  s_timer.running = false;
}

static void prv_second_passes(void) {
  if (s_timer.running && s_timer.timeout_ms <= 1000) {
    s_timer.running = false;
    s_timer.callback(s_timer.callback_data);
  }
}

static DiscardConfirmation s_discard_confirmation;

static void prv_step(const char *step) {
  while (*step == ' ') {
    step++;
  }
  if (strcmp(step, "start") == 0) {
    discard_confirmation_start(&s_discard_confirmation);
    printf("started");
  } else if (strcmp(step, "hold") == 0) {
    static const char *const holds[] = { "ignored", "asks", "discards" };
    printf("%s", holds[discard_confirmation_on_select_held(&s_discard_confirmation)]);
  } else if (strcmp(step, "press") == 0) {
    bool ignored = discard_confirmation_ignores_press(&s_discard_confirmation);
    printf(ignored ? "ignored" : "counts");
  } else if (strcmp(step, "keep") == 0) {
    discard_confirmation_keep(&s_discard_confirmation);
    printf("kept");
  } else if (strcmp(step, "asks") == 0) {
    printf(s_discard_confirmation.asks_to_confirm ? "yes" : "no");
  } else if (strcmp(step, "second-passes") == 0) {
    prv_second_passes();
    printf("passed");
  } else if (strcmp(step, "stop") == 0) {
    discard_confirmation_stop(&s_discard_confirmation);
    printf("stopped");
  } else if (strcmp(step, "timers") == 0) {
    printf("%d", s_timer.running ? 1 : 0);
  } else {
    fprintf(stderr, "unknown step: %s\n", step);
    exit(1);
  }
}

int main(void) {
  char line[1024];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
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
