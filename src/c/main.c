// Throwaway sketch of a timeline for a workout. Sample data, nothing kept.
#include <pebble.h>
#define LIFTERS 2
#define EXERCISES 3
#define SETS 5
#define REPS 5
#define BAR_W 30
#define STATUS_H 22
#define FAT_H 128
static const char *NAMES[LIFTERS] = {"Ruth", "Chloe"};
static const char *EX[EXERCISES] = {"Squat", "Bench Press", "Bent Over Row"};
static const int LOAD[EXERCISES][LIFTERS] = {{60, 65}, {50, 55}, {50, 55}};
static const char *PLATES[EXERCISES][LIFTERS] = {
  {"5 2.5 a side", "10 a side"}, {"2.5 a side", "5 a side"}, {"2.5 a side", "5 a side"}};

// at is when the set ended; took is how long it lasted, rest how long before it (-1 none).
typedef struct { uint8_t ex, lifter, reps; time_t at; int took, rest; } Entry;
static time_t s_lifting_since;
static Entry s_log[EXERCISES * LIFTERS * SETS];
static int s_log_n;
static bool s_sat[EXERCISES][LIFTERS];
static int s_cur;
static bool s_started;
static bool s_finished;

typedef enum { PAST_EX, PAST_SET, NOW, NEXT_SET, FUTURE_EX, FINISH } Kind;
#define ROW_H 25
#define FAT_Y (STATUS_H + ROW_H)
typedef struct { Kind kind; int ex, lifter, set, log; } Stop;
static Stop s_stops[64];
static int s_n, s_now, s_cursor;
static int s_slide;
// Asking how many reps at the cursor. OTHER, one Up from the full reps, is to
// sit out (now) or take the set back (past).
#define REST_LENGTH 180
#ifndef HEAD_START
#define HEAD_START 0
#endif
#define OTHER (REPS + 1)
static bool s_asking;
static int s_answer;
static Window *s_window;
static Layer *s_layer;
static Animation *s_anim;

static int count(int ex, int l) {
  int n = 0;
  for (int i = 0; i < s_log_n; i++) n += s_log[i].ex == ex && s_log[i].lifter == l;
  return n;
}
static bool left(int ex, int l) { return !s_sat[ex][l] && count(ex, l) < SETS; }
static bool ex_left(int ex) { return left(ex, 0) || left(ex, 1); }
static bool ex_begun(int ex) { return count(ex, 0) + count(ex, 1) > 0; }
static int turn(int ex, int extra) {  // whose set, once `extra`'s is entered too (-1 none)
  int a = count(ex, 0) + (extra == 0), b = count(ex, 1) + (extra == 1);
  bool la = !s_sat[ex][0] && a < SETS, lb = !s_sat[ex][1] && b < SETS;
  if (!la && !lb) return -1;
  if (!la) return 1;
  if (!lb) return 0;
  return a <= b ? 0 : 1;
}
static void add(Kind k, int ex, int l, int set, int log) { s_stops[s_n++] = (Stop){k, ex, l, set, log}; }
// What is left of an exercise, set by set, in the order the lifters alternate.
static void add_left(int ex, bool now) {
  int n[2] = {count(ex, 0), count(ex, 1)};
  for (;;) {
    bool a = !s_sat[ex][0] && n[0] < SETS, b = !s_sat[ex][1] && n[1] < SETS;
    if (!a && !b) return;
    int l = !a ? 1 : !b ? 0 : n[0] <= n[1] ? 0 : 1;
    if (now) s_now = s_n;
    add(now ? NOW : NEXT_SET, ex, l, n[l]++, 0);
    now = false;
  }
}
static void build(void) {
  s_n = 0;
  if (!ex_left(s_cur))
    for (int e = 0; e < EXERCISES; e++) if (ex_left(e)) { s_cur = e; break; }
  int seen[EXERCISES][2] = {{0}};
  int under = -1;
  for (int i = 0; i < s_log_n; i++) {
    Entry *e = &s_log[i];
    if (e->ex != under) add(PAST_EX, e->ex, 0, 0, 0);
    under = e->ex;
    add(PAST_SET, e->ex, e->lifter, seen[e->ex][e->lifter]++, i);
  }
  if (ex_left(s_cur)) {
    if (under != s_cur) add(PAST_EX, s_cur, 0, 0, 0);
    add_left(s_cur, true);
    for (int e = 0; e < EXERCISES; e++)
      if (e != s_cur && ex_left(e)) { add(FUTURE_EX, e, 0, 0, 0); add_left(e, false); }
  } else s_now = s_n;
  add(FINISH, 0, 0, 0, 0);
}

