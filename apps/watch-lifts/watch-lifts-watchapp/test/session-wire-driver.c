// Host-side driver for session-wire.c, built and run by session-wire.test.ts.
// Reads one command per stdin line and prints one result line:
//   sizes  ->  the caps and layout session.h and session-wire.h set, in the
//              order prv_sizes prints them, so the test reads them instead
//              of copying them
//   decode <byte> <byte> ...  ->  "ok" and the session as JSON (names as the
//              bytes before their NUL, loads in halves), or "rejected" then
//              "untouched" or "changed": whether session_wire_decode left its
//              out, filled with 0x5a beforehand, as it was
//   recode <byte> <byte> ...  ->  the bytes session_wire_encode writes for
//              what session_wire_decode read, or "rejected"

#include <stdbool.h>

#include "driver-bytes.h"
#include "../src/c/session-wire.h"

#define UNTOUCHED 0x5a

static void prv_sizes(void) {
  printf(
    "%d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d\n",
    (int)SESSION_WIRE_SIZE,
    SESSION_WIRE_VERSION,
    SESSION_MAX_LIFTERS,
    SESSION_MAX_EXERCISES,
    SESSION_MAX_SETS,
    SESSION_MAX_REPS,
    SESSION_LIFTER_NAME_SIZE,
    SESSION_EXERCISE_NAME_SIZE,
    SESSION_ID_SIZE,
    SESSION_MAX_LOAD_HALVES,
    (int)SESSION_WIRE_INBOX_SIZE,
    LoadUnitPound,
    LoadUnitKilogram,
    (int)SESSION_WIRE_EXERCISE_SIZE,
    SessionWireOffsetUnit,
    SessionWireOffsetBar,
    SessionWireOffsetLifterCount,
    SessionWireOffsetExerciseCount,
    SessionWireOffsetLifterNames,
    SessionWireOffsetExercises
  );
}

static void prv_print_name(const char *name) {
  printf("[");
  for (size_t i = 0; name[i] != '\0'; i++) {
    printf(i == 0 ? "%u" : ",%u", (uint8_t)name[i]);
  }
  printf("]");
}

static void prv_print_session(const Session *session) {
  printf("{\"id\":[");
  for (int i = 0; i < SESSION_ID_SIZE; i++) {
    printf(i == 0 ? "%u" : ",%u", session->id[i]);
  }
  printf("],\"unit\":%d,\"barHalves\":%u,\"lifterNames\":[", session->unit, session->bar.halves);
  for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
    printf(lifter == 0 ? "" : ",");
    prv_print_name(session->lifter_names[lifter]);
  }
  printf("],\"exercises\":[");
  for (uint8_t exercise = 0; exercise < session->exercise_count; exercise++) {
    printf(exercise == 0 ? "{\"name\":" : ",{\"name\":");
    prv_print_name(session->exercises[exercise].name);
    printf(",\"planned\":[");
    for (uint8_t lifter = 0; lifter < session->lifter_count; lifter++) {
      const PlannedExercise *planned = &session->exercises[exercise].planned[lifter];
      printf(
        lifter == 0 ? "[%u,%u,%u]" : ",[%u,%u,%u]",
        planned->load.halves,
        planned->sets,
        planned->reps
      );
    }
    printf("]}");
  }
  printf("]}");
}

static void prv_decode(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  Session session;
  memset(&session, UNTOUCHED, sizeof(session));
  if (session_wire_decode(bytes, length, &session)) {
    printf("ok ");
    prv_print_session(&session);
  } else {
    bool untouched = true;
    for (size_t i = 0; i < sizeof(session); i++) {
      untouched = untouched && ((const uint8_t *)&session)[i] == UNTOUCHED;
    }
    printf("rejected %s", untouched ? "untouched" : "changed");
  }
  printf("\n");
  free(bytes);
}

static void prv_recode(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  Session session;
  if (session_wire_decode(bytes, length, &session)) {
    uint8_t recoded[SESSION_WIRE_SIZE];
    session_wire_encode(&session, recoded);
    driver_bytes_print(recoded, sizeof(recoded));
  } else {
    printf("rejected");
  }
  printf("\n");
  free(bytes);
}

int main(void) {
  char line[MAX_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    if (strcmp(line, "sizes") == 0) {
      prv_sizes();
    } else if (strcmp(line, "decode") == 0 || strncmp(line, "decode ", 7) == 0) {
      prv_decode(line + 6);
    } else if (strcmp(line, "recode") == 0 || strncmp(line, "recode ", 7) == 0) {
      prv_recode(line + 6);
    } else {
      fprintf(stderr, "unknown command: %s\n", line);
      return 1;
    }
  }
  return 0;
}
