// Host-side driver for state.c, built and run by state.test.ts against the
// pebble.h stand-in in pebble-stand-in/. Persist storage lives in memory for
// the process, so one command line is one scenario: steps separated by ';',
// run in order, each printing one result, joined by "; ":
//   load               ->  state_load, then what the watch holds: "none", or
//                          "held" and s_session as its wire bytes
//   restart            ->  s_has_session and s_session scribbled over, then
//                          load, as the app's next run
//   arrive <bytes>     ->  state_session_arrived with the session the wire
//                          bytes decode to: "taken" or "already-held"
//   session            ->  what the watch holds, as load prints it
//   keys               ->  the persist keys written, space-separated
//   persisted <key>    ->  the bytes persisted under key, or "nothing"
//   persist <key> <n>  ->  n bytes of 0x7f written under key, as another
//                          layout might have left: "persisted"

#include <pebble.h>

#include "driver-bytes.h"
#include "../src/c/session-wire.h"
#include "../src/c/state.h"

#define MAX_PERSISTED 16
// pebble.h's PERSIST_DATA_MAX_LENGTH.
#define MAX_PERSISTED_SIZE 256

// The persist storage stand-in: one slot per key written.
typedef struct {
  uint32_t key;
  size_t size;
  uint8_t data[MAX_PERSISTED_SIZE];
} PersistedValue;

static PersistedValue s_persisted[MAX_PERSISTED];
static int s_persisted_count;

static PersistedValue *prv_find(uint32_t key) {
  for (int i = 0; i < s_persisted_count; i++) {
    if (s_persisted[i].key == key) {
      return &s_persisted[i];
    }
  }
  return NULL;
}

int persist_get_size(const uint32_t key) {
  PersistedValue *found = prv_find(key);
  return found == NULL ? E_DOES_NOT_EXIST : (int)found->size;
}

int persist_read_data(const uint32_t key, void *buffer, const size_t buffer_size) {
  PersistedValue *found = prv_find(key);
  if (found == NULL) {
    return E_DOES_NOT_EXIST;
  }
  size_t size = found->size < buffer_size ? found->size : buffer_size;
  memcpy(buffer, found->data, size);
  return (int)size;
}

int persist_write_data(const uint32_t key, const void *data, const size_t size) {
  if (size > MAX_PERSISTED_SIZE) {
    fprintf(stderr, "persisted value too large\n");
    exit(1);
  }
  PersistedValue *found = prv_find(key);
  if (found == NULL) {
    if (s_persisted_count == MAX_PERSISTED) {
      fprintf(stderr, "persist storage full\n");
      exit(1);
    }
    found = &s_persisted[s_persisted_count++];
    found->key = key;
  }
  found->size = size;
  memcpy(found->data, data, size);
  return (int)size;
}

static void prv_print_session(void) {
  if (!s_has_session) {
    printf("none");
    return;
  }
  uint8_t bytes[SESSION_WIRE_SIZE];
  session_wire_encode(&s_session, bytes);
  printf("held ");
  driver_bytes_print(bytes, sizeof(bytes));
}

static void prv_arrive(char *args) {
  size_t length;
  uint8_t *bytes = driver_bytes_parse(args, &length);
  Session session;
  if (!session_wire_decode(bytes, length, &session)) {
    fprintf(stderr, "the arriving session's bytes don't decode\n");
    exit(1);
  }
  free(bytes);
  printf(state_session_arrived(&session) == SessionTaken ? "taken" : "already-held");
}

static void prv_persisted(const char *args) {
  PersistedValue *found = prv_find((uint32_t)strtoul(args, NULL, 10));
  if (found == NULL) {
    printf("nothing");
  } else {
    driver_bytes_print(found->data, found->size);
  }
}

static void prv_persist(const char *args) {
  unsigned key = 0, size = 0;
  sscanf(args, "%u %u", &key, &size);
  uint8_t data[MAX_PERSISTED_SIZE];
  memset(data, 0x7f, sizeof(data));
  persist_write_data(key, data, size);
  printf("persisted");
}

static void prv_step(char *step) {
  while (*step == ' ') {
    step++;
  }
  if (strcmp(step, "load") == 0) {
    state_load();
    prv_print_session();
  } else if (strcmp(step, "restart") == 0) {
    memset(&s_session, 0x55, sizeof(s_session));
    s_has_session = true;
    state_load();
    prv_print_session();
  } else if (strncmp(step, "arrive ", 7) == 0) {
    prv_arrive(step + 7);
  } else if (strcmp(step, "session") == 0) {
    prv_print_session();
  } else if (strcmp(step, "keys") == 0) {
    for (int i = 0; i < s_persisted_count; i++) {
      printf(i == 0 ? "%u" : " %u", (unsigned)s_persisted[i].key);
    }
  } else if (strncmp(step, "persisted ", 10) == 0) {
    prv_persisted(step + 10);
  } else if (strncmp(step, "persist ", 8) == 0) {
    prv_persist(step + 8);
  } else {
    fprintf(stderr, "unknown step: %s\n", step);
    exit(1);
  }
}

int main(void) {
  char line[MAX_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    // Split by hand: a step's own parsing uses strtok.
    char *step = line;
    while (step != NULL) {
      char *next = strchr(step, ';');
      if (next != NULL) {
        *next++ = '\0';
      }
      if (step != line) {
        printf("; ");
      }
      prv_step(step);
      step = next;
    }
    printf("\n");
  }
  return 0;
}