static void text(GContext *ctx, const char *t, const char *font, int x, int y, int w, GTextAlignment a, GColor c) {
  graphics_context_set_text_color(ctx, c);
  graphics_draw_text(ctx, t, fonts_get_system_font(font), GRect(x, y, w, 50), GTextOverflowModeTrailingEllipsis, a, NULL);
}
#define L GTextAlignmentLeft
#define R GTextAlignmentRight
#define G18 FONT_KEY_GOTHIC_18
#define G18B FONT_KEY_GOTHIC_18_BOLD
#define G24 FONT_KEY_GOTHIC_24
#define G24B FONT_KEY_GOTHIC_24_BOLD
#define G28B FONT_KEY_GOTHIC_28_BOLD
#define X 7
#define W (200 - BAR_W - 14 - X)
#define FW (200 - BAR_W - 6 - X)

static void reps_line(char *out, size_t n, int ex, int l) {
  out[0] = 0;
  int done = 0;
  for (int i = 0; i < s_log_n; i++)
    if (s_log[i].ex == ex && s_log[i].lifter == l) {
      snprintf(out + strlen(out), n - strlen(out), "%d ", s_log[i].reps);
      done++;
    }
  for (; done < SETS; done++) snprintf(out + strlen(out), n - strlen(out), "- ");
}

