// Host-side driver for bar-loading.c, built and run by bar-loading.test.ts.
// Each stdin line is a session's wire bytes, which must decode, and prints
// bar_loading_make's loading of its bar for every load a session may carry, 0
// to SESSION_MAX_LOAD_HALVES halves of the unit, in order, joined by ";":
//   below                 for LoadBelowBar
//   bar                   for BarOnly
//   plates <remainder> <weight>x<count> ...   for PlatesPerSide, the remainder
//                         and each weight in quarters of the unit

#include "driver-bytes.h"
#include "../src/c/bar-loading.h"
#include "../src/c/session-wire.h"

static void prv_print_loading(const BarLoading *loading) {
  switch (loading->kind) {
    case LoadBelowBar:
      printf("below");
      return;
    case BarOnly:
      printf("bar");
      return;
    case PlatesPerSide:
      printf("plates %u", loading->remainder_quarters);
      for (size_t i = 0; i < loading->plate_weight_count; i++) {
        printf(" %ux%u", loading->plates[i].weight_quarters, loading->plates[i].count);
      }
      return;
  }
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
      BarLoading loading = bar_loading_make(&session, (Load){ .halves = halves });
      if (halves > 0) {
        printf(";");
      }
      prv_print_loading(&loading);
    }
    printf("\n");
  }
  return 0;
}
