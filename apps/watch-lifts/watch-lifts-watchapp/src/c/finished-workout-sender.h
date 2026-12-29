#pragma once

#include <stdint.h>

// Sends the phone each finished workout it has not confirmed it keeps, as the
// FinishedWorkout message (finished-workout-wire.h), one at a time: AppMessage
// carries one message at once.

// Registers the outbox's handlers, and subscribes to the phone coming back
// in reach. Main does, before it opens AppMessage. Returns the outbox size to
// open it with: the longest finished workout's, or the largest there is.
uint32_t finished_workout_sender_init(void);

// Ends that subscription. Main does, as the app closes.
void finished_workout_sender_deinit(void);

// Sends every finished workout not marked received_by_phone, the first
// lifter's first. Called when workouts finish, at every start of the app,
// whenever a session arrives from the phone and whenever the phone comes back
// in reach, so a workout the phone never answered for is sent again. The phone's side
// starts a moment after the app and hears nothing sent before it listens,
// though the message is acknowledged, so a delivered message proves nothing:
// the workouts still unconfirmed are sent again every few seconds, a few
// times, and after that the next of those moments sends. Does nothing while workouts are
// not finished.
void finished_workout_sender_send_unconfirmed(void);