// Seconds the lifter whose turn it is has rested, -1 before their first set.
static int rested_by(int lifter) {
  for (int i = s_log_n - 1; i >= 0; i--)
    if (s_log[i].lifter == lifter) return (int)(time(NULL) - s_log[i].at) + (i < s_log_n - 1 ? HEAD_START : 0);
  return -1;
}
static int rested(void) {
  if (s_now >= s_n || s_stops[s_now].kind != NOW) return -1;
  return rested_by(s_stops[s_now].lifter);
}
// Now, while resting: the rest is the largest thing, the load to put on under it.
static void clock_text(char *b, size_t n, int secs) { snprintf(b, n, "%d:%02d", secs / 60, secs % 60); }
// The top of a set: its exercise, and the rest before it.
static void draw_top(GContext *ctx, int ex, int y, int secs, GColor col) {
  char b[16];
  text(ctx, EX[ex], G18B, X, y - 3, W, L, col);
  if (secs < 0) return;
  text(ctx, "rest", G18, X, y + 14, W, L, col);
  clock_text(b, sizeof b, secs);
  text(ctx, b, FONT_KEY_LECO_32_BOLD_NUMBERS, X, y - 1, FW - 8, R, col);
}
// Made-up heart rate, one reading each 2 seconds of a set.
static int fake_bpm(int i) { static const int8_t w[] = {0, 1, 3, 2, 5, 4, 6, 9, 8, 10}; return 116 + (i < 24 ? i : 24) + w[i % 10] / 2; }
static void draw_trace(GContext *ctx, GRect r, int secs, GColor col) {
  int n = secs / 2 + 1;
  if (n > 30) n = 30;
  graphics_context_set_stroke_color(ctx, col);
  graphics_context_set_stroke_width(ctx, 3);
  for (int i = 1; i < n; i++)
    graphics_draw_line(ctx,
      GPoint(r.origin.x + (i - 1) * r.size.w / 30, r.origin.y + r.size.h - (fake_bpm(i - 1) - 112) * r.size.h / 36),
      GPoint(r.origin.x + i * r.size.w / 30, r.origin.y + r.size.h - (fake_bpm(i) - 112) * r.size.h / 36));
}
static void draw_ready(GContext *ctx, const Stop *s, int y, int secs) {
  char b[32];
  draw_top(ctx, s->ex, y, secs, GColorBlack);
  text(ctx, NAMES[s->lifter], G24B, X, y + 34, 80, L, GColorIslamicGreen);
  snprintf(b, sizeof b, "%d of %d", s->set + 1, SETS);
  text(ctx, b, G24, X, y + 34, FW, R, GColorBlack);
  snprintf(b, sizeof b, "%d lb x %d", LOAD[s->ex][s->lifter], REPS);
  text(ctx, b, FONT_KEY_BITHAM_30_BLACK, X, y + 60, 170 - X, L, GColorBlack);
  text(ctx, PLATES[s->ex][s->lifter], G18, X, y + 97, FW, L, GColorBlack);
}
static void draw_past(GContext *ctx, const Stop *s, int y) {
  Entry *e = &s_log[s->log];
  char b[32], c[12];
  draw_top(ctx, s->ex, y, e->rest, GColorBlack);
  text(ctx, NAMES[s->lifter], G24B, X, y + 34, 80, L, GColorBlack);
  snprintf(b, sizeof b, "set %d", s->set + 1);
  text(ctx, b, G24, X, y + 34, FW, R, GColorBlack);
  snprintf(b, sizeof b, "%d of %d reps", e->reps, REPS);
  text(ctx, b, G24B, X, y + 60, FW, L, e->reps < REPS ? GColorDarkCandyAppleRed : GColorBlack);
  if (e->took >= 5) {
    clock_text(c, sizeof c, e->took);
    snprintf(b, sizeof b, "took %s", c);
    text(ctx, b, G18, X, y + 97, FW, L, GColorBlack);
    if (s->lifter == 0) draw_trace(ctx, GRect(X + 82, y + 94, 80, 24), e->took, GColorSunsetOrange);
  }
}

static void draw_row(GContext *ctx, const Stop *s, int y) {
  char b[24], c[8];
  if (s->kind == PAST_EX || s->kind == FUTURE_EX) {
    graphics_context_set_fill_color(ctx, GColorLightGray);
    graphics_fill_rect(ctx, GRect(0, y, 200 - BAR_W, ROW_H), 0, GCornerNone);
    text(ctx, EX[s->ex], G18B, X, y - 1, FW, L, GColorBlack);
    return;
  }
  if (s->kind == FINISH) { text(ctx, "Finish", G18B, X, y - 1, FW, L, GColorBlack); return; }
  bool past = s->kind == PAST_SET;
  GColor who = past ? GColorDarkGray : s->kind == NOW ? GColorIslamicGreen : GColorCobaltBlue;
  text(ctx, NAMES[s->lifter], G18B, X, y - 1, 60, L, who);
  snprintf(c, sizeof c, "%d", s->set + 1);
  text(ctx, c, G18, X + 48, y - 1, 20, L, GColorDarkGray);
  if (past) {
    int r = s_log[s->log].reps;
    snprintf(b, sizeof b, "%d of %d reps", r, REPS);
    text(ctx, b, r < REPS ? G18B : G18, X, y - 1, FW, R, r < REPS ? GColorDarkCandyAppleRed : GColorDarkGray);
  } else {
    snprintf(b, sizeof b, "%d lb x %d", LOAD[s->ex][s->lifter], REPS);
    text(ctx, b, G18B, X, y - 1, FW, R, GColorBlack);
  }
}

