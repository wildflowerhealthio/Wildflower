#include <pebble.h>

#include "recording.h"
#include "rep-count.h"
#include "sender.h"

// A trial, not part of WatchLifts: records the wrist's acceleration through a
// set, shows the reps it finds, asks how many there really were and sends it all
// to the phone.

static const char *const LIFTS[] = { "Squat",
                                     "Bench press",
                                     "Barbell row",
                                     "Overhead press",
                                     "Deadlift" };
#define LIFT_COUNT 5
// Where the question of how many there were starts: at the plan and not at the
// count, so an answer given without thinking doesn't agree with the count.
#define PLANNED_REPS 5

typedef enum { StageChoose, StageRecording, StageReview, StageSending } Stage;

static Window *s_window;
static Layer *s_layer;
static Stage s_stage;
static uint8_t s_lift;
static RepCount s_count;
static uint8_t s_reps_done;
static uint8_t s_sent_percent;
static bool s_has_sent;
static bool s_has_memory;

#define MARGIN 8

static void prv_text(
  GContext *ctx,
  const char *text,
  const char *font,
  int16_t y,
  int16_t height,
  GColor color
) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(
    ctx,
    text,
    fonts_get_system_font(font),
    GRect(MARGIN, y, layer_get_bounds(s_layer).size.w - 2 * MARGIN, height),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

// The last four seconds along whichever axis gravity is most on, about its mean
// over them.
#define WAVE_SAMPLES 200
#define WAVE_STEP 2
static void prv_draw_wave(GContext *ctx, GRect area) {
  uint16_t count = s_recording.sample_count;
  uint16_t shown = count < WAVE_SAMPLES ? count : WAVE_SAMPLES;
  if (shown < 2 * WAVE_STEP) {
    return;
  }
  const RepSample *samples = &s_recording.samples[count - shown];
  int32_t sums[3] = { 0, 0, 0 };
  for (uint16_t i = 0; i < shown; i++) {
    sums[0] += samples[i].x;
    sums[1] += samples[i].y;
    sums[2] += samples[i].z;
  }
  uint8_t axis = 0;
  for (uint8_t i = 1; i < 3; i++) {
    if (abs((int)sums[i]) > abs((int)sums[axis])) {
      axis = i;
    }
  }
  int32_t mean = sums[axis] / shown;
  int16_t middle = area.origin.y + area.size.h / 2;
  graphics_context_set_stroke_color(ctx, GColorLightGray);
  graphics_draw_line(
    ctx,
    GPoint(area.origin.x, middle),
    GPoint(area.origin.x + area.size.w, middle)
  );
  graphics_context_set_stroke_color(ctx, GColorIslamicGreen);
  graphics_context_set_stroke_width(ctx, 3);
  GPoint last = GPointZero;
  for (uint16_t i = 0; i < shown; i += WAVE_STEP) {
    int32_t value = axis == 0 ? samples[i].x : axis == 1 ? samples[i].y : samples[i].z;
    // Half the height is 0.8 g.
    int32_t up = (value - mean) * area.size.h / 1600;
    int32_t limit = area.size.h / 2;
    up = up > limit ? limit : up < -limit ? -limit : up;
    GPoint point = GPoint(area.origin.x + i * area.size.w / WAVE_SAMPLES, middle - up);
    if (i > 0) {
      graphics_draw_line(ctx, last, point);
    }
    last = point;
  }
}

// A bar a rep, as tall as its way up was long: a set getting harder climbs.
static void prv_draw_reps(GContext *ctx, GRect area) {
  uint16_t longest = 1;
  for (uint8_t i = 0; i < s_count.count; i++) {
    uint16_t length = s_count.reps[i].up_end - s_count.reps[i].up_start;
    longest = length > longest ? length : longest;
  }
  int16_t slot = area.size.w / (s_count.count > 5 ? s_count.count : 5);
  graphics_context_set_fill_color(ctx, GColorIslamicGreen);
  for (uint8_t i = 0; i < s_count.count; i++) {
    int16_t height =
      (int32_t)(s_count.reps[i].up_end - s_count.reps[i].up_start) * area.size.h / longest;
    height = height < 2 ? 2 : height;
    graphics_fill_rect(
      ctx,
      GRect(
        area.origin.x + i * slot,
        area.origin.y + area.size.h - height,
        slot > 6 ? slot - 4 : slot - 1,
        height
      ),
      0,
      GCornerNone
    );
  }
}

static void prv_draw(Layer *layer, GContext *ctx) {
  static char s_text[64];
  int16_t width = layer_get_bounds(layer).size.w - 2 * MARGIN;
  if (!s_has_memory) {
    prv_text(
      ctx,
      "Not enough memory to record a set",
      FONT_KEY_GOTHIC_24_BOLD,
      60,
      90,
      GColorBlack
    );
    return;
  }
  prv_text(ctx, LIFTS[s_lift], FONT_KEY_GOTHIC_28_BOLD, 0, 34, GColorBlack);
  switch (s_stage) {
    case StageChoose:
      prv_text(
        ctx,
        s_has_sent ? "Set is on the phone." : "Up and Down change the lift.",
        FONT_KEY_GOTHIC_24,
        44,
        60,
        GColorBlack
      );
      prv_text(
        ctx,
        "Select when you are set up, before the first rep.",
        FONT_KEY_GOTHIC_24_BOLD,
        118,
        90,
        GColorIslamicGreen
      );
      break;
    case StageRecording:
      snprintf(s_text, sizeof(s_text), "%d", s_count.count);
      prv_text(ctx, s_text, FONT_KEY_BITHAM_42_BOLD, 34, 50, GColorBlack);
      prv_draw_wave(ctx, GRect(MARGIN, 92, width, 90));
      snprintf(
        s_text,
        sizeof(s_text),
        s_recording.full ? "Full. Select ends it" : "%d s   Select ends it",
        s_recording.sample_count / REP_SAMPLE_HZ
      );
      prv_text(ctx, s_text, FONT_KEY_GOTHIC_24_BOLD, 190, 32, GColorBlack);
      break;
    case StageReview:
      snprintf(s_text, sizeof(s_text), "Reps you did: %d", s_reps_done);
      prv_text(ctx, s_text, FONT_KEY_GOTHIC_28_BOLD, 36, 34, GColorIslamicGreen);
      prv_draw_reps(ctx, GRect(MARGIN, 82, width, 62));
      snprintf(
        s_text,
        sizeof(s_text),
        "Counted %d. %d s, %d gaps",
        s_count.count,
        s_recording.sample_count / REP_SAMPLE_HZ,
        s_recording.gap_count
      );
      prv_text(ctx, s_text, FONT_KEY_GOTHIC_18, 148, 24, GColorBlack);
      prv_text(
        ctx,
        "Up, Down correct it. Select sends",
        FONT_KEY_GOTHIC_18_BOLD,
        172,
        46,
        GColorBlack
      );
      break;
    case StageSending:
      snprintf(s_text, sizeof(s_text), "Sending %d%%", s_sent_percent);
      prv_text(ctx, s_text, FONT_KEY_GOTHIC_28_BOLD, 60, 34, GColorBlack);
      prv_text(ctx, "Back throws this set away", FONT_KEY_GOTHIC_18, 172, 46, GColorBlack);
      break;
  }
}

static void prv_on_samples(void) {
  // The whole set is counted afresh each second.
  if (s_recording.sample_count % REP_SAMPLE_HZ == 0) {
    rep_count(s_recording.samples, s_recording.sample_count, &s_count);
  }
  layer_mark_dirty(s_layer);
}

static void prv_end_recording(void) {
  recording_stop();
  rep_count(s_recording.samples, s_recording.sample_count, &s_count);
  s_reps_done = PLANNED_REPS;
  s_stage = StageReview;
  APP_LOG(
    APP_LOG_LEVEL_INFO,
    "%d samples in %d ms, %d gaps, longest %d ms, %d reps, %d bytes free",
    s_recording.sample_count,
    (int)s_recording.elapsed_ms,
    s_recording.gap_count,
    s_recording.longest_gap_ms,
    s_count.count,
    (int)heap_bytes_free()
  );
}

static void prv_on_progress(uint8_t percent) {
  s_sent_percent = percent;
  if (percent == 100) {
    s_has_sent = true;
    s_stage = StageChoose;
    vibes_short_pulse();
  }
  layer_mark_dirty(s_layer);
}

static void prv_select(ClickRecognizerRef recognizer, void *context) {
  switch (s_stage) {
    case StageChoose:
      if (s_has_memory) {
        memset(&s_count, 0, sizeof(s_count));
        s_stage = StageRecording;
        recording_start(prv_on_samples);
      }
      break;
    case StageRecording:
      prv_end_recording();
      break;
    case StageReview:
      s_sent_percent = 0;
      s_stage = StageSending;
      sender_start(s_lift, s_reps_done, s_count.count, prv_on_progress);
      break;
    case StageSending:
      break;
  }
  layer_mark_dirty(s_layer);
}

static void prv_change(int8_t by) {
  if (s_stage == StageChoose) {
    s_has_sent = false;
    s_lift = (s_lift + LIFT_COUNT - by) % LIFT_COUNT;
  } else if (s_stage == StageReview && s_reps_done + by >= 0 && s_reps_done + by <= REP_MAX) {
    s_reps_done += by;
  }
  layer_mark_dirty(s_layer);
}

static void prv_up(ClickRecognizerRef recognizer, void *context) {
  prv_change(1);
}

static void prv_down(ClickRecognizerRef recognizer, void *context) {
  prv_change(-1);
}

// Back never loses a set being recorded: it ends it, as Select does.
static void prv_back(ClickRecognizerRef recognizer, void *context) {
  switch (s_stage) {
    case StageChoose:
      window_stack_pop(true);
      return;
    case StageRecording:
      prv_end_recording();
      break;
    case StageReview:
    case StageSending:
      sender_cancel();
      s_has_sent = false;
      s_stage = StageChoose;
      break;
  }
  layer_mark_dirty(s_layer);
}

static void prv_clicks(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
  window_single_click_subscribe(BUTTON_ID_UP, prv_up);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_down);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_back);
}

int main(void) {
  s_has_memory = recording_init();
  s_window = window_create();
  Layer *root = window_get_root_layer(s_window);
  s_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_layer, prv_draw);
  layer_add_child(root, s_layer);
  window_set_click_config_provider(s_window, prv_clicks);
  sender_init();
  window_stack_push(s_window, true);
  app_event_loop();
  if (s_stage == StageRecording) {
    recording_stop();
  }
  layer_destroy(s_layer);
  window_destroy(s_window);
  recording_deinit();
}
