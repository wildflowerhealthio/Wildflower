// Host-side driver for session-text.c, built and run by session-text.test.ts.
// Reads one command per stdin line and prints the text one function writes:
//   load <halves>                     ->  session_text_format_load
//   quarters <quarters>               ->  session_text_format_quarters
// Each text buffer is malloc'd at exactly its documented size, so the tests'
// AddressSanitizer build fails on any write past it.

#include "driver-bytes.h"
#include "../src/c/session-text.h"

// Takes the number that starts *args, leaving *args after it.
static unsigned prv_take_number(char **args) {
  return (unsigned)strtoul(*args, args, 10);
}

static void prv_print_and_free(char *text) {
  printf("%s\n", text);
  free(text);
}

int main(void) {
  char line[MAX_LINE];
  while (fgets(line, sizeof(line), stdin) != NULL) {
    line[strcspn(line, "\n")] = '\0';
    char *args = strchr(line, ' ');
    if (args == NULL) {
      fprintf(stderr, "unknown command: %s\n", line);
      return 1;
    }
    *args++ = '\0';
    if (strcmp(line, "load") == 0) {
      char *text = malloc(SESSION_TEXT_LOAD_SIZE);
      session_text_format_load(text, (Load){ .halves = (uint16_t)prv_take_number(&args) });
      prv_print_and_free(text);
    } else if (strcmp(line, "quarters") == 0) {
      char *text = malloc(SESSION_TEXT_QUARTERS_SIZE);
      session_text_format_quarters(text, (uint16_t)prv_take_number(&args));
      prv_print_and_free(text);
    } else {
      fprintf(stderr, "unknown command: %s\n", line);
      return 1;
    }
  }
  return 0;
}