static void draw_stop(GContext *ctx, const Stop *s, int y, bool fat) {
  char b[40], c[24];
  switch (s->kind) {
    case NOW:
    case NEXT_SET: {
      snprintf(c, sizeof c, "%d of %d", s->set + 1, SETS);
      snprintf(b, sizeof b, "%d lb x %d", LOAD[s->ex][s->lifter], REPS);
      if (fat) {
        text(ctx, EX[s->ex], G24B, X, y - 2, W, L, GColorBlack);
        text(ctx, NAMES[s->lifter], G24B, X, y + 26, W, L, s->kind == NOW ? GColorIslamicGreen : GColorCobaltBlue);
        text(ctx, c, G24, X, y + 26, FW, R, GColorBlack);
        text(ctx, b, FONT_KEY_BITHAM_30_BLACK, X, y + 53, 170 - X, L, GColorBlack);
        text(ctx, PLATES[s->ex][s->lifter], G18, X, y + 96, FW, L, GColorBlack);
        if (s->kind == NOW) {
          int secs = rested();
          if (secs >= 0) {
            snprintf(c, sizeof c, "rested %d:%02d", secs / 60, secs % 60);
            graphics_context_set_fill_color(ctx, GColorIslamicGreen);
            graphics_fill_rect(ctx, GRect(X + FW - 84, y + 97, 86, 23), 3, GCornersAll);
            text(ctx, c, G18B, X, y + 96, FW - 3, R, GColorWhite);
          }
        } else text(ctx, s->ex == s_cur ? "to come" : "do this now", G18B, X, y + 96, FW, R, GColorCobaltBlue);
      } else {
        text(ctx, NAMES[s->lifter], G18B, X, y - 1, W, L, GColorCobaltBlue);
        text(ctx, c, G18, X, y - 1, FW, R, GColorBlack);
        text(ctx, b, G24B, X, y + 17, FW, L, GColorBlack);
        text(ctx, PLATES[s->ex][s->lifter], G18, X, y + 45, FW, L, GColorBlack);
      }
      break;
    }
    case PAST_SET: {
      Entry *e = &s_log[s->log];
      struct tm *t = localtime(&e->at);
      strftime(c, sizeof c, "%H:%M", t);
      snprintf(b, sizeof b, "%d of %d reps", e->reps, REPS);
      GColor col = e->reps < REPS ? GColorDarkCandyAppleRed : GColorBlack;
      if (fat) {
        text(ctx, EX[s->ex], G24B, X, y - 2, W, L, GColorBlack);
        text(ctx, NAMES[s->lifter], G24B, X, y + 26, W, L, GColorBlack);
        snprintf(c + 10, 12, "set %d", s->set + 1);
        text(ctx, c + 10, G24, X, y + 26, FW, R, GColorBlack);
        text(ctx, b, G28B, X, y + 55, FW, L, col);
        snprintf(b, sizeof b, "%d lb", LOAD[s->ex][s->lifter]);
        text(ctx, b, G18, X, y + 96, FW, L, GColorBlack);
        text(ctx, c, G18, X, y + 96, FW, R, GColorBlack);
      } else {
        snprintf(c, sizeof c, "set %d", s->set + 1);
        text(ctx, NAMES[s->lifter], G18B, X, y - 1, W, L, GColorBlack);
        text(ctx, c, G18, X, y - 1, FW, R, GColorBlack);
        text(ctx, b, G24B, X, y + 17, FW, L, col);
      }
      break;
    }
    case PAST_EX:
      text(ctx, EX[s->ex], G24B, X, y - 2, W, L, GColorBlack);
      for (int l = 0; l < LIFTERS; l++) {
        reps_line(b, sizeof b, s->ex, l);
        if (fat) {
          text(ctx, NAMES[l], G18, X, y + 26 + l * 40, W, L, GColorDarkGray);
          text(ctx, b, G24B, X, y + 41 + l * 40, FW, L, GColorBlack);
        } else {
          text(ctx, NAMES[l], G18, X, y + 24 + l * 20, 60, L, GColorDarkGray);
          text(ctx, b, G18B, X + 60, y + 24 + l * 20, FW - 60, L, GColorBlack);
        }
      }
      break;
    case FUTURE_EX:
      text(ctx, EX[s->ex], fat ? G28B : G24B, X, y - 2, fat ? W : FW, L, GColorBlack);
      for (int l = 0; l < LIFTERS; l++) {
        int n = count(s->ex, l);
        if (n) snprintf(b, sizeof b, "%d lb, %d left", LOAD[s->ex][l], SETS - n);
        else snprintf(b, sizeof b, "%d lb  %dx%d", LOAD[s->ex][l], SETS, REPS);
        const char *f = fat ? G24 : G18;
        int dy = fat ? 28 : 20;
        text(ctx, NAMES[l], f, X, y + (fat ? 30 : 24) + l * dy, 60, L, GColorDarkGray);
        text(ctx, b, fat ? G24B : G18B, X + 50, y + (fat ? 30 : 24) + l * dy, FW - 50, R, GColorBlack);
      }
      if (fat) text(ctx, s_started ? "do this now" : "start with this", G18B, X, y + 96, FW, R, GColorCobaltBlue);
      break;
    case FINISH: {
      int sets = s_log_n, total = EXERCISES * LIFTERS * SETS;
      text(ctx, "Finish", fat ? G28B : G24B, X, y - 2, W, L, GColorBlack);
      snprintf(b, sizeof b, "%d of %d sets", sets, total);
      text(ctx, b, fat ? G24 : G18, X, y + 28, FW, L, GColorBlack);
      if (fat && sets < total) text(ctx, "ends the workout here", G18, X, y + 60, FW, L, GColorDarkGray);
      break;
    }
  }
}

