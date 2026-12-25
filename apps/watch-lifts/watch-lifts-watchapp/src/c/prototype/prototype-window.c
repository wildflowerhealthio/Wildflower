#pragma GCC diagnostic ignored "-Wmissing-field-initializers"
#include <pebble.h>

#include "prototype-window.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/title-layer.h"

// THROWAWAY PROTOTYPE: fixed frames, no logic. See prototype-window.h.

// ---------------------------------------------------------------- palette

// The half whose turn it is. Taken from the existing palette (title bar
// yellow, heart-rate red, clock blue, black on white).
#define TURN_FILL GColorBlue
#define TURN_TEXT GColorWhite
#define REST_DONE GColorDarkGreen
#define QUIET_TEXT GColorDarkGray
#define RULE GColorBlack

#define PAD 6

// ------------------------------------------------------------------ text

static GFont prv_font(const char *key) {
  return fonts_get_system_font(key);
}

static GSize prv_measure(const char *text, GFont font) {
  return graphics_text_layout_get_content_size(
    text,
    font,
    GRect(0, 0, 1000, 100),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft
  );
}

static void prv_text(
  GContext *ctx,
  const char *text,
  GFont font,
  GRect box,
  GTextAlignment align,
  GColor color
) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeTrailingEllipsis, align, NULL);
}

static void prv_wrap(GContext *ctx, const char *text, GFont font, GRect box, GColor color) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
}

// Gothic and Bitham glyphs sit below the top of their box; these lift each
// font so `y` is roughly the cap top.
static int prv_lift(const char *key) {
  if (strcmp(key, FONT_KEY_GOTHIC_14) == 0 || strcmp(key, FONT_KEY_GOTHIC_14_BOLD) == 0) {
    return 4;
  }
  if (strcmp(key, FONT_KEY_GOTHIC_18) == 0 || strcmp(key, FONT_KEY_GOTHIC_18_BOLD) == 0) {
    return 5;
  }
  if (strcmp(key, FONT_KEY_GOTHIC_24) == 0 || strcmp(key, FONT_KEY_GOTHIC_24_BOLD) == 0) {
    return 7;
  }
  if (strcmp(key, FONT_KEY_GOTHIC_28) == 0 || strcmp(key, FONT_KEY_GOTHIC_28_BOLD) == 0) {
    return 9;
  }
  if (strcmp(key, FONT_KEY_BITHAM_30_BLACK) == 0) {
    return 5;
  }
  if (strcmp(key, FONT_KEY_BITHAM_42_BOLD) == 0) {
    return 9;
  }
  return 0;
}

// One line, `y` = cap top, left / right / centre within x..x+w.
static void prv_line(
  GContext *ctx,
  const char *text,
  const char *key,
  int x,
  int y,
  int w,
  GTextAlignment align,
  GColor color
) {
  int lift = prv_lift(key);
  // One line only: the box is one line tall, so an overlong text ends in an
  // ellipsis rather than wrapping.
  int height = lift * 2 + 16;
  if (strcmp(key, FONT_KEY_BITHAM_30_BLACK) == 0) {
    height = 36;
  } else if (strcmp(key, FONT_KEY_BITHAM_42_BOLD) == 0) {
    height = 50;
  }
  prv_text(ctx, text, prv_font(key), GRect(x, y - lift, w, height), align, color);
}

// ------------------------------------------------------------ a half

typedef struct {
  const char *name;
  const char *set; // "set 3/5"
  const char *load; // "60 lb"
  const char *reps; // "5"
  const char *of; // "of 5" on a short set, else NULL
  const char *side; // "7.5/side"
  const char *note; // "rest 1:42", "load next", "4 of 5 last"
  bool turn; // filled, largest type
  bool rested; // note in the "rested" colour
  const char *line2; // replaces the load line (sitting out)
  const char *line3; // replaces side + note
} Half;

