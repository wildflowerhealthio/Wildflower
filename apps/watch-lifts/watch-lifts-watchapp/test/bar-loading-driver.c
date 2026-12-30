// Host-side driver for the watch's bar loading, built and run by
// bar-loading.test.ts. Each stdin line is a session's wire bytes, which must
// decode, and prints session_load_per_side for its bar at every load a
// session may carry, 0 to SESSION_MAX_LOAD_HALVES halves of the unit, in
// order, joined by ";":
//   below        for a load lighter than the bar
//   bar          for the bar alone
//   <weight>     the weight a side, as session_text_format_quarters writes it

#include "driver-bytes.h"
#include "../src/c/session-text.h"
#include "../src/c/session-wire.h"

static void prv_print_per_side(LoadPerSide per_side) {
  if (per_side.below_bar) {
    printf("below");
    return;
  }
  if (per_side.quarters == 0) {
    printf("bar");
    return;
  }
  char weight[SESSION_TEXT_QUARTERS_SIZE];
  session_text_format_quarters(weight, per_side.quarters);
  printf("%s", weight);
}

int main(void) {
  char line[MAX_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    size_t length;
    uint8_t *bytes = driver_bytes_parse(line, &length);
    Session session;
    if (!session_wire_decode(bytes, length, &session)) {
      fprintf(stderr, "the session's bytes don't decode\n");
      return 1;
    }
    free(bytes);
    for (uint16_t halves = 0; halves <= SESSION_MAX_LOAD_HALVES; halves++) {
      if (halves > 0) {
        printf(";");
      }
      prv_print_per_side(session_load_per_side(&session, (Load){ .halves = halves }));
    }
    printf("\n");
  }
  return 0;
}