static void draw_asking(GContext *ctx, const Stop *s, int y) {
  bool now = s->kind == NOW;
  int lifting = (int)(time(NULL) - s_lifting_since);
  graphics_context_set_fill_color(ctx, now ? GColorIslamicGreen : s->kind == FINISH ? GColorVividCerulean : GColorChromeYellow);
  graphics_fill_rect(ctx, GRect(0, y - 1, 200 - BAR_W, FAT_H - 1), 0, GCornerNone);
  GColor col = now ? GColorWhite : GColorBlack;
  char b[24];
  if (s->kind == FINISH) {
    snprintf(b, sizeof b, "%d of %d sets", s_log_n, EXERCISES * LIFTERS * SETS);
    text(ctx, "Finish?", FONT_KEY_BITHAM_30_BLACK, X, y + 34, FW, L, col);
    text(ctx, b, G24, X, y + 2, FW, L, col);
    text(ctx, "Back: keep lifting", G18, X, y + 96, FW, L, col);
    return;
  }
  text(ctx, NAMES[s->lifter], G24B, X, y - 2, 80, L, col);
  snprintf(b, sizeof b, "set %d", s->set + 1);
  text(ctx, b, G24, X, y - 2, FW - 6, R, col);
  if (s_answer == OTHER) text(ctx, now ? "sit out" : "take back", FONT_KEY_BITHAM_30_BLACK, X, y + 42, 170 - X, L, col);
  else {
    snprintf(b, sizeof b, "%d", s_answer);
    text(ctx, b, FONT_KEY_BITHAM_42_BOLD, X, y + 28, 40, L, col);
    snprintf(b, sizeof b, "of %d reps", REPS);
    text(ctx, b, G28B, X + 42, y + 39, 120, L, col);
  }
  if (now) {
    clock_text(b, sizeof b, lifting);
    text(ctx, b, FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, X, y + 92, 80, L, col);
    if (s->lifter == 0) draw_trace(ctx, GRect(X + 76, y + 92, 84, 26), lifting, col);
  } else {
    snprintf(b, sizeof b, "%s, %d lb", EX[s->ex], LOAD[s->ex][s->lifter]);
    text(ctx, b, G18, X, y + 96, FW, L, col);
  }
}

