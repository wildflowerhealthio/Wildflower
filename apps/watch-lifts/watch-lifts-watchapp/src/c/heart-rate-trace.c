#include <string.h>

#include "heart-rate-trace.h"

static uint8_t prv_lifter_at(const HeartRateTrace *trace, uint16_t sample) {
  return (trace->lifter_bits[sample / 8] >> (sample % 8)) & 1;
}

void heart_rate_trace_reset(HeartRateTrace *trace) {
  memset(trace, 0, sizeof(*trace));
}

bool heart_rate_trace_add(
  HeartRateTrace *trace,
  uint32_t started_at,
  uint32_t now,
  uint8_t lifter,
  int32_t beats_per_minute
) {
  if (beats_per_minute <= 0 || beats_per_minute > UINT8_MAX || now < started_at) {
    return false;
  }
  uint32_t sample = (now - started_at) / HEART_RATE_TRACE_PERIOD_SECONDS;
  if (sample >= HEART_RATE_TRACE_MAX_SAMPLES || sample + 1 < trace->sample_count) {
    return false;
  }
  uint8_t bit = (uint8_t)(1 << (sample % 8));
  trace->beats_per_minute[sample] = (uint8_t)beats_per_minute;
  trace->lifter_bits[sample / 8] &= (uint8_t)~bit;
  if (lifter == 1) {
    trace->lifter_bits[sample / 8] |= bit;
  }
  trace->sample_count = (uint16_t)(sample + 1);
  return true;
}

uint8_t heart_rate_trace_last_part(const HeartRateTrace *trace) {
  return trace->sample_count == 0
    ? 0
    : (uint8_t)((trace->sample_count - 1) / HEART_RATE_TRACE_PART_SAMPLES);
}

uint16_t heart_rate_trace_samples_of(
  const HeartRateTrace *trace,
  uint8_t lifter,
  uint32_t end_seconds,
  uint8_t out[HEART_RATE_TRACE_MAX_SAMPLES]
) {
  uint16_t count = 0;
  for (uint16_t sample = 0; sample < trace->sample_count; sample++) {
    if ((uint32_t)sample * HEART_RATE_TRACE_PERIOD_SECONDS > end_seconds) {
      break;
    }
    bool is_reading_of_lifter =
      trace->beats_per_minute[sample] > 0 && prv_lifter_at(trace, sample) == lifter;
    out[sample] = is_reading_of_lifter ? trace->beats_per_minute[sample] : 0;
    if (is_reading_of_lifter) {
      count = sample + 1;
    }
  }
  return count;
}

void heart_rate_trace_part_encode(
  const HeartRateTrace *trace,
  uint32_t started_at,
  uint8_t part,
  uint8_t out[HEART_RATE_TRACE_PART_PERSISTED_SIZE]
) {
  uint16_t first_sample = part * HEART_RATE_TRACE_PART_SAMPLES;
  out[0] = HEART_RATE_TRACE_PERSISTED_VERSION;
  for (int i = 0; i < 4; i++) {
    out[1 + i] = (started_at >> (8 * i)) & 0xff;
  }
  memcpy(&out[5], &trace->beats_per_minute[first_sample], HEART_RATE_TRACE_PART_SAMPLES);
  memcpy(
    &out[5 + HEART_RATE_TRACE_PART_SAMPLES],
    &trace->lifter_bits[first_sample / 8],
    HEART_RATE_TRACE_PART_SAMPLES / 8
  );
}

bool heart_rate_trace_part_decode(
  HeartRateTrace *trace,
  uint32_t started_at,
  uint8_t part,
  const uint8_t *bytes,
  size_t length
) {
  if (
    length != HEART_RATE_TRACE_PART_PERSISTED_SIZE || bytes[0] != HEART_RATE_TRACE_PERSISTED_VERSION
  ) {
    return false;
  }
  uint32_t started_at_persisted = 0;
  for (int i = 0; i < 4; i++) {
    started_at_persisted |= (uint32_t)bytes[1 + i] << (8 * i);
  }
  if (started_at_persisted != started_at) {
    return false;
  }
  uint16_t first_sample = part * HEART_RATE_TRACE_PART_SAMPLES;
  memcpy(&trace->beats_per_minute[first_sample], &bytes[5], HEART_RATE_TRACE_PART_SAMPLES);
  memcpy(
    &trace->lifter_bits[first_sample / 8],
    &bytes[5 + HEART_RATE_TRACE_PART_SAMPLES],
    HEART_RATE_TRACE_PART_SAMPLES / 8
  );
  for (uint16_t sample = first_sample; sample < first_sample + HEART_RATE_TRACE_PART_SAMPLES;
       sample++) {
    if (trace->beats_per_minute[sample] > 0 && sample >= trace->sample_count) {
      trace->sample_count = sample + 1;
    }
  }
  return true;
}
