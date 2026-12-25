#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "session.h"

// SKETCH (docs/Watch Session Explanation.md): declarations only; nothing defines
// them yet. Takes the place of weights-wire.h.
//
// The session as the phone sends it, in the Session message key's byte array,
// SESSION_WIRE_SIZE bytes whatever the session holds:
//   [0]        SESSION_WIRE_VERSION
//   [1..8]     the session's id
//   [9]        the LoadUnit
//   [10..11]   the bar, in halves, low byte first
//   [12]       how many lifters
//   [13]       how many exercises
//   [14..37]   each lifter's name, SESSION_LIFTER_NAME_SIZE bytes, NUL-padded
//   [38..205]  each exercise, SESSION_WIRE_EXERCISE_SIZE bytes:
//     [0..19]  its name, NUL-padded
//     [20..27] for each lifter: the load in halves, low byte first; the
//              sets; the reps
// Slots past the counts are zero. Encoded by watch-lifts-core-js's
// Session.toWatchMessage. Kept free of pebble.h so the host tests build it.
#define SESSION_WIRE_VERSION 1
#define SESSION_WIRE_EXERCISE_SIZE (SESSION_EXERCISE_NAME_SIZE + 4 * SESSION_MAX_LIFTERS)
#define SESSION_WIRE_SIZE \
  (14 + SESSION_MAX_LIFTERS * SESSION_LIFTER_NAME_SIZE + \
   SESSION_MAX_EXERCISES * SESSION_WIRE_EXERCISE_SIZE)

// The AppMessage inbox main opens: the session is the largest message the
// phone sends. Over AppMessage's guaranteed 124 bytes, as FHIR Sync for
// Pebble's 256 is.
#define SESSION_WIRE_INBOX_SIZE (1 + 7 + SESSION_WIRE_SIZE)

// Decodes length bytes into out. Returns false, leaving out as it was, for
// another length or version, a count, load, sets or reps past its cap, no
// lifter or no exercise, a name with no NUL, or an exercise no lifter has
// sets at.
bool session_wire_decode(const uint8_t *bytes, size_t length, Session *out);
