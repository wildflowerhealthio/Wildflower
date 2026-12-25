#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// SKETCH (docs/Watch Session Explanation.md): declarations only; nothing defines
// them yet.
//
// The rest rule: how long the lifter whose turn it is should have rested, and
// since when. Read from the sets entered; the only thing stored for it is the
// wakeup's id (state.h). No pebble.h.

// StrongLifts' rests after a hard set and after a failed one. The watch can't
// tell an easy set, StrongLifts' 90 seconds, from a hard one.
#define REST_SECONDS_AFTER_MET_SET 180
#define REST_SECONDS_AFTER_SHORT_SET 300

// The rest of the lifter whose turn it is.
typedef struct {
  uint8_t lifter;
  // When the lifter's own latest set was entered, at whichever exercise. The
  // screen counts up from it.
  uint32_t since;
  // REST_SECONDS_AFTER_MET_SET when that set reached the reps asked for,
  // REST_SECONDS_AFTER_SHORT_SET when it fell short.
  uint16_t length_seconds;
} Rest;

// Returns false unless workouts are under way, when no turn is left, or when
// the lifter whose turn it is has entered no set yet.
bool rest_before_turn(const Session *session, const Workouts *workouts, Rest *rest);

// When the watch vibrates: once, at since + length_seconds, while the turn is
// still that lifter's. Read afresh after every change to the workouts, which
// is when the wakeup is cancelled and scheduled again (state.h). Returns false
// when there is no rest, or the rest was
// already over when the turn came (the latest entry was after it): the press
// that passed the turn is signal enough.
bool rest_vibration_at(const Session *session, const Workouts *workouts, uint32_t *at);
