#include <pebble.h>

#include "finished-workout-sender.h"
#include "finished-workout-wire.h"
#include "rest-vibration.h"
#include "session-wire.h"
#include "state.h"
#include "ticks.h"
#include "views/top-line.h"
#include "windows/finished-window.h"
#include "windows/new-session-window.h"
#include "windows/phase-window.h"

// PebbleKit JS answers a FinishedWorkout message once it keeps the workout:
// the FinishedWorkoutReceived key, laid out in finished-workout-wire.h. An
// answer for another session, or for no workout the watch holds, changes
// nothing.
static void prv_finished_workout_received(const Tuple *received_tuple) {
  uint8_t lifter;
  if (
    !s_has_session || received_tuple->type != TUPLE_BYTE_ARRAY ||
    !finished_workout_received_wire_decode(
      &s_session,
      received_tuple->value->data,
      received_tuple->length,
      &lifter
    ) ||
    !state_finished_workout_received(lifter)
  ) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "The phone's answer is for no finished workout held; ignoring it");
    return;
  }
  finished_window_refresh();
}

// PebbleKit JS sends the session when the settings page saves and whenever
// the app starts: the Session key, laid out in session-wire.h. A message that
// doesn't decode changes nothing.
static void prv_inbox_received(DictionaryIterator *iterator, void *context) {
  Tuple *received_tuple = dict_find(iterator, MESSAGE_KEY_FinishedWorkoutReceived);
  if (received_tuple != NULL) {
    prv_finished_workout_received(received_tuple);
    return;
  }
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
  // A session that decodes is proof the phone's side is listening: finished
  // workouts it has not confirmed are sent again now, not at the next start.
  finished_workout_sender_send_unconfirmed();
  switch (state_session_arrived(&session)) {
    case SessionTaken:
      phase_window_show();
      break;
    case SessionAlreadyHeld:
      // The question was about a session that is no longer the phone's.
      // The timeline stays as it is, with the reps a lifter has counted down
      // for a short set.
      new_session_window_hide();
      break;
    case SessionAsksToReplaceWorkouts:
      new_session_window_show();
      break;
    case SessionWaits:
    case SessionLeftForUnconfirmedWorkouts:
      break;
  }
}

static void prv_inbox_dropped(AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "Message from the phone dropped: %d", (int)reason);
}

// How often the heart rate is asked for: more often than the trace keeps one, so
// a reading that comes late leaves no sample without. Any period up to the
// sensor's 20-second warm-up keeps the sensor on throughout, so asking less
// often than this saves little.
#define HEART_RATE_SAMPLE_PERIOD_SECONDS 3

static void prv_on_health_data(HealthEventType type, void *context) {
  if (type != HealthEventHeartRateUpdate) {
    return;
  }
  state_add_heart_rate(
    (int32_t)health_service_peek_current_value(HealthMetricHeartRateRawBPM),
    (uint32_t)time(NULL)
  );
  top_line_refresh();
}

static void prv_subscribe_heart_rate(void) {
  bool health_service_subscribe_success = health_service_events_subscribe(prv_on_health_data, NULL);
  bool sample_rate_success = health_service_subscribe_success &&
    health_service_set_heart_rate_sample_period(HEART_RATE_SAMPLE_PERIOD_SECONDS);
  top_line_set_heart_rate_available(sample_rate_success);
  top_line_refresh();
}

static void prv_unsubscribe_heart_rate(void) {
  health_service_events_unsubscribe();
  health_service_set_heart_rate_sample_period(0);
}

int main(void) {
  state_load();
  uint32_t now = (uint32_t)time(NULL);
  state_finish_timed_out_workouts(now);
  rest_vibration_at_launch(&s_session, &s_workouts, now);
  phase_window_show();

  app_message_register_inbox_received(prv_inbox_received);
  app_message_register_inbox_dropped(prv_inbox_dropped);
  uint32_t outbox_size = finished_workout_sender_init();
  // The inbox fits the session, the larger of the phone's two messages, and
  // the outbox a finished workout.
  AppMessageResult open_result = app_message_open(SESSION_WIRE_INBOX_SIZE, outbox_size);
  if (open_result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "AppMessage not opened: %d", (int)open_result);
  }
  finished_workout_sender_send_unconfirmed();

  prv_subscribe_heart_rate();
  ticks_subscribe();

  app_event_loop();

  finished_workout_sender_deinit();
  ticks_unsubscribe();
  prv_unsubscribe_heart_rate();
  state_persist_heart_rate();
}
