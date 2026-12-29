#include <pebble.h>

#include "finished-workout-sender.h"
#include "finished-workout-wire.h"
#include "state.h"

// How long after a round of sends the workouts still unconfirmed are sent
// again, and how many times.
#define FINISHED_WORKOUT_SENDER_RESEND_MS 5000
#define FINISHED_WORKOUT_SENDER_MAX_RESENDS 5

// Whether a message is in the outbox, and then whose workout it carries.
static bool s_is_sending;
static uint8_t s_lifter_being_sent;
// Running between a round of sends and the next; NULL otherwise.
static AppTimer *s_resend_timer;
static uint8_t s_resend_count;

static void prv_send_from(uint8_t first_lifter);

static void prv_on_resend_timer(void *context) {
  s_resend_timer = NULL;
  prv_send_from(0);
}

// A round is over, delivered or not: the next one follows unless this was
// the last.
static void prv_resend_later(void) {
  if (s_resend_count == FINISHED_WORKOUT_SENDER_MAX_RESENDS || s_resend_timer != NULL) {
    return;
  }
  s_resend_count++;
  s_resend_timer = app_timer_register(FINISHED_WORKOUT_SENDER_RESEND_MS, prv_on_resend_timer, NULL);
}

static bool prv_is_unconfirmed(uint8_t lifter) {
  return workouts_entered_set_count(&s_workouts, lifter) > 0 &&
    !s_workouts.received_by_phone[lifter];
}

// How many bytes of a finished workout the outbox main opened has room for.
static size_t s_wire_capacity;

static bool prv_send(uint8_t lifter) {
  // Static: too large for the app's stack.
  static uint8_t bytes[FINISHED_WORKOUT_WIRE_MAX_SIZE];
  size_t size = finished_workout_wire_encode(
    &s_session,
    &s_workouts,
    &s_heart_rate_trace,
    lifter,
    bytes,
    s_wire_capacity
  );
  DictionaryIterator *iterator;
  return app_message_outbox_begin(&iterator) == APP_MSG_OK &&
    dict_write_data(iterator, MESSAGE_KEY_FinishedWorkout, bytes, size) == DICT_OK &&
    app_message_outbox_send() == APP_MSG_OK;
}

// Sends the workout of the first lifter from first_lifter on whose workout
// the phone has not confirmed; the outbox's sent handler sends the next. With
// none left to send the round is over, and another follows while any workout
// is unconfirmed.
static void prv_send_from(uint8_t first_lifter) {
  if (!s_has_session || s_workouts.phase != WorkoutsFinished || s_is_sending) {
    return;
  }
  for (uint8_t lifter = first_lifter; lifter < s_session.lifter_count; lifter++) {
    if (!prv_is_unconfirmed(lifter)) {
      continue;
    }
    if (prv_send(lifter)) {
      s_is_sending = true;
      s_lifter_being_sent = lifter;
    } else {
      APP_LOG(APP_LOG_LEVEL_ERROR, "Finished workout of lifter %u not sent", lifter);
      prv_resend_later();
    }
    return;
  }
  if (!workouts_all_received_by_phone(&s_workouts)) {
    prv_resend_later();
  }
}

static void prv_outbox_sent(DictionaryIterator *iterator, void *context) {
  s_is_sending = false;
  prv_send_from(s_lifter_being_sent + 1);
}

static void prv_outbox_failed(
  DictionaryIterator *iterator,
  AppMessageResult reason,
  void *context
) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "Finished workout not delivered to the phone: %d", (int)reason);
  s_is_sending = false;
  prv_resend_later();
}

// The phone is back in reach while the app is open: the workouts it has not
// confirmed are sent now.
static void prv_on_phone_connection(bool is_connected) {
  if (is_connected) {
    finished_workout_sender_send_unconfirmed();
  }
}

uint32_t finished_workout_sender_init(void) {
  uint32_t outbox_size = FINISHED_WORKOUT_WIRE_OUTBOX_SIZE(FINISHED_WORKOUT_WIRE_MAX_SIZE);
  uint32_t largest_outbox_size = app_message_outbox_size_maximum();
  if (outbox_size > largest_outbox_size) {
    outbox_size = largest_outbox_size;
  }
  s_wire_capacity = outbox_size - FINISHED_WORKOUT_WIRE_OUTBOX_SIZE(0);
  app_message_register_outbox_sent(prv_outbox_sent);
  app_message_register_outbox_failed(prv_outbox_failed);
  connection_service_subscribe((ConnectionHandlers){ .pebble_app_connection_handler =
                                                       prv_on_phone_connection });
  return outbox_size;
}

void finished_workout_sender_deinit(void) {
  connection_service_unsubscribe();
}

void finished_workout_sender_send_unconfirmed(void) {
  s_resend_count = 0;
  prv_send_from(0);
}