// The load line in a half: "60 lb x 5" in the largest type that fits, then
// "of 5" in small type after it.
static void prv_load_line(GContext *ctx, const Half *half, int x, int y, int w, GColor color) {
  static char text[32];
  snprintf(text, sizeof(text), "%s x %s", half->load, half->reps);
  int of_w = half->of ? prv_measure(half->of, prv_font(FONT_KEY_GOTHIC_18_BOLD)).w + 4 : 0;
  const char *key = half->turn ? FONT_KEY_BITHAM_30_BLACK : FONT_KEY_GOTHIC_24_BOLD;
  if (half->turn && prv_measure(text, prv_font(key)).w + of_w > w) {
    key = FONT_KEY_GOTHIC_28_BOLD;
  }
  prv_line(ctx, text, key, x, y, w, GTextAlignmentLeft, color);
  if (half->of) {
    int text_w = prv_measure(text, prv_font(key)).w;
    int cap = half->turn ? 21 : 17;
    prv_line(
      ctx,
      half->of,
      FONT_KEY_GOTHIC_18_BOLD,
      x + text_w + 4,
      y + cap - 13,
      w,
      GTextAlignmentLeft,
      color
    );
  }
}

// A lifter alone: the load on its own line in the largest type, the reps
// under it.
static void prv_alone_load(GContext *ctx, const Half *half, int x, int y, int w, GColor color) {
  const char *key = FONT_KEY_BITHAM_42_BOLD;
  if (prv_measure(half->load, prv_font(key)).w > w) {
    key = FONT_KEY_BITHAM_30_BLACK;
  }
  prv_line(ctx, half->load, key, x, y, w, GTextAlignmentLeft, color);
  static char reps[16];
  snprintf(reps, sizeof(reps), "x %s", half->reps);
  int reps_y = y + 30 + 12;
  prv_line(ctx, reps, FONT_KEY_BITHAM_30_BLACK, x, reps_y, w, GTextAlignmentLeft, color);
  if (half->of) {
    int reps_w = prv_measure(reps, prv_font(FONT_KEY_BITHAM_30_BLACK)).w;
    prv_line(
      ctx,
      half->of,
      FONT_KEY_GOTHIC_24_BOLD,
      x + reps_w + 6,
      reps_y + 4,
      w,
      GTextAlignmentLeft,
      color
    );
  }
}

// "rest 2:10" plain; "rested 3:00" knocked out of the fill, so the change
// reads from across the rack.
static void prv_note(
  GContext *ctx,
  const Half *half,
  const char *key,
  int x,
  int y,
  int w,
  GColor ink
) {
  if (!half->rested) {
    prv_line(ctx, half->note, key, x, y, w, GTextAlignmentRight, ink);
    return;
  }
  int note_w = prv_measure(half->note, prv_font(key)).w;
  int cap = strcmp(key, FONT_KEY_GOTHIC_24_BOLD) == 0 ? 17 : 13;
  GRect pill = GRect(x + w - note_w - 6, y - 3, note_w + 10, cap + 7);
  graphics_context_set_fill_color(ctx, half->turn ? TURN_TEXT : REST_DONE);
  graphics_fill_rect(ctx, pill, 3, GCornersAll);
  prv_line(
    ctx,
    half->note,
    key,
    x,
    y,
    w - 1,
    GTextAlignmentRight,
    half->turn ? TURN_FILL : GColorWhite
  );
}

static void prv_half(GContext *ctx, GRect r, const Half *half, bool alone) {
  if (half->turn) {
    graphics_context_set_fill_color(ctx, TURN_FILL);
    graphics_fill_rect(ctx, r, 0, GCornerNone);
  }
  GColor ink = half->turn ? TURN_TEXT : GColorBlack;
  GColor quiet = half->turn ? TURN_TEXT : QUIET_TEXT;
  int x = r.origin.x + PAD;
  int w = r.size.w - 2 * PAD;
  int y = r.origin.y;

  const char *head = alone ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD;
  const char *small = alone ? FONT_KEY_GOTHIC_24 : FONT_KEY_GOTHIC_18;
  const char *small_bold = alone ? FONT_KEY_GOTHIC_24_BOLD : FONT_KEY_GOTHIC_18_BOLD;
  int head_h = alone ? 17 : 13;

  // Line 1: name, set.
  int set_w = half->set ? prv_measure(half->set, prv_font(head)).w : 0;
  int top = alone ? 6 : 4;
  prv_line(ctx, half->name, head, x, y + top, w - set_w - 6, GTextAlignmentLeft, ink);
  if (half->set) {
    prv_line(ctx, half->set, head, x, y + top, w, GTextAlignmentRight, ink);
  }

  int load_y = y + top + head_h + (alone ? 12 : 7);
  int bottom_y = r.origin.y + r.size.h - (alone ? 8 : 5) - head_h;

  if (half->line2) {
    prv_line(ctx, half->line2, FONT_KEY_GOTHIC_24_BOLD, x, load_y, w, GTextAlignmentLeft, ink);
  } else if (alone) {
    prv_alone_load(ctx, half, x, load_y, w, ink);
  } else {
    prv_load_line(ctx, half, x, load_y, w, ink);
  }

  // Line 3: per side, note.
  if (half->line3) {
    prv_line(ctx, half->line3, small, x, bottom_y, w, GTextAlignmentLeft, quiet);
    return;
  }
  if (half->side) {
    prv_line(ctx, half->side, small, x, bottom_y, w, GTextAlignmentLeft, ink);
  }
  if (half->note) {
    prv_note(ctx, half, half->turn ? small_bold : small, x, bottom_y, w, ink);
  }
}

