#include <pebble.h>

#include "appear-guard.h"

// Long enough for a double press, and for a hold begun as the window appears
// to be recognised as one.
#define APPEAR_GUARD_MS 1000

static void prv_on_timer(void *context) {
  AppearGuard *appear_guard = context;
  appear_guard->timer = NULL;
}

void appear_guard_start(AppearGuard *appear_guard) {
  appear_guard_stop(appear_guard);
  appear_guard->timer = app_timer_register(APPEAR_GUARD_MS, prv_on_timer, appear_guard);
}

bool appear_guard_ignores_press(const AppearGuard *appear_guard) {
  return appear_guard->timer != NULL;
}

void appear_guard_stop(AppearGuard *appear_guard) {
  if (appear_guard->timer != NULL) {
    app_timer_cancel(appear_guard->timer);
    appear_guard->timer = NULL;
  }
}