static void draw_icon(GContext *ctx, Kind k) {
  int cx = 200 - BAR_W / 2, cy = 114;
  graphics_context_set_stroke_color(ctx, GColorWhite);
  graphics_context_set_fill_color(ctx, k == PAST_EX || k == PAST_SET ? GColorBlack : GColorWhite);
  graphics_context_set_stroke_width(ctx, 4);
  if (k == NOW) {
    graphics_draw_line(ctx, GPoint(cx - 8, cy), GPoint(cx - 2, cy + 6));
    graphics_draw_line(ctx, GPoint(cx - 2, cy + 6), GPoint(cx + 8, cy - 7));
  } else if (k == FUTURE_EX) {
    GPathInfo p = {3, (GPoint[]){{cx - 5, cy - 9}, {cx + 8, cy}, {cx - 5, cy + 9}}};
    GPath *g = gpath_create(&p);
    gpath_draw_filled(ctx, g);
    gpath_destroy(g);
  } else if (k == FINISH) {
    graphics_fill_rect(ctx, GRect(cx - 7, cy - 7, 14, 14), 0, GCornerNone);
  } else {
    for (int i = -1; i <= 1; i++) graphics_fill_circle(ctx, GPoint(cx + i * 8, cy), 2);
  }
}

static void update(Layer *layer, GContext *ctx) {
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, 0, 200, 228), 0, GCornerNone);
  graphics_context_set_antialiased(ctx, true);
  int y = FAT_Y + s_slide;
  for (int i = s_cursor - 6, ry; i < s_n; i++) {
    if (i < 0 || i == s_cursor) continue;
    ry = i < s_cursor ? y - (s_cursor - i) * ROW_H : y + FAT_H + (i - s_cursor - 1) * ROW_H;
    if (ry > 228) break;
    // The other lifter, up next, rests too: their clock takes a second line.
    if (s_cursor == s_now && i == s_now + 1 && s_stops[i].kind == NEXT_SET && s_stops[s_now].kind == NOW &&
        s_stops[i].lifter != s_stops[s_now].lifter && rested_by(s_stops[i].lifter) >= 0) {
      int r = rested_by(s_stops[i].lifter);
      char t[24];
      draw_row(ctx, &s_stops[i], ry);
      text(ctx, "rest", G18, X, ry + 24, FW, L, GColorBlack);
      snprintf(t, sizeof t, "%d:%02d", r / 60, r % 60);
      text(ctx, t, G24B, X, ry + 18, FW, R, GColorBlack);
      break;
    }
    if (ry > -ROW_H) draw_row(ctx, &s_stops[i], ry);
  }
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(0, y - 1, 200 - BAR_W, 2), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(0, y + FAT_H - 2, 200 - BAR_W, 2), 0, GCornerNone);
  if (s_asking) draw_asking(ctx, &s_stops[s_cursor], y + 2);
  else if (s_stops[s_cursor].kind == NOW) draw_ready(ctx, &s_stops[s_cursor], y + 2, rested());
  else if (s_stops[s_cursor].kind == PAST_SET) draw_past(ctx, &s_stops[s_cursor], y + 2);
  else draw_stop(ctx, &s_stops[s_cursor], y + 2, true);
  // status
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, 0, 200, STATUS_H - 1), 0, GCornerNone);
  char c[8];
  clock_copy_time_string(c, sizeof c);
  text(ctx, c, G18B, X, -3, 80, L, GColorBlack);
  bool away = s_cursor != s_now && rested() >= 0;
  char rest_text[16];
  snprintf(rest_text, sizeof rest_text, "rest %d:%02d", rested() / 60, rested() % 60);
  text(ctx, away ? rest_text : "128", away ? G18B : G18, X, -3, FW, R, GColorBlack);
  if (!away) {
  graphics_context_set_fill_color(ctx, GColorSunsetOrange);
  GPoint h = GPoint(200 - BAR_W - 6 - 34, 10);
  graphics_fill_circle(ctx, GPoint(h.x - 3, h.y), 3);
  graphics_fill_circle(ctx, GPoint(h.x + 3, h.y), 3);
  GPathInfo hp = {3, (GPoint[]){{h.x - 6, h.y + 2}, {h.x + 6, h.y + 2}, {h.x, h.y + 8}}};
  GPath *hg = gpath_create(&hp);
  gpath_draw_filled(ctx, hg);
  gpath_destroy(hg);
  }
  // sidebar
  Kind k = s_stops[s_cursor].kind;
  GColor bar = k == PAST_EX || k == PAST_SET ? GColorChromeYellow : k == NOW ? GColorIslamicGreen : GColorVividCerulean;
  graphics_context_set_fill_color(ctx, bar);
  graphics_fill_rect(ctx, GRect(200 - BAR_W, 0, BAR_W, 228), 0, GCornerNone);
  if (false) {
    int full = 228 * rested() / REST_LENGTH;
    graphics_context_set_fill_color(ctx, GColorDarkGray);
    graphics_fill_rect(ctx, GRect(200 - BAR_W, 0, BAR_W, 228 - full), 0, GCornerNone);
    if (228 - full > 62) bar = GColorDarkGray;
    graphics_context_set_fill_color(ctx, bar);
  }
  GPathInfo a = {3, (GPoint[]){{200 - BAR_W, 51}, {200 - BAR_W - 10, 62}, {200 - BAR_W, 73}}};
  GPath *ag = gpath_create(&a);
  gpath_draw_filled(ctx, ag);
  gpath_destroy(ag);
  bool same = k == PAST_EX || (k == NEXT_SET && s_stops[s_cursor].ex == s_cur);
  if (s_asking) {
    bool past = k == PAST_SET;
    graphics_context_set_stroke_color(ctx, past ? GColorBlack : GColorWhite);
    graphics_context_set_stroke_width(ctx, 4);
    int cx = 200 - BAR_W / 2;
    graphics_draw_line(ctx, GPoint(cx - 8, 114), GPoint(cx - 2, 120));
    graphics_draw_line(ctx, GPoint(cx - 2, 120), GPoint(cx + 8, 107));
    if (k != FINISH) for (int d = -1; d <= 1; d += 2) {
      int cy = 114 + d * 62;
      graphics_draw_line(ctx, GPoint(cx - 7, cy - d * 4), GPoint(cx, cy + d * 3));
      graphics_draw_line(ctx, GPoint(cx, cy + d * 3), GPoint(cx + 7, cy - d * 4));
    }
    return;
  }
  if (!same) draw_icon(ctx, k == NEXT_SET || k == NOW ? FUTURE_EX : k);
}