static void prv_halves(GContext *ctx, GRect b, const Half *top, const Half *bottom) {
  int h = b.size.h / 2;
  prv_half(ctx, GRect(0, 0, b.size.w, h), top, false);
  // A 3 px white margin keeps a filled bottom half off the blue clock.
  prv_half(ctx, GRect(0, h, b.size.w, b.size.h - h - 3), bottom, false);
  graphics_context_set_fill_color(ctx, RULE);
  graphics_fill_rect(ctx, GRect(0, h - 1, b.size.w, 2), 0, GCornerNone);
}

// ------------------------------------------------------------ frames

typedef void (*DrawFn)(GContext *ctx, GRect bounds);

typedef struct {
  const char *name;
  const char *title;
  bool stats_bar;
  DrawFn draw;
} Frame;

static void prv_no_session(GContext *ctx, GRect b) {
  prv_line(
    ctx,
    "No session yet.",
    FONT_KEY_GOTHIC_24_BOLD,
    PAD,
    12,
    b.size.w,
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_wrap(
    ctx,
    "Open WatchLifts' settings on the phone and send today's session.",
    prv_font(FONT_KEY_GOTHIC_24),
    GRect(PAD, 40 - 7, b.size.w - 2 * PAD, 110),
    GColorBlack
  );
}

typedef struct {
  const char *exercise;
  const char *scheme;
  const char *a_name;
  const char *a_load;
  const char *b_name;
  const char *b_load;
} SessionRow;

static void prv_session_rows(
  GContext *ctx,
  GRect b,
  const char *a_name,
  const char *b_name,
  const SessionRow *rows,
  int count,
  const char *footer
) {
  // The lifters head two columns once; each exercise is its name and sets x
  // reps, then each lifter's load under their name.
  int col_w = (b.size.w - 2 * PAD) / 2;
  int y = 2;
  prv_line(ctx, a_name, FONT_KEY_GOTHIC_18, PAD, y, col_w - 6, GTextAlignmentRight, QUIET_TEXT);
  prv_line(ctx, b_name, FONT_KEY_GOTHIC_18, PAD + col_w, y, col_w, GTextAlignmentRight, QUIET_TEXT);
  y += 17;
  int pitch = 17;
  for (int i = 0; i < count; i++) {
    graphics_context_set_fill_color(ctx, GColorLightGray);
    graphics_fill_rect(ctx, GRect(PAD, y - 2, b.size.w - 2 * PAD, 1), 0, GCornerNone);
    int scheme_w = prv_measure(rows[i].scheme, prv_font(FONT_KEY_GOTHIC_18_BOLD)).w;
    prv_line(
      ctx,
      rows[i].exercise,
      FONT_KEY_GOTHIC_18_BOLD,
      PAD,
      y + 2,
      b.size.w - 2 * PAD - scheme_w - 6,
      GTextAlignmentLeft,
      GColorBlack
    );
    prv_line(
      ctx,
      rows[i].scheme,
      FONT_KEY_GOTHIC_18_BOLD,
      PAD,
      y + 2,
      b.size.w - 2 * PAD,
      GTextAlignmentRight,
      GColorBlack
    );
    y += pitch;
    prv_line(
      ctx,
      rows[i].a_load,
      FONT_KEY_GOTHIC_18,
      PAD,
      y + 2,
      col_w - 6,
      GTextAlignmentRight,
      GColorBlack
    );
    prv_line(
      ctx,
      rows[i].b_load,
      FONT_KEY_GOTHIC_18,
      PAD + col_w,
      y + 2,
      col_w,
      GTextAlignmentRight,
      GColorBlack
    );
    y += pitch + 1;
  }
  // Footer pinned to the bottom.
  int fy = b.size.h - 20;
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, fy - 4, b.size.w, 24), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, GColorLightGray);
  graphics_fill_rect(ctx, GRect(0, fy - 4, b.size.w, 1), 0, GCornerNone);
  prv_line(
    ctx,
    footer,
    FONT_KEY_GOTHIC_18,
    PAD,
    fy,
    b.size.w - 2 * PAD,
    GTextAlignmentLeft,
    QUIET_TEXT
  );
  prv_line(
    ctx,
    "Select: start",
    FONT_KEY_GOTHIC_18_BOLD,
    PAD,
    fy,
    b.size.w - 2 * PAD,
    GTextAlignmentRight,
    GColorBlack
  );
}

