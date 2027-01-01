#pragma once

#include <pebble.h>

#include "rep-count.h"

// One set's acceleration, from the press that starts it to the press that ends
// it, and how well the watch kept up.

// 150 seconds, 45 KB.
#define RECORDING_MAX_SAMPLES (150 * REP_SAMPLE_HZ)

typedef struct {
  uint32_t started_at;
  uint16_t sample_count;
  // How often samples were lost, and the longest time lost at once.
  uint16_t gap_count;
  uint16_t longest_gap_ms;
  // From the first sample to the last by the watch's clock: what the real rate
  // is worked out from.
  uint32_t elapsed_ms;
  bool full;
  RepSample *samples;
} Recording;

extern Recording s_recording;

// Returns false when there is no memory for the samples.
bool recording_init(void);
void recording_deinit(void);

// on_samples is called after each batch is kept.
void recording_start(void (*on_samples)(void));
void recording_stop(void);
