#pragma once

#include <stdbool.h>
#include <stdint.h>

// Sends the recorded set to the phone, a piece at a time, each piece again
// until the phone has it.
//
// RecordedSet, 20 bytes, low byte first:
//   [0] 1, the version   [1] lift   [2] reps done   [3] reps counted
//   [4..7] started_at    [8..11] elapsed_ms
//   [12..13] sample_count   [14..15] gap_count   [16..17] longest_gap_ms
//   [18..19] zero
// Samples: [0..1] the first sample's index, then x, y, z of each as int16.
#define SENDER_HEADER_SIZE 20

void sender_init(void);

// on_progress is called as pieces arrive, and with 100 once all have.
void sender_start(
  uint8_t lift,
  uint8_t reps_done,
  uint8_t reps_counted,
  void (*on_progress)(uint8_t percent)
);
void sender_cancel(void);
