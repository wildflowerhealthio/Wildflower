// A host stand-in for the part of the Pebble SDK's pebble.h that the C under
// test uses, so the host tests can build it: the standard headers pebble.h
// brings in, and declarations of the calls it makes, which each driver
// defines: persist storage for state.c (state-driver.c keeps it in memory)
// and timers for the windows' discard-confirmation.c
// (discard-confirmation-driver.c fires them when told a second has passed).
// The tests put this directory on the include path.

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef int32_t status_t;

// What persist_get_size returns for a key never written.
#define E_DOES_NOT_EXIST (-9)

// Persist storage.
int persist_get_size(const uint32_t key);
int persist_read_data(const uint32_t key, void *buffer, const size_t buffer_size);
int persist_write_data(const uint32_t key, const void *data, const size_t size);
status_t persist_delete(const uint32_t key);

// Logging: state.c logs a persist write that fails, which the driver's never
// do.
#define APP_LOG_LEVEL_ERROR 1
#define APP_LOG(level, ...) ((void)(level))

// Timers.
typedef struct AppTimer AppTimer;
typedef void (*AppTimerCallback)(void *data);
AppTimer *app_timer_register(uint32_t timeout_ms, AppTimerCallback callback, void *callback_data);
void app_timer_cancel(AppTimer *timer_handle);