static void prv_session_received(GContext *ctx, GRect b) {
#define NAMES "Ruth", "Chloe"
  static const SessionRow rows[] = {
    { "Squat", "5x5", "Ruth", "60", "Chloe", "65" },
    { "Bench Press", "5x5", "Ruth", "50", "Chloe", "55" },
    { "Bent Over Row", "5x5", "Ruth", "50", "Chloe", "55" },
  };
  prv_session_rows(ctx, b, NAMES, rows, 3, "lb, 45 bar");
}

static void prv_session_worst(GContext *ctx, GRect b) {
#undef NAMES
#define NAMES "Christopher", "Maximiliana"
  static const SessionRow rows[] = {
    { "Barbell Hip Thrusts", "8x5", "Christopher", "102.5", "Maximiliana", "247.5" },
    { "Overhead Press", "5x5", "Christopher", "65", "Maximiliana", "999.5" },
    { "Deadlift", "1x5", "Christopher", "185", "Maximiliana", "205" },
  };
  prv_session_rows(ctx, b, NAMES, rows, 3, "lb, 45 bar");
}

static const Half s_ruth_turn = { "Ruth", "set 3/5",  "60 lb",     "5",
                                  NULL,   "7.5/side", "rest 1:42", true };
static const Half s_chloe_next = { "Chloe", "set 3/5", "65 lb",     "5",
                                   NULL,    "10/side", "load next", false };

static void prv_two_lifters(GContext *ctx, GRect b) {
  prv_halves(ctx, b, &s_ruth_turn, &s_chloe_next);
}

static void prv_short_set(GContext *ctx, GRect b) {
  Half ruth = { "Ruth", "set 3/5", "60 lb", "4", "of 5", "7.5/side", "rest 3:10", true };
  prv_halves(ctx, b, &ruth, &s_chloe_next);
}

static void prv_resting(GContext *ctx, GRect b) {
  Half ruth = { "Ruth", "set 4/5", "60 lb", "5", NULL, "7.5/side", "4 of 5 last", false };
  Half chloe = { "Chloe", "set 3/5", "65 lb", "5", NULL, "10/side", "rest 2:10", true };
  prv_halves(ctx, b, &ruth, &chloe);
}

static void prv_rested(GContext *ctx, GRect b) {
  Half ruth = { "Ruth", "set 4/5", "60 lb", "5", NULL, "7.5/side", "4 of 5 last", false };
  Half chloe = { "Chloe", "set 3/5", "65 lb", "5", NULL, "10/side", "rested 3:00", true, true };
  prv_halves(ctx, b, &ruth, &chloe);
}

