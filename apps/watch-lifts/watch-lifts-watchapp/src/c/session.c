#include <string.h>

#include "session.h"

LoadPerSide session_load_per_side(const Session *session, Load load) {
  if (load.halves < session->bar.halves) {
    return (LoadPerSide){ .below_bar = true, .quarters = 0 };
  }
  // Half of what is over the bar goes on each end: as many quarters a side as
  // there are halves over.
  return (LoadPerSide){ .below_bar = false,
                        .quarters = (uint16_t)(load.halves - session->bar.halves) };
}

bool session_lifter_named(
  const Session *session,
  const char name[SESSION_LIFTER_NAME_SIZE],
  uint8_t *lifter
) {
  for (*lifter = 0; *lifter < session->lifter_count; (*lifter)++) {
    if (strncmp(session->lifter_names[*lifter], name, SESSION_LIFTER_NAME_SIZE) == 0) {
      return true;
    }
  }
  return false;
}

bool session_has_id(const Session *session, const uint8_t id[SESSION_ID_SIZE]) {
  return memcmp(session->id, id, SESSION_ID_SIZE) == 0;
}
