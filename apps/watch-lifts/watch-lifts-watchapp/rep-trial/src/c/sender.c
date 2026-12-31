#include "sender.h"

#include <pebble.h>

#include "recording.h"

#define SAMPLES_PER_PIECE 150
#define PIECE_SIZE (2 + SAMPLES_PER_PIECE * sizeof(RepSample))
#define RETRY_MS 1000

static uint8_t s_header[SENDER_HEADER_SIZE];
static bool s_sending;
static bool s_header_sent;
static uint16_t s_sent_samples;
static uint16_t s_piece_samples;
static AppTimer *s_retry_timer;
static void (*s_on_progress)(uint8_t percent);

static void prv_put_16(uint8_t *out, uint16_t value) {
  out[0] = value & 0xff;
  out[1] = value >> 8;
}

static void prv_put_32(uint8_t *out, uint32_t value) {
  prv_put_16(out, value & 0xffff);
  prv_put_16(out + 2, value >> 16);
}

static void prv_send_next(void);

static void prv_retry(void *context) {
  s_retry_timer = NULL;
  prv_send_next();
}

static void prv_retry_later(void) {
  if (s_sending && s_retry_timer == NULL) {
    s_retry_timer = app_timer_register(RETRY_MS, prv_retry, NULL);
  }
}

static void prv_send_next(void) {
  DictionaryIterator *iterator;
  if (!s_sending) {
    return;
  }
  if (app_message_outbox_begin(&iterator) != APP_MSG_OK) {
    prv_retry_later();
    return;
  }
  if (!s_header_sent) {
    dict_write_data(iterator, MESSAGE_KEY_RecordedSet, s_header, sizeof(s_header));
  } else {
    static uint8_t s_piece[PIECE_SIZE];
    uint16_t left = s_recording.sample_count - s_sent_samples;
    s_piece_samples = left < SAMPLES_PER_PIECE ? left : SAMPLES_PER_PIECE;
    prv_put_16(s_piece, s_sent_samples);
    memcpy(s_piece + 2, &s_recording.samples[s_sent_samples], s_piece_samples * sizeof(RepSample));
    dict_write_data(
      iterator,
      MESSAGE_KEY_Samples,
      s_piece,
      2 + s_piece_samples * sizeof(RepSample)
    );
  }
  if (app_message_outbox_send() != APP_MSG_OK) {
    prv_retry_later();
  }
}

static void prv_on_sent(DictionaryIterator *iterator, void *context) {
  if (!s_sending) {
    return;
  }
  if (!s_header_sent) {
    s_header_sent = true;
  } else {
    s_sent_samples += s_piece_samples;
  }
  if (s_sent_samples >= s_recording.sample_count) {
    s_sending = false;
    s_on_progress(100);
    return;
  }
  s_on_progress((uint8_t)((uint32_t)s_sent_samples * 99 / s_recording.sample_count));
  prv_send_next();
}

static void prv_on_failed(DictionaryIterator *iterator, AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "Piece at %d not sent: %d", s_sent_samples, (int)reason);
  prv_retry_later();
}

void sender_init(void) {
  app_message_register_outbox_sent(prv_on_sent);
  app_message_register_outbox_failed(prv_on_failed);
  AppMessageResult result = app_message_open(64, dict_calc_buffer_size(1, PIECE_SIZE));
  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "AppMessage not opened: %d", (int)result);
  }
}

void sender_start(
  uint8_t lift,
  uint8_t reps_done,
  uint8_t reps_counted,
  void (*on_progress)(uint8_t percent)
) {
  memset(s_header, 0, sizeof(s_header));
  s_header[0] = 1;
  s_header[1] = lift;
  s_header[2] = reps_done;
  s_header[3] = reps_counted;
  prv_put_32(s_header + 4, s_recording.started_at);
  prv_put_32(s_header + 8, s_recording.elapsed_ms);
  prv_put_16(s_header + 12, s_recording.sample_count);
  prv_put_16(s_header + 14, s_recording.gap_count);
  prv_put_16(s_header + 16, s_recording.longest_gap_ms);
  s_on_progress = on_progress;
  s_header_sent = false;
  s_sent_samples = 0;
  s_sending = true;
  prv_send_next();
}

void sender_cancel(void) {
  s_sending = false;
  if (s_retry_timer != NULL) {
    app_timer_cancel(s_retry_timer);
    s_retry_timer = NULL;
  }
}