static void anim_update(Animation *a, const AnimationProgress p) {
  int from = (int)(intptr_t)animation_get_context(a);
  s_slide = from - from * (int)p / ANIMATION_NORMALIZED_MAX;
  layer_mark_dirty(s_layer);
}
static void anim_done(Animation *a, bool finished, void *ctx) { s_slide = 0; s_anim = NULL; layer_mark_dirty(s_layer); }
static const AnimationImplementation s_impl = {.update = anim_update};
static void slide(int dir) {
  if (s_anim) animation_unschedule(s_anim);
  s_slide = dir * ROW_H * 2;
  s_anim = animation_create();
  animation_set_duration(s_anim, 180);
  animation_set_curve(s_anim, AnimationCurveEaseOut);
  animation_set_implementation(s_anim, &s_impl);
  animation_set_handlers(s_anim, (AnimationHandlers){.stopped = anim_done}, (void *)(intptr_t)s_slide);
  animation_schedule(s_anim);
}
static void to_now(int dir) {
  build();
  s_cursor = s_now;
  if (dir) slide(dir); else layer_mark_dirty(s_layer);
}
static void enter(int reps) {
  Stop *s = &s_stops[s_now];
  s_started = true;
  time_t now = time(NULL);
  int took = (int)(now - s_lifting_since), rest = rested();
  s_log[s_log_n++] = (Entry){s->ex, s->lifter, reps, now, took, rest < 0 ? -1 : rest - took};
  to_now(1);
}

