#include <pebble.h>

#include "session-wire.h"
#include "state.h"
#include "views/stats-bar-layer.h"
#include "windows/new-session-window.h"
#include "windows/phase-window.h"

// PebbleKit JS sends the session when the settings page saves and whenever
// the app starts: the Session key, laid out in session-wire.h. A message that
// doesn't decode changes nothing.
static void prv_inbox_received(DictionaryIterator *iterator, void *context) {
  Tuple *session_tuple = dict_find(iterator, MESSAGE_KEY_Session);
  if (session_tuple == NULL || session_tuple->type != TUPLE_BYTE_ARRAY) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Message from the phone has no Session bytes; ignoring it");
    return;
  }
  Session session;
  if (!session_wire_decode(session_tuple->value->data, session_tuple->length, &session)) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Session message doesn't decode; ignoring it");
    return;
  }
  // Workouts that have timed out are finished, not under way, when it comes
  // to what the session does.
  phase_window_show_if_timed_out();
  bool had_waiting_session = s_has_waiting_session;
  switch (state_session_arrived(&session)) {
    case SessionTaken:
      phase_window_show();
      break;
    case SessionAlreadyHeld:
      // The question, or the finished window's line, was about a session
      // that is no longer the phone's. The exercise window stays as it is,
      // with the reps a lifter has counted down for a short set.
      new_session_window_hide();
      if (had_waiting_session && s_workouts.phase == WorkoutsFinished) {
        phase_window_show();
      }
      break;
    case SessionAsksToReplaceWorkouts:
      new_session_window_show();
      break;
    case SessionWaits:
      // The finished window says a session is waiting, and guards the hold
      // that would take it from the moment it says so.
      if (s_workouts.phase == WorkoutsFinished) {
        phase_window_show();
      }
      break;
  }
}

static void prv_inbox_dropped(AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "Message from the phone dropped: %d", (int)reason);
}

static void prv_on_health_data(HealthEventType type, void *context) {
  if (type != HealthEventHeartRateUpdate) {
    return;
  }
  stats_bar_layer_refresh_all();
}

static void prv_on_minute_tick(struct tm *tick_time, TimeUnits units_changed) {
  stats_bar_layer_refresh_all();
}

static void prv_subscribe_heart_rate(void) {
  bool health_service_subscribe_success = health_service_events_subscribe(prv_on_health_data, NULL);
  bool sample_rate_success =
    health_service_subscribe_success && health_service_set_heart_rate_sample_period(15);
  stats_bar_layer_set_heart_rate_available(sample_rate_success);
  stats_bar_layer_refresh_all();
}

static void prv_unsubscribe_heart_rate(void) {
  health_service_events_unsubscribe();
  health_service_set_heart_rate_sample_period(0);
}

static void prv_subscribe_minute_ticks(void) {
  tick_timer_service_subscribe(MINUTE_UNIT, prv_on_minute_tick);
}

static void prv_unsubscribe_minute_ticks(void) {
  tick_timer_service_unsubscribe();
}

int main(void) {
  state_load();
  state_finish_timed_out_workouts((uint32_t)time(NULL));
  phase_window_show();

  app_message_register_inbox_received(prv_inbox_received);
  app_message_register_inbox_dropped(prv_inbox_dropped);
  // The inbox fits the session (SESSION_WIRE_INBOX_SIZE); the watch sends the
  // phone nothing, so the outbox is empty.
  app_message_open(SESSION_WIRE_INBOX_SIZE, 0);

  prv_subscribe_heart_rate();
  prv_subscribe_minute_ticks();

  app_event_loop();

  prv_unsubscribe_minute_ticks();
  prv_unsubscribe_heart_rate();
}
