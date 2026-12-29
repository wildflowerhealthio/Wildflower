#include <string.h>

#include "session-wire.h"

static Load prv_read_load(const uint8_t *bytes) {
  return (Load){ .halves = (uint16_t)(bytes[0] | (bytes[1] << 8)) };
}

static void prv_write_load(Load load, uint8_t *bytes) {
  bytes[0] = load.halves & 0xff;
  bytes[1] = load.halves >> 8;
}

static bool prv_is_load(Load load) {
  return load.halves <= SESSION_MAX_LOAD_HALVES;
}

// Copies a NUL-padded name of size bytes. Returns false when it has no NUL.
static bool prv_read_name(const uint8_t *bytes, size_t size, char *out) {
  if (memchr(bytes, '\0', size) == NULL) {
    return false;
  }
  // strncpy pads out with NULs past the name's own, whatever followed it on
  // the wire.
  strncpy(out, (const char *)bytes, size);
  return true;
}

static bool prv_read_exercise(const uint8_t *bytes, uint8_t lifter_count, SessionExercise *out) {
  if (!prv_read_name(bytes, SESSION_EXERCISE_NAME_SIZE, out->name)) {
    return false;
  }
  bool some_lifter_has_sets = false;
  for (uint8_t lifter = 0; lifter < lifter_count; lifter++) {
    const uint8_t *planned = &bytes[SESSION_EXERCISE_NAME_SIZE + 4 * lifter];
    out->planned[lifter] = (PlannedExercise){
      .load = prv_read_load(planned),
      .sets = planned[2],
      .reps = planned[3],
    };
    if (
      !prv_is_load(out->planned[lifter].load) || out->planned[lifter].sets > SESSION_MAX_SETS ||
      out->planned[lifter].reps > SESSION_MAX_REPS ||
      // Sets are of at least one rep: Session.make sends no others.
      (out->planned[lifter].sets > 0 && out->planned[lifter].reps == 0)
    ) {
      return false;
    }
    some_lifter_has_sets = some_lifter_has_sets || out->planned[lifter].sets > 0;
  }
  return some_lifter_has_sets;
}

bool session_wire_decode(const uint8_t *bytes, size_t length, Session *out) {
  if (length != SESSION_WIRE_SIZE || bytes[SessionWireOffsetVersion] != SESSION_WIRE_VERSION) {
    return false;
  }
  // Zeroed first, so the slots past the counts are zero.
  Session decoded;
  memset(&decoded, 0, sizeof(decoded));

  memcpy(decoded.id, &bytes[SessionWireOffsetId], SESSION_ID_SIZE);
  if (
    bytes[SessionWireOffsetUnit] != LoadUnitPound &&
    bytes[SessionWireOffsetUnit] != LoadUnitKilogram
  ) {
    return false;
  }
  decoded.unit = (LoadUnit)bytes[SessionWireOffsetUnit];
  decoded.bar = prv_read_load(&bytes[SessionWireOffsetBar]);
  decoded.lifter_count = bytes[SessionWireOffsetLifterCount];
  decoded.exercise_count = bytes[SessionWireOffsetExerciseCount];
  if (
    !prv_is_load(decoded.bar) || decoded.lifter_count < 1 ||
    decoded.lifter_count > SESSION_MAX_LIFTERS || decoded.exercise_count < 1 ||
    decoded.exercise_count > SESSION_MAX_EXERCISES
  ) {
    return false;
  }
  for (uint8_t lifter = 0; lifter < decoded.lifter_count; lifter++) {
    const uint8_t *name = &bytes[SessionWireOffsetLifterNames + lifter * SESSION_LIFTER_NAME_SIZE];
    if (!prv_read_name(name, SESSION_LIFTER_NAME_SIZE, decoded.lifter_names[lifter])) {
      return false;
    }
  }
  for (uint8_t exercise = 0; exercise < decoded.exercise_count; exercise++) {
    const uint8_t *exercise_bytes =
      &bytes[SessionWireOffsetExercises + exercise * SESSION_WIRE_EXERCISE_SIZE];
    if (!prv_read_exercise(exercise_bytes, decoded.lifter_count, &decoded.exercises[exercise])) {
      return false;
    }
  }
  *out = decoded;
  return true;
}

void session_wire_encode(const Session *session, uint8_t out[SESSION_WIRE_SIZE]) {
  memset(out, 0, SESSION_WIRE_SIZE);
  out[SessionWireOffsetVersion] = SESSION_WIRE_VERSION;
  memcpy(&out[SessionWireOffsetId], session->id, SESSION_ID_SIZE);
  out[SessionWireOffsetUnit] = (uint8_t)session->unit;
  prv_write_load(session->bar, &out[SessionWireOffsetBar]);
  out[SessionWireOffsetLifterCount] = session->lifter_count;
  out[SessionWireOffsetExerciseCount] = session->exercise_count;
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    uint8_t *name = &out[SessionWireOffsetLifterNames + lifter * SESSION_LIFTER_NAME_SIZE];
    strncpy((char *)name, session->lifter_names[lifter], SESSION_LIFTER_NAME_SIZE - 1);
  }
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    const SessionExercise *session_exercise = &session->exercises[exercise];
    uint8_t *exercise_bytes =
      &out[SessionWireOffsetExercises + exercise * SESSION_WIRE_EXERCISE_SIZE];
    strncpy((char *)exercise_bytes, session_exercise->name, SESSION_EXERCISE_NAME_SIZE - 1);
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      uint8_t *planned = &exercise_bytes[SESSION_EXERCISE_NAME_SIZE + 4 * lifter];
      prv_write_load(session_exercise->planned[lifter].load, planned);
      planned[2] = session_exercise->planned[lifter].sets;
      planned[3] = session_exercise->planned[lifter].reps;
    }
  }
}
