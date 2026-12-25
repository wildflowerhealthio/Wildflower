#pragma once

#include <pebble.h>

#include "appear-guard.h"

// What stands between a hold of Select and the workouts it would discard, on
// the two windows that offer it: the new-session question, for the waiting
// session, and the finished window, while a workout waits for the phone. The
// offer can appear unasked, when the phone's message arrives or workouts time
// out, so for a second after it appears a hold does nothing (it may be meant
// for the window that was up); then a hold asks
// "Discard these workouts?", and only another hold, a second or more after
// that question appeared, discards. Includes pebble.h only for the timer the
// guard runs on, so the host tests build it against the stand-in.
typedef struct {
  // Whether "Discard these workouts?" is being asked.
  bool asks_to_confirm;
  // Running for a second after the offer, or the question, appeared.
  AppearGuard appear_guard;
} DiscardConfirmation;

// What a hold of Select does.
typedef enum {
  // It came within a second of the offer or the question appearing.
  DiscardHoldIgnored = 0,
  // "Discard these workouts?" is now asked: show it.
  DiscardHoldAsksToConfirm = 1,
  // It answered that question: discard the workouts.
  DiscardHoldDiscards = 2,
} DiscardHold;

// The offer to discard has just appeared: nothing is asked, and holds are
// ignored for a second.
void discard_confirmation_start(DiscardConfirmation *discard_confirmation);

DiscardHold discard_confirmation_on_select_held(DiscardConfirmation *discard_confirmation);

// Whether a press of Select, which keeps the workouts, came within a second
// of the offer or the question appearing, and is ignored too.
bool discard_confirmation_ignores_press(const DiscardConfirmation *discard_confirmation);

// The lifter keeps the workouts: the question is no longer asked.
void discard_confirmation_keep(DiscardConfirmation *discard_confirmation);

// Stops the guard's timer: call it before the memory discard_confirmation is
// in is freed.
void discard_confirmation_stop(DiscardConfirmation *discard_confirmation);
