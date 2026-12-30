// A host stand-in for the part of the Pebble SDK's pebble.h that the C under
// test uses, so the host tests can build it: the standard headers pebble.h
// brings in, and declarations of the calls it makes, which each driver
// defines: persist storage, wakeups, timers and the vibration motor for state.c,
// rest-vibration.c and windows/appear-guard.c (state-driver.c keeps them in
// memory).
// The tests put this directory on the include path.

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef int32_t status_t;

// What persist_get_size returns for a key never written.
#define E_DOES_NOT_EXIST (-9)

// Persist storage.
int persist_get_size(const uint32_t key);
int persist_read_data(const uint32_t key, void *buffer, const size_t buffer_size);
int persist_write_data(const uint32_t key, const void *data, const size_t size);
status_t persist_delete(const uint32_t key);

// Wakeups. wakeup_schedule returns the id, or a negative status when Pebble
// refuses.
#define E_RANGE (-8)
typedef int32_t WakeupId;
WakeupId wakeup_schedule(time_t timestamp, int32_t cookie, bool notify_if_missed);
void wakeup_cancel(WakeupId wakeup_id);

// What started the app.
typedef enum {
  APP_LAUNCH_USER = 1,
  APP_LAUNCH_WAKEUP = 3,
} AppLaunchReason;
AppLaunchReason launch_reason(void);

#define ARRAY_LENGTH(array) (sizeof((array)) / sizeof((array)[0]))

typedef struct {
  const uint32_t *durations;
  uint32_t num_segments;
} VibePattern;

void vibes_enqueue_custom_pattern(VibePattern pattern);

// Logging: state.c logs a persist write that fails, which the driver's never
// do, and rest-vibration.c a wakeup Pebble refuses.
#define APP_LOG_LEVEL_ERROR 1
#define APP_LOG_LEVEL_WARNING 50
#define APP_LOG(level, ...) ((void)(level))

// Timers.
typedef struct AppTimer AppTimer;
typedef void (*AppTimerCallback)(void *data);
AppTimer *app_timer_register(uint32_t timeout_ms, AppTimerCallback callback, void *callback_data);
void app_timer_cancel(AppTimer *timer_handle);
