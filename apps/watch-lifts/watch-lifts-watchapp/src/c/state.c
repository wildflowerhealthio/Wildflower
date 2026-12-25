#include <pebble.h>

#include "session-wire.h"
#include "state.h"

// Persist keys. Never renumber one, and never reuse 1: an installed watch
// still holds the weights table an earlier build kept under it.
enum {
  // s_session, as its SESSION_WIRE_SIZE wire bytes (session-wire.h): one
  // layout on arrival and at start. A value that doesn't decode is no session.
  PersistKeySession = 2,
};

bool s_has_session;
Session s_session;

void state_load(void) {
  uint8_t bytes[SESSION_WIRE_SIZE];
  s_has_session = persist_get_size(PersistKeySession) == SESSION_WIRE_SIZE &&
    persist_read_data(PersistKeySession, bytes, sizeof(bytes)) == SESSION_WIRE_SIZE &&
    session_wire_decode(bytes, sizeof(bytes), &s_session);
}

SessionArrival state_session_arrived(const Session *session) {
  if (s_has_session && session_has_id(&s_session, session->id)) {
    return SessionAlreadyHeld;
  }
  s_session = *session;
  s_has_session = true;
  uint8_t bytes[SESSION_WIRE_SIZE];
  session_wire_encode(&s_session, bytes);
  persist_write_data(PersistKeySession, bytes, sizeof(bytes));
  return SessionTaken;
}
