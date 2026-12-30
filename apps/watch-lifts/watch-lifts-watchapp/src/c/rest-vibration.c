#include <pebble.h>

#include "rest-vibration.h"
#include "rest.h"
#include "state.h"

// Only meaningful while the app runs: NULL when no vibration is ahead.
static AppTimer *s_timer;

// Milliseconds on, off, on, off, on. The motor has one strength, so three long
// pulses are what make this hard to miss with a bar in the hands.
static const uint32_t s_rest_vibration_segments_ms[] = { 600, 200, 600, 200, 600 };

static void prv_vibrate(void) {
  vibes_enqueue_custom_pattern((VibePattern){
    .durations = s_rest_vibration_segments_ms,
    .num_segments = ARRAY_LENGTH(s_rest_vibration_segments_ms),
  });
}

static void prv_on_timer(void *context) {
  // Registered with no context.
  (void)context;
  s_timer = NULL;
  prv_vibrate();
}

// The wakeup's id is persisted so a later run can cancel a wakeup this one
// scheduled.
static void prv_cancel_wakeup(void) {
  WakeupId wakeup_id;
  if (persist_read_data(PersistKeyRestWakeup, &wakeup_id, sizeof(wakeup_id)) == sizeof(wakeup_id)) {
    wakeup_cancel(wakeup_id);
  }
  persist_delete(PersistKeyRestWakeup);
}

// Pebble refuses a wakeup within a minute of another app's, and nothing
// cleverer is tried: the vibration then comes only while the app is open.
static void prv_schedule_wakeup(uint32_t at) {
  WakeupId wakeup_id = wakeup_schedule((time_t)at, 0, false);
  if (wakeup_id < 0) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "Rest wakeup not scheduled: %d", (int)wakeup_id);
    return;
  }
  persist_write_data(PersistKeyRestWakeup, &wakeup_id, sizeof(wakeup_id));
}

void rest_vibration_cancel(void) {
  if (s_timer != NULL) {
    app_timer_cancel(s_timer);
    s_timer = NULL;
  }
  prv_cancel_wakeup();
}

// Schedules the vibration now due with a timer, and returns whether there is
// one, at at.
static bool prv_schedule_timer(
  const Session *session,
  const Workouts *workouts,
  uint32_t now,
  uint32_t *at
) {
  rest_vibration_cancel();
  // Further ahead than the longest rest, the watch's clock was set back since
  // the set was entered, and no moment on it is the right one.
  if (
    !rest_vibration_at(session, workouts, at) || *at <= now ||
    *at - now > REST_SECONDS_AFTER_SHORT_SET
  ) {
    return false;
  }
  s_timer = app_timer_register((*at - now) * 1000, prv_on_timer, NULL);
  return true;
}

void rest_vibration_schedule_in_app(
  const Session *session,
  const Workouts *workouts,
  uint32_t now
) {
  uint32_t at;
  prv_schedule_timer(session, workouts, now, &at);
}

void rest_vibration_schedule(const Session *session, const Workouts *workouts, uint32_t now) {
  uint32_t at;
  if (
    prv_schedule_timer(session, workouts, now, &at) &&
    at - now >= REST_VIBRATION_WAKEUP_MIN_SECONDS_AHEAD
  ) {
    prv_schedule_wakeup(at);
  }
}

void rest_vibration_at_launch(const Session *session, const Workouts *workouts, uint32_t now) {
  Rest rest;
  if (launch_reason() == APP_LAUNCH_WAKEUP && rest_before_turn(session, workouts, &rest)) {
    rest_vibration_cancel();
    prv_vibrate();
    return;
  }
  rest_vibration_schedule(session, workouts, now);
}
