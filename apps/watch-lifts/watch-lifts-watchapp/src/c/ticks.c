#include <pebble.h>

#include "ticks.h"
#include "views/stats-bar-layer.h"

static TicksSecondHandler s_second_handler;
static void *s_second_handler_context;

static void prv_on_tick(struct tm *tick_time, TimeUnits units_changed) {
  if (units_changed & MINUTE_UNIT) {
    stats_bar_layer_refresh_all();
  }
  if (s_second_handler != NULL) {
    s_second_handler(s_second_handler_context);
  }
}

// Subscribing again replaces the subscription.
static void prv_subscribe(void) {
  tick_timer_service_subscribe(s_second_handler != NULL ? SECOND_UNIT : MINUTE_UNIT, prv_on_tick);
}

void ticks_subscribe(void) {
  prv_subscribe();
}

void ticks_unsubscribe(void) {
  tick_timer_service_unsubscribe();
}

void ticks_watch_seconds(TicksSecondHandler handler, void *context) {
  bool was_watching = s_second_handler != NULL;
  s_second_handler = handler;
  s_second_handler_context = context;
  if (!was_watching) {
    prv_subscribe();
  }
}

void ticks_stop_watching_seconds(void) {
  if (s_second_handler == NULL) {
    return;
  }
  s_second_handler = NULL;
  s_second_handler_context = NULL;
  prv_subscribe();
}