static void prv_menu_rows(
  GContext *ctx,
  GRect b,
  const char *taken,
  const char *rows[],
  int count
) {
  int y = 0;
  int sel_h = 50;
  graphics_context_set_fill_color(ctx, TURN_FILL);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, sel_h), 0, GCornerNone);
  prv_line(
    ctx,
    "Take back",
    FONT_KEY_GOTHIC_24_BOLD,
    PAD,
    y + 6,
    b.size.w,
    GTextAlignmentLeft,
    TURN_TEXT
  );
  prv_line(
    ctx,
    taken,
    FONT_KEY_GOTHIC_18,
    PAD + 8,
    y + 30,
    b.size.w - 2 * PAD - 8,
    GTextAlignmentLeft,
    TURN_TEXT
  );
  y = sel_h;
  int row_h = 32;
  for (int i = 0; i < count; i++) {
    graphics_context_set_fill_color(ctx, GColorLightGray);
    graphics_fill_rect(ctx, GRect(0, y, b.size.w, 1), 0, GCornerNone);
    prv_line(
      ctx,
      rows[i],
      FONT_KEY_GOTHIC_24_BOLD,
      PAD,
      y + 9,
      b.size.w - 2 * PAD,
      GTextAlignmentLeft,
      GColorBlack
    );
    y += row_h;
  }
}

static void prv_menu(GContext *ctx, GRect b) {
  const char *rows[] = { "Ruth sits out", "Chloe sits out", "Finish workout" };
  prv_menu_rows(ctx, b, "Ruth set 3, 4 reps", rows, 3);
}

static void prv_menu_worst(GContext *ctx, GRect b) {
  const char *rows[] = { "Christopher sits out", "Maximiliana sits out", "Finish workout" };
  prv_menu_rows(ctx, b, "Christopher set 8, 12 reps", rows, 3);
}

static void prv_sitting_out(GContext *ctx, GRect b) {
  Half ruth = { "Ruth", "set 4/5", "60 lb", "5", NULL, "7.5/side", "rest 0:50", true };
  Half chloe = {
    "Chloe", NULL, NULL, NULL, NULL, NULL, NULL, false, false, "sitting out", "2 of 5 sets entered"
  };
  prv_halves(ctx, b, &ruth, &chloe);
}

static void prv_alone(GContext *ctx, GRect b) {
  Half ruth = { "Ruth", "set 3/5", "60 lb", "5", NULL, "7.5/side", "rest 1:42", true };
  prv_half(ctx, GRect(0, 0, b.size.w, b.size.h - 3), &ruth, true);
}

static void prv_alone_worst(GContext *ctx, GRect b) {
  Half ruth = { "Christopher", "set 8/8",      "999.5 lb", "12", "of 15",
                "477.25/side", "rested 10:42", true,       true };
  prv_half(ctx, GRect(0, 0, b.size.w, b.size.h - 3), &ruth, true);
}

static void prv_two_worst(GContext *ctx, GRect b) {
  Half a = { "Christopher", "set 8/8",      "102.5 lb", "5", NULL,
             "28.75/side",  "rested 10:42", true,       true };
  Half c = { "Maximiliana", "set 7/8", "247.5 lb", "5", NULL, "101.25/side", "load next", false };
  prv_halves(ctx, b, &a, &c);
}

static void prv_two_worst_short(GContext *ctx, GRect b) {
  Half a = { "Christopher", "set 8/8", "102.5 lb", "4", "of 5", "28.75/side", "rest 3:10", true };
  Half c = { "Maximiliana", "set 7/8", "999.5 lb", "12", NULL, "477.25/side", "load next", false };
  prv_halves(ctx, b, &a, &c);
}

typedef struct {
  const char *exercise;
  const char *a_name;
  const char *a_reps;
  const char *b_name;
  const char *b_reps;
} FinishRow;

