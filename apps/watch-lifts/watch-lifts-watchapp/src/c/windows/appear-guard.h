#pragma once

#include <pebble.h>

// The guard on a window, or a question on one, that appears without the lifter
// asking for it, or as the result of a press: for a second after it appears, a
// press of Select is taken as meant for what was up before, or as the second half of a double
// press, and does nothing. It runs on a timer, not the clock: the watch's
// milliseconds are not in step with its seconds, so two readings a moment
// apart can differ by a second either way.
typedef struct {
  // Running while presses are ignored, NULL otherwise.
  AppTimer *timer;
} AppearGuard;

// Starts ignoring presses for a second from now, again if it already was.
void appear_guard_start(AppearGuard *appear_guard);

bool appear_guard_ignores_press(const AppearGuard *appear_guard);

// Stops the timer: call it before the memory appear_guard is in is freed.
void appear_guard_stop(AppearGuard *appear_guard);
