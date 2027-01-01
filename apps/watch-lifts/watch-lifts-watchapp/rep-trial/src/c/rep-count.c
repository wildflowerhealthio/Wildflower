#include "rep-count.h"

#include <stdbool.h>
#include <string.h>

// The speed is in thousandths of g times samples; 5.1 of them are 1 mm/s.
// It leaks away over this many samples, or the sensor's error would add up.
#define SPEED_LEAK_SAMPLES 80
// What is left of that error, which changes as the wrist turns, is followed as
// the speed's own slow mean and taken off.
#define DRIFT_SAMPLES 100
// Kept in sixteenths, so the leak isn't lost to rounding.
#define SPEED_SCALE 16
// A stretch counts from this share of the set's usual speed while moving.
#define THRESHOLD_PERCENT 80
// And never below about 0.18 m/s: standing still isn't lifting.
#define THRESHOLD_FLOOR (900 * SPEED_SCALE)

typedef struct {
  int32_t gravity;
  int32_t leaking;
  int32_t drift;
} Speed;

static int32_t prv_square_root(uint32_t value) {
  uint32_t root = 0;
  for (uint32_t bit = 1u << 30; bit != 0; bit >>= 2) {
    if (value >= root + bit) {
      value -= root + bit;
      root = (root >> 1) + bit;
    } else {
      root >>= 1;
    }
  }
  return (int32_t)root;
}

static int32_t prv_strength(const RepSample *sample) {
  int32_t x = sample->x, y = sample->y, z = sample->z;
  return prv_square_root((uint32_t)(x * x) + (uint32_t)(y * y) + (uint32_t)(z * z));
}

static int32_t prv_next_speed(Speed *speed, const RepSample *sample) {
  int32_t gained = (prv_strength(sample) - speed->gravity) * SPEED_SCALE;
  speed->leaking += gained - speed->leaking / SPEED_LEAK_SAMPLES;
  speed->drift += (speed->leaking - speed->drift) / DRIFT_SAMPLES;
  return speed->leaking - speed->drift;
}

void rep_count(const RepSample *samples, size_t sample_count, RepCount *out) {
  memset(out, 0, sizeof(*out));
  if (sample_count == 0) {
    return;
  }
  // The set starts and ends still, so the mean is gravity as this sensor reads
  // it.
  int64_t strength_sum = 0;
  for (size_t i = 0; i < sample_count; i++) {
    strength_sum += prv_strength(&samples[i]);
  }
  int32_t gravity = (int32_t)(strength_sum / (int64_t)sample_count);

  // Each speed weighs as much as it is fast, so the time spent still before,
  // after and between the reps doesn't bring the usual speed down.
  int64_t speed_sum = 0;
  int64_t square_sum = 0;
  Speed state = { .gravity = gravity };
  for (size_t i = 0; i < sample_count; i++) {
    int32_t speed = prv_next_speed(&state, &samples[i]);
    speed_sum += speed < 0 ? -speed : speed;
    square_sum += (int64_t)speed * speed;
  }
  int32_t threshold =
    speed_sum == 0 ? 0 : (int32_t)(square_sum / speed_sum * THRESHOLD_PERCENT / 100);
  if (threshold < THRESHOLD_FLOOR) {
    threshold = THRESHOLD_FLOOR;
  }

  // A rep is found at the threshold and timed from half of it: one that only
  // just reaches the threshold would otherwise seem to take no time.
  bool may_start = true;
  bool in_up = false;
  size_t half_start = 0;
  bool above_half = false;
  state = (Speed){ .gravity = gravity };
  for (size_t i = 0; i < sample_count; i++) {
    int32_t speed = prv_next_speed(&state, &samples[i]);
    if (speed > threshold / 2) {
      if (!above_half) {
        above_half = true;
        half_start = i;
      }
      if (speed > threshold && may_start && out->count < REP_MAX) {
        may_start = false;
        in_up = true;
        out->reps[out->count++].up_start = (uint16_t)half_start;
      }
      if (in_up) {
        out->reps[out->count - 1].up_end = (uint16_t)i;
      }
    } else {
      above_half = false;
      in_up = false;
      may_start = may_start || speed < -threshold;
    }
  }
}