static void prv_finish_rows(GContext *ctx, GRect b, const FinishRow *rows, int count) {
  int y = 3;
  int pitch = 18;
  int name_w = 52;
  for (int i = 0; i < count; i++) {
    prv_line(
      ctx,
      rows[i].exercise,
      FONT_KEY_GOTHIC_18_BOLD,
      PAD,
      y,
      b.size.w - 2 * PAD,
      GTextAlignmentLeft,
      GColorBlack
    );
    y += pitch;
    prv_line(
      ctx,
      rows[i].a_name,
      FONT_KEY_GOTHIC_18,
      PAD + 8,
      y,
      name_w,
      GTextAlignmentLeft,
      QUIET_TEXT
    );
    prv_line(
      ctx,
      rows[i].a_reps,
      FONT_KEY_GOTHIC_18_BOLD,
      PAD + 8 + name_w + 4,
      y,
      b.size.w,
      GTextAlignmentLeft,
      GColorBlack
    );
    y += pitch;
    prv_line(
      ctx,
      rows[i].b_name,
      FONT_KEY_GOTHIC_18,
      PAD + 8,
      y,
      name_w,
      GTextAlignmentLeft,
      QUIET_TEXT
    );
    prv_line(
      ctx,
      rows[i].b_reps,
      FONT_KEY_GOTHIC_18_BOLD,
      PAD + 8 + name_w + 4,
      y,
      b.size.w,
      GTextAlignmentLeft,
      GColorBlack
    );
    y += pitch + 2;
  }
  int fy = b.size.h - 20;
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, fy - 4, b.size.w, 24), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, GColorLightGray);
  graphics_fill_rect(ctx, GRect(0, fy - 4, b.size.w, 1), 0, GCornerNone);
  prv_line(
    ctx,
    "Select: finish",
    FONT_KEY_GOTHIC_18_BOLD,
    PAD,
    fy,
    b.size.w - 2 * PAD,
    GTextAlignmentRight,
    GColorBlack
  );
}

static void prv_finish(GContext *ctx, GRect b) {
  static const FinishRow rows[] = {
    { "Squat", "Ruth", "5 5 4 5 5", "Chloe", "5 5 – – –" },
    { "Bench Press", "Ruth", "5 5 5 5 5", "Chloe", "5 5 5 5 5" },
    { "Bent Over Row", "Ruth", "5 5 5 5 5", "Chloe", "sat out" },
  };
  prv_finish_rows(ctx, b, rows, 3);
}

static void prv_finish_worst(GContext *ctx, GRect b) {
  static const FinishRow rows[] = {
    { "Barbell Hip Thrusts",
      "Christopher",
      "5 5 5 5 5 5 4 –",
      "Maximiliana",
      "12 12 12 10 9 8 – –" },
    { "Overhead Press", "Christopher", "5 5 5 5 5", "Maximiliana", "sat out" },
    { "Deadlift", "Christopher", "5", "Maximiliana", "5" },
  };
  prv_finish_rows(ctx, b, rows, 3);
}

