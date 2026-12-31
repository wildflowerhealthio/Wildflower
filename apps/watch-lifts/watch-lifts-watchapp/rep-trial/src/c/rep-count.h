#pragma once

#include <stddef.h>
#include <stdint.h>

// Finds the reps of a set in the wrist's acceleration. No pebble.h, so it can
// be run on a computer over recorded sets.
//
// The strength of the acceleration, less gravity, is summed into a speed: above
// 0 while the wrist, and so the bar, goes up and below 0 while it goes down.
// Every rep of the five lifts goes up once, so a rep is one stretch up, told
// from the next by a stretch down between them, however the watch is worn.

#define REP_SAMPLE_HZ 50
#define REP_MAX 30

// In thousandths of g, as the watch gives them.
typedef struct {
  int16_t x;
  int16_t y;
  int16_t z;
} RepSample;

typedef struct {
  // How long the bar went up at a good part of the set's usual speed: shorter
  // than the whole way up, but comparable from one rep to the next.
  uint16_t up_start;
  uint16_t up_end;
} Rep;

typedef struct {
  uint8_t count;
  Rep reps[REP_MAX];
} RepCount;

void rep_count(const RepSample *samples, size_t sample_count, RepCount *out);
