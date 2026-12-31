#include "recording.h"

// A fifth of a second.
#define SAMPLES_PER_BATCH 10
#define SAMPLE_MS (1000 / REP_SAMPLE_HZ)
// Lateness up to this is the sensor's own rate differing from the one asked
// for; more is samples lost.
#define GAP_MS (3 * SAMPLE_MS)

Recording s_recording;

static void (*s_on_samples)(void);
static uint64_t s_first_ms;
static uint64_t s_expected_ms;
// How late each of the last batches came, against s_expected_ms.
#define LATENESS_BATCHES 8
static int32_t s_late_ms[LATENESS_BATCHES];
static uint8_t s_late_index;

// The watch's timestamps can be a second out for up to a second, so lateness is
// taken as real only once every one of the last batches, 1.6 seconds of them,
// shares it.
static void prv_follow_lateness(uint64_t timestamp) {
  s_late_ms[s_late_index] = (int32_t)((int64_t)timestamp - (int64_t)s_expected_ms);
  s_late_index = (s_late_index + 1) % LATENESS_BATCHES;
  int32_t least = s_late_ms[0];
  int32_t most = s_late_ms[0];
  for (uint8_t i = 1; i < LATENESS_BATCHES; i++) {
    least = s_late_ms[i] < least ? s_late_ms[i] : least;
    most = s_late_ms[i] > most ? s_late_ms[i] : most;
  }
  int32_t shared_ms = least > 0 ? least : most < 0 ? most : 0;
  if (shared_ms > GAP_MS) {
    s_recording.gap_count++;
    if (shared_ms > s_recording.longest_gap_ms) {
      s_recording.longest_gap_ms = shared_ms > UINT16_MAX ? UINT16_MAX : (uint16_t)shared_ms;
    }
  }
  s_expected_ms += shared_ms;
  for (uint8_t i = 0; i < LATENESS_BATCHES; i++) {
    s_late_ms[i] -= shared_ms;
  }
}

static void prv_on_batch(AccelRawData *data, uint32_t count, uint64_t timestamp) {
  Recording *recording = &s_recording;
  if (recording->sample_count == 0) {
    s_first_ms = timestamp;
    s_expected_ms = timestamp;
    memset(s_late_ms, 0, sizeof(s_late_ms));
    s_late_index = 0;
  } else {
    prv_follow_lateness(timestamp);
  }
  s_expected_ms += count * SAMPLE_MS;
  for (uint32_t i = 0; i < count; i++) {
    if (recording->sample_count == RECORDING_MAX_SAMPLES) {
      recording->full = true;
      break;
    }
    recording->samples[recording->sample_count++] =
      (RepSample){ .x = data[i].x, .y = data[i].y, .z = data[i].z };
  }
  // The timestamp is the batch's first sample's; the rate is read from it and
  // the samples before it.
  if (!recording->full && timestamp > s_first_ms) {
    recording->elapsed_ms = (uint32_t)(timestamp - s_first_ms) + count * SAMPLE_MS;
  }
  s_on_samples();
}

bool recording_init(void) {
  s_recording.samples = malloc(RECORDING_MAX_SAMPLES * sizeof(RepSample));
  return s_recording.samples != NULL;
}

void recording_deinit(void) {
  free(s_recording.samples);
}

void recording_start(void (*on_samples)(void)) {
  RepSample *samples = s_recording.samples;
  s_recording = (Recording){ .started_at = (uint32_t)time(NULL), .samples = samples };
  s_on_samples = on_samples;
  accel_raw_data_service_subscribe(SAMPLES_PER_BATCH, prv_on_batch);
  accel_service_set_sampling_rate(ACCEL_SAMPLING_50HZ);
}

void recording_stop(void) {
  accel_data_service_unsubscribe();
}
