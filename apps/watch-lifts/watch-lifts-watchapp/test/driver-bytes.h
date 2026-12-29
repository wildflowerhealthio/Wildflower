// What the session drivers share: wire bytes read from a command line and
// printed back, as space-separated decimal numbers.

#pragma once

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_LINE 4096

// Parses the space-separated bytes in args into a buffer malloc'd at exactly
// their count, so the tests' AddressSanitizer build fails on any read past
// its end. The caller frees it.
static inline uint8_t *driver_bytes_parse(char *args, size_t *length) {
  uint8_t parsed[MAX_LINE];
  *length = 0;
  for (char *token = strtok(args, " "); token != NULL; token = strtok(NULL, " ")) {
    parsed[(*length)++] = (uint8_t)atoi(token);
  }
  uint8_t *bytes = malloc(*length > 0 ? *length : 1);
  memcpy(bytes, parsed, *length);
  return bytes;
}

static inline void driver_bytes_print(const uint8_t *bytes, size_t length) {
  for (size_t i = 0; i < length; i++) {
    printf(i == 0 ? "%u" : " %u", bytes[i]);
  }
}