static void ask(int reps) { s_asking = true; s_lifting_since = time(NULL); s_answer = reps; layer_mark_dirty(s_layer); }
static void confirm(void) {
  Stop t = s_stops[s_cursor];
  s_asking = false;
  if (t.kind == FINISH) { vibes_short_pulse(); window_stack_pop_all(true); return; }
  if (t.kind == NOW) {
    if (s_answer == OTHER) { s_sat[t.ex][t.lifter] = true; to_now(0); } else enter(s_answer);
    return;
  }
  if (s_answer == OTHER) {
    for (int j = t.log; j + 1 < s_log_n; j++) s_log[j] = s_log[j + 1];
    s_log_n--;
    s_cur = t.ex;
  } else s_log[t.log].reps = s_answer;
  to_now(0);
}
static void select_click(ClickRecognizerRef r, void *c) {
  if (s_asking) { confirm(); return; }
  if (s_anim) { animation_unschedule(s_anim); }
  Stop s = s_stops[s_cursor];
  switch (s.kind) {
    case NOW: case FINISH: ask(REPS); break;
    case PAST_SET: ask(s_log[s.log].reps); break;
    case PAST_EX: break;
    case NEXT_SET: if (s.ex == s_cur) break;
    // fall through
    case FUTURE_EX: s_cur = s.ex; s_started = true; to_now(0); break;
  }
}
static bool answer_by(int by) {
  if (!s_asking) return false;
  int a = s_answer + by;
  if (s_stops[s_cursor].kind != FINISH && a >= 0 && a <= OTHER) s_answer = a;
  layer_mark_dirty(s_layer);
  return true;
}
static void up(ClickRecognizerRef r, void *c) { if (!answer_by(1) && s_cursor > 0) { s_cursor--; slide(-1); } }
static void down(ClickRecognizerRef r, void *c) { if (!answer_by(-1) && s_cursor + 1 < s_n) { s_cursor++; slide(1); } }
static bool heading(int i) { Kind k = s_stops[i].kind; return k == PAST_EX || k == FUTURE_EX || k == FINISH || k == NOW; }
static void jump(int dir) {
  if (s_asking) return;
  int i = s_cursor + dir;
  while (i > 0 && i < s_n - 1 && !heading(i)) i += dir;
  if (i < 0 || i >= s_n) return;
  s_cursor = i; slide(dir); vibes_cancel();
}
static void up_long(ClickRecognizerRef r, void *c) { jump(-1); }
static void down_long(ClickRecognizerRef r, void *c) { jump(1); }
static void back(ClickRecognizerRef r, void *c) {
  if (s_asking) { s_asking = false; layer_mark_dirty(s_layer); return; }
  if (s_cursor != s_now) to_now(s_cursor > s_now ? -1 : 1); else window_stack_pop_all(true);
}
static void clicks(void *c) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click);
  window_single_click_subscribe(BUTTON_ID_UP, up);
  window_long_click_subscribe(BUTTON_ID_UP, 400, up_long, NULL);
  window_long_click_subscribe(BUTTON_ID_DOWN, 400, down_long, NULL);
  window_single_click_subscribe(BUTTON_ID_DOWN, down);
  window_single_click_subscribe(BUTTON_ID_BACK, back);
}
static void tick(struct tm *t, TimeUnits u) { layer_mark_dirty(s_layer); }
int main(void) {
  s_window = window_create();
  s_layer = layer_create(GRect(0, 0, 200, 228));
  layer_set_update_proc(s_layer, update);
  layer_add_child(window_get_root_layer(s_window), s_layer);
  window_set_click_config_provider(s_window, clicks);
  build();
  s_cursor = s_now;
  window_stack_push(s_window, true);
  tick_timer_service_subscribe(SECOND_UNIT, tick);
  app_event_loop();
  layer_destroy(s_layer);
  window_destroy(s_window);
}