static void prv_people_status(GContext *ctx, GRect b, const char *status, const char *message) {
  prv_line(
    ctx,
    "17:02 to 17:51",
    FONT_KEY_GOTHIC_24_BOLD,
    PAD,
    6,
    b.size.w,
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_line(ctx, "Ruth", FONT_KEY_GOTHIC_18, PAD, 36, 70, GTextAlignmentLeft, QUIET_TEXT);
  prv_line(
    ctx,
    status,
    FONT_KEY_GOTHIC_18_BOLD,
    PAD + 60,
    36,
    b.size.w,
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_line(ctx, "Chloe", FONT_KEY_GOTHIC_18, PAD, 55, 70, GTextAlignmentLeft, QUIET_TEXT);
  prv_line(
    ctx,
    status,
    FONT_KEY_GOTHIC_18_BOLD,
    PAD + 60,
    55,
    b.size.w,
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_wrap(
    ctx,
    message,
    prv_font(FONT_KEY_GOTHIC_18),
    GRect(PAD, 80 - 5, b.size.w - 2 * PAD, 80),
    GColorBlack
  );
}

static void prv_waiting(GContext *ctx, GRect b) {
  prv_people_status(ctx, b, "waiting", "Waiting for the phone. Kept here until it has them.");
}

static void prv_sent(GContext *ctx, GRect b) {
  prv_people_status(
    ctx,
    b,
    "on the phone",
    "Open WatchLifts' settings on the phone to save them to your records."
  );
}

static void prv_new_session(GContext *ctx, GRect b) {
  prv_wrap(
    ctx,
    "New session from the phone. Keep entering this one?",
    prv_font(FONT_KEY_GOTHIC_24_BOLD),
    GRect(PAD, 4 - 7, b.size.w - 2 * PAD, 90),
    GColorBlack
  );
  prv_line(
    ctx,
    "Select: keep",
    FONT_KEY_GOTHIC_18_BOLD,
    PAD,
    96,
    b.size.w - 2 * PAD,
    GTextAlignmentLeft,
    GColorBlack
  );
  prv_wrap(
    ctx,
    "Hold Select: discard these workouts, take the new session",
    prv_font(FONT_KEY_GOTHIC_18),
    GRect(PAD, 114 - 5, b.size.w - 2 * PAD, 60),
    QUIET_TEXT
  );
}

static const Frame s_frames[] = {
  { "01-no-session", "WatchLifts", true, prv_no_session },
  { "02-session-received", "Ruth and Chloe", true, prv_session_received },
  { "03-exercise-two-lifters", "Squat", true, prv_two_lifters },
  { "04-short-set", "Squat", true, prv_short_set },
  { "05-resting", "Squat", true, prv_resting },
  { "06-rested", "Squat", true, prv_rested },
  { "07-menu-take-back", "Squat", true, prv_menu },
  { "08-one-sitting-out", "Squat", true, prv_sitting_out },
  { "09-lifter-alone", "Squat", true, prv_alone },
  { "10-finish", "Finish workout?", false, prv_finish },
  { "11-waiting-for-phone", "Workout finished", true, prv_waiting },
  { "12-sent-to-phone", "Workout finished", true, prv_sent },
  { "13-new-session-question", "New session", true, prv_new_session },
  { "14-worst-two-lifters", "Barbell Hip Thrusts", true, prv_two_worst },
  { "15-worst-two-lifters-short", "Overhead Press", true, prv_two_worst_short },
  { "16-worst-lifter-alone", "Barbell Hip Thrusts", true, prv_alone_worst },
  { "17-worst-session-received", "Christopher and Maximiliana", true, prv_session_worst },
  { "18-worst-menu", "Barbell Hip Thrusts", true, prv_menu_worst },
  { "19-worst-finish", "Finish workout?", false, prv_finish_worst },
};

#define FRAME_COUNT ((int)(sizeof(s_frames) / sizeof(s_frames[0])))

// ------------------------------------------------------------ window

static Window *s_window;
static TitleLayer *s_title_layer;
static StatsBarLayer *s_stats_bar_layer;
static Layer *s_content_layer;
static int s_frame;

static void prv_content_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  s_frames[s_frame].draw(ctx, b);
}

static void prv_show_frame(void) {
  const Frame *frame = &s_frames[s_frame];
  Layer *root = window_get_root_layer(s_window);
  GRect bounds = layer_get_bounds(root);
  title_layer_update_title(s_title_layer, frame->title);
  layer_set_hidden(stats_bar_layer_get_layer(s_stats_bar_layer), !frame->stats_bar);
  int bottom = frame->stats_bar ? stats_bar_height : 0;
  layer_set_frame(
    s_content_layer,
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - title_bar_height - bottom)
  );
  layer_mark_dirty(s_content_layer);
  APP_LOG(APP_LOG_LEVEL_INFO, "FRAME %d %s", s_frame, frame->name);
}

static void prv_up(ClickRecognizerRef r, void *context) {
  s_frame = (s_frame + FRAME_COUNT - 1) % FRAME_COUNT;
  prv_show_frame();
}

static void prv_down(ClickRecognizerRef r, void *context) {
  s_frame = (s_frame + 1) % FRAME_COUNT;
  prv_show_frame();
}

static void prv_click_config(void *context) {
  window_single_click_subscribe(BUTTON_ID_UP, prv_up);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_down);
}

static void prv_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  s_content_layer = layer_create(GRect(0, title_bar_height, bounds.size.w, 10));
  layer_set_update_proc(s_content_layer, prv_content_update);
  layer_add_child(root, s_content_layer);
  s_title_layer = title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "");
  layer_add_child(root, title_layer_get_layer(s_title_layer));
  s_stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root, stats_bar_layer_get_layer(s_stats_bar_layer));
  prv_show_frame();
}

static void prv_unload(Window *window) {
  stats_bar_layer_destroy(s_stats_bar_layer);
  title_layer_destroy(s_title_layer);
  layer_destroy(s_content_layer);
}

void prototype_window_push(void) {
  s_window = window_create();
  window_set_click_config_provider(s_window, prv_click_config);
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_load, .unload = prv_unload });
  window_stack_push(s_window, false);
}
