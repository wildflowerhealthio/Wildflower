#pragma once

#include <stdint.h>

#include "session.h"
#include "workouts.h"

// The one vibration, three long pulses, at the moment the lifter whose turn it
// is has rested enough (rest_vibration_at): from a timer while the app runs,
// and from a wakeup, which starts the app again, when it was left.

// A wakeup is scheduled only this far ahead or further: Pebble refuses one
// nearer. A vibration nearer than that comes only while the app stays open.
#define REST_VIBRATION_WAKEUP_MIN_SECONDS_AHEAD 30

// Cancels the vibration scheduled, timer and wakeup, and schedules the one
// now due after now, if any. state.c calls it after every change to the
// workouts, so the vibration scheduled is always the one they give.
void rest_vibration_schedule(const Session *session, const Workouts *workouts, uint32_t now);

// The same with the timer alone, for a change to the workouts that a run after
// this one may not find: a wakeup would start it on workouts without it.
void rest_vibration_schedule_in_app(const Session *session, const Workouts *workouts, uint32_t now);

// Cancels the vibration scheduled: workouts that are not under way have no
// rest.
void rest_vibration_cancel(void);

// What main does once the workouts are loaded: vibrates when the app was
// started by the wakeup and the workouts still have a turn, and otherwise
// schedules as rest_vibration_schedule does, since the timer of the run
// before is gone.
void rest_vibration_at_launch(const Session *session, const Workouts *workouts, uint32_t now);
