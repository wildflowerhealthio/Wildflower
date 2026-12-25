#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "session.h"

// The heart rate of whoever has the watch on, from the start of the workouts:
// a sample every HEART_RATE_TRACE_PERIOD_SECONDS, each marked with whose it
// is, so one lifter's is never taken for the other's however often the watch
// changes hands. It knows nothing of sets and rests: Strength cuts it into
// them by their times. No pebble.h and no clock of its own, as workouts.h.

#define HEART_RATE_TRACE_PERIOD_SECONDS 5

// The trace is persisted in parts, one persist value each.
#define HEART_RATE_TRACE_PART_SAMPLES 192
#define HEART_RATE_TRACE_PARTS 8
// 2 hours and 8 minutes. The heart rate after that is not kept; the sets are.
#define HEART_RATE_TRACE_MAX_SAMPLES (HEART_RATE_TRACE_PARTS * HEART_RATE_TRACE_PART_SAMPLES)

typedef struct {
  // Up to the last sample with a reading.
  uint16_t sample_count;
  // Beats per minute; 0 where there was no reading.
  uint8_t beats_per_minute[HEART_RATE_TRACE_MAX_SAMPLES];
  // A bit for each sample, the first the lowest of the first byte: the index of
  // the lifter it is of. 0 where there was no reading.
  uint8_t lifter_bits[HEART_RATE_TRACE_MAX_SAMPLES / 8];
} HeartRateTrace;

void heart_rate_trace_reset(HeartRateTrace *trace);

// Keeps a reading of lifter's taken at now, in workouts started at started_at:
// the latest of several within one sample's seconds. Returns false, keeping
// nothing, for no reading (0 or less) or one past what a byte holds, before the
// start, past the last sample there is room for, and before the last sample
// kept, as when the watch's clock is set back.
bool heart_rate_trace_add(
  HeartRateTrace *trace,
  uint32_t started_at,
  uint32_t now,
  uint8_t lifter,
  int32_t beats_per_minute
);

// Which part the last sample kept is in; 0 when none is.
uint8_t heart_rate_trace_last_part(const HeartRateTrace *trace);

// Writes lifter's samples taken no later than end_seconds after the start into
// out, 0 where the other lifter had the watch on. Returns how many there are up
// to the last reading; 0 when none is lifter's.
uint16_t heart_rate_trace_samples_of(
  const HeartRateTrace *trace,
  uint8_t lifter,
  uint32_t end_seconds,
  uint8_t out[HEART_RATE_TRACE_MAX_SAMPLES]
);

// One part as the watch persists it, HEART_RATE_TRACE_PART_PERSISTED_SIZE
// bytes, within PERSIST_DATA_MAX_LENGTH:
//   [0]         HEART_RATE_TRACE_PERSISTED_VERSION
//   [1..4]      when the workouts it was measured in started, seconds since the
//               epoch, low byte first
//   [5..196]    its samples' beats_per_minute
//   [197..220]  their lifter_bits
#define HEART_RATE_TRACE_PERSISTED_VERSION 1
#define HEART_RATE_TRACE_PART_PERSISTED_SIZE \
  (1 + 4 + HEART_RATE_TRACE_PART_SAMPLES + HEART_RATE_TRACE_PART_SAMPLES / 8)

void heart_rate_trace_part_encode(
  const HeartRateTrace *trace,
  uint32_t started_at,
  uint8_t part,
  uint8_t out[HEART_RATE_TRACE_PART_PERSISTED_SIZE]
);

// Reads one part back into trace. Returns false, leaving trace as it was, for
// another version or length, and for a part of workouts that started at another
// time.
bool heart_rate_trace_part_decode(
  HeartRateTrace *trace,
  uint32_t started_at,
  uint8_t part,
  const uint8_t *bytes,
  size_t length
);
