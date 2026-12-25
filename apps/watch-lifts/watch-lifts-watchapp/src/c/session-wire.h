#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "session.h"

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

// Where each part of the layout above starts.
enum {
  SessionWireOffsetVersion = 0,
  SessionWireOffsetId = 1,
  SessionWireOffsetUnit = SessionWireOffsetId + SESSION_ID_SIZE,
  SessionWireOffsetBar = SessionWireOffsetUnit + 1,
  SessionWireOffsetLifterCount = SessionWireOffsetBar + 2,
  SessionWireOffsetExerciseCount = SessionWireOffsetLifterCount + 1,
  SessionWireOffsetLifterNames = SessionWireOffsetExerciseCount + 1,
  SessionWireOffsetExercises = SessionWireOffsetLifterNames +
    SESSION_MAX_LIFTERS * SESSION_LIFTER_NAME_SIZE,
};
#define SESSION_WIRE_SIZE \
  (14 + SESSION_MAX_LIFTERS * SESSION_LIFTER_NAME_SIZE + \
   SESSION_MAX_EXERCISES * SESSION_WIRE_EXERCISE_SIZE)

// The AppMessage inbox main opens: dict_calc_buffer_size's 1-byte dictionary
// header, then the one tuple's 7-byte header and its bytes. Over AppMessage's
// guaranteed 124 bytes, as FHIR Sync for Pebble's 256 is.
#define SESSION_WIRE_INBOX_SIZE (1 + 7 + SESSION_WIRE_SIZE)

// Decodes length bytes into out, with every slot past the counts zeroed
// whatever the bytes hold there. Returns false, leaving out as it was, for
// another length or version, a LoadUnit that is neither, a count, load, sets
// or reps past its cap, sets of no reps, no lifter or no exercise, a name
// with no NUL, or an exercise no lifter has sets at.
bool session_wire_decode(const uint8_t *bytes, size_t length, Session *out);

// Writes session as the bytes session_wire_decode reads it back from: what
// the watch persists.
void session_wire_encode(const Session *session, uint8_t out[SESSION_WIRE_SIZE]);
