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

typedef struct { uint8_t ex, lifter, reps; time_t at; } Entry;
static Entry s_log[EXERCISES * LIFTERS * SETS];
static int s_log_n;
static bool s_sat[EXERCISES][LIFTERS];
static int s_cur;
static bool s_started;
static bool s_finished;

typedef enum { PAST_EX, PAST_SET, NOW, NEXT_SET, FUTURE_EX, FINISH } Kind;
typedef struct { Kind kind; int ex, lifter, set, log; } Stop;
static Stop s_stops[24];
static int s_n, s_now, s_cursor;
static int s_open_ex = -1;  // a past exercise shown set by set
static int s_slide;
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
static void add_sets(int ex) {
  int seen[2] = {0, 0};
  for (int i = 0; i < s_log_n; i++)
    if (s_log[i].ex == ex) add(PAST_SET, ex, s_log[i].lifter, seen[s_log[i].lifter]++, i);
}
static void build(void) {
  s_n = 0;
  if (!ex_left(s_cur))
    for (int e = 0; e < EXERCISES; e++) if (ex_left(e)) { s_cur = e; break; }
  bool any = ex_left(s_cur);
  bool shown[EXERCISES] = {false};
  for (int i = 0; i < s_log_n; i++) {
    int e = s_log[i].ex;
    if (shown[e] || ex_left(e)) continue;
    shown[e] = true;
    if (e == s_open_ex) add_sets(e); else add(PAST_EX, e, 0, 0, 0);
  }
  if (any) {
    add_sets(s_cur);
    int l = turn(s_cur, -1);
    s_now = s_n;
    add(NOW, s_cur, l, count(s_cur, l), 0);
    int l2 = turn(s_cur, l);
    if (l2 >= 0) add(NEXT_SET, s_cur, l2, count(s_cur, l2) + (l2 == l), 0);
    for (int e = 0; e < EXERCISES; e++) if (e != s_cur && ex_left(e)) add(FUTURE_EX, e, 0, 0, 0);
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
          time_t last = 0;
          for (int i = 0; i < s_log_n; i++) if (s_log[i].lifter == s->lifter) last = s_log[i].at;
          if (last) {
            int secs = (int)(time(NULL) - last);
            snprintf(c, sizeof c, "rest %d:%02d", secs / 60, secs % 60);
            text(ctx, c, G18B, X, y + 96, FW - 4, R, GColorBlack);
          }
        } else text(ctx, "up next", G18B, X, y + 96, FW, R, GColorBlack);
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
  int y = STATUS_H + s_slide;
  if (s_slide > 0 && s_cursor + 1 < s_n) {}
  if (s_cursor > 0 && s_slide > 0) draw_stop(ctx, &s_stops[s_cursor - 1], y - FAT_H, true);
  draw_stop(ctx, &s_stops[s_cursor], y, true);
  if (s_cursor + 1 < s_n) {
    graphics_context_set_fill_color(ctx, GColorLightGray);
    graphics_fill_rect(ctx, GRect(X, y + FAT_H - 3, 200 - BAR_W - 2 * X, 2), 0, GCornerNone);
    draw_stop(ctx, &s_stops[s_cursor + 1], y + FAT_H, false);
  }
  // status
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, 0, 200, STATUS_H - 1), 0, GCornerNone);
  char c[8];
  clock_copy_time_string(c, sizeof c);
  text(ctx, c, G18B, X, -3, 80, L, GColorBlack);
  text(ctx, "128", G18, X, -3, FW, R, GColorBlack);
  graphics_context_set_fill_color(ctx, GColorSunsetOrange);
  GPoint h = GPoint(200 - BAR_W - 6 - 34, 10);
  graphics_fill_circle(ctx, GPoint(h.x - 3, h.y), 3);
  graphics_fill_circle(ctx, GPoint(h.x + 3, h.y), 3);
  GPathInfo hp = {3, (GPoint[]){{h.x - 6, h.y + 2}, {h.x + 6, h.y + 2}, {h.x, h.y + 8}}};
  GPath *hg = gpath_create(&hp);
  gpath_draw_filled(ctx, hg);
  gpath_destroy(hg);
  // sidebar
  Kind k = s_stops[s_cursor].kind;
  GColor bar = k == PAST_EX || k == PAST_SET ? GColorChromeYellow : k == NOW ? GColorIslamicGreen : GColorVividCerulean;
  graphics_context_set_fill_color(ctx, bar);
  graphics_fill_rect(ctx, GRect(200 - BAR_W, 0, BAR_W, 228), 0, GCornerNone);
  GPathInfo a = {3, (GPoint[]){{200 - BAR_W, 25}, {200 - BAR_W - 10, 36}, {200 - BAR_W, 47}}};
  GPath *ag = gpath_create(&a);
  gpath_draw_filled(ctx, ag);
  gpath_destroy(ag);
  draw_icon(ctx, k);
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
  s_slide = dir * FAT_H;
  s_anim = animation_create();
  animation_set_duration(s_anim, 180);
  animation_set_curve(s_anim, AnimationCurveEaseOut);
  animation_set_implementation(s_anim, &s_impl);
  animation_set_handlers(s_anim, (AnimationHandlers){.stopped = anim_done}, (void *)(intptr_t)s_slide);
  animation_schedule(s_anim);
}
static void to_now(int dir) {
  s_open_ex = -1;
  build();
  s_cursor = s_now;
  if (dir) slide(dir); else layer_mark_dirty(s_layer);
}
static void enter(int reps) {
  Stop *s = &s_stops[s_now];
  s_started = true;
  s_log[s_log_n++] = (Entry){s->ex, s->lifter, reps, time(NULL)};
  to_now(1);
}

// Action menus
static Stop s_target;
static void act_reps(ActionMenu *m, const ActionMenuItem *i, void *c) {
  int reps = (int)(intptr_t)action_menu_item_get_action_data(i);
  if (s_target.kind == NOW) enter(reps);
  else { s_log[s_target.log].reps = reps; to_now(0); }
}
static void act_take_back(ActionMenu *m, const ActionMenuItem *i, void *c) {
  for (int j = s_target.log; j + 1 < s_log_n; j++) s_log[j] = s_log[j + 1];
  s_log_n--;
  s_cur = s_target.ex;
  to_now(0);
}
static void act_sit(ActionMenu *m, const ActionMenuItem *i, void *c) { s_sat[s_target.ex][s_target.lifter] = true; to_now(0); }
static void act_closed(ActionMenu *m, const ActionMenuItem *i, void *c) {
  action_menu_hierarchy_destroy(action_menu_get_root_level(m), NULL, NULL);
}
static void open_menu(void) {
  static const char *DIGITS[] = {"0", "1", "2", "3", "4", "5"};
  static char sits[24];
  s_target = s_stops[s_cursor];
  bool past = s_target.kind == PAST_SET;
  ActionMenuLevel *root = action_menu_level_create(2);
  ActionMenuLevel *reps = action_menu_level_create(6);
  action_menu_level_set_display_mode(reps, ActionMenuLevelDisplayModeThin);
  for (int r = past ? REPS : REPS - 1; r >= 0; r--)
    action_menu_level_add_action(reps, DIGITS[r], act_reps, (void *)(intptr_t)r);
  action_menu_level_add_child(root, reps, past ? "Change reps" : "Fewer reps");
  if (past) action_menu_level_add_action(root, "Take back", act_take_back, NULL);
  else {
    snprintf(sits, sizeof sits, "%s sits out", NAMES[s_target.lifter]);
    action_menu_level_add_action(root, sits, act_sit, NULL);
  }
  ActionMenuConfig cfg = {.root_level = root, .did_close = act_closed,
    .colors = {.background = past ? GColorChromeYellow : GColorIslamicGreen, .foreground = past ? GColorBlack : GColorWhite},
    .align = ActionMenuAlignCenter};
  action_menu_open(&cfg);
}

static void select_click(ClickRecognizerRef r, void *c) {
  Stop s = s_stops[s_cursor];
  switch (s.kind) {
    case NOW: enter(REPS); break;
    case PAST_SET: open_menu(); break;
    case PAST_EX: {
      s_open_ex = s.ex;
      build();
      layer_mark_dirty(s_layer);
      break;
    }
    case FUTURE_EX: s_cur = s.ex; s_started = true; to_now(0); break;
    case NEXT_SET: to_now(-1); break;
    case FINISH: vibes_short_pulse(); s_finished = true; window_stack_pop_all(true); break;
  }
}
static void select_long(ClickRecognizerRef r, void *c) {
  if (s_stops[s_cursor].kind == NOW || s_stops[s_cursor].kind == PAST_SET) open_menu();
}
static void up(ClickRecognizerRef r, void *c) { if (s_cursor > 0) { s_cursor--; slide(-1); } }
static void down(ClickRecognizerRef r, void *c) { if (s_cursor + 1 < s_n) { s_cursor++; slide(1); } }
static void back(ClickRecognizerRef r, void *c) {
  if (s_cursor != s_now) to_now(s_cursor > s_now ? -1 : 1); else window_stack_pop_all(true);
}
static void clicks(void *c) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click);
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, select_long, NULL);
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 200, up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 200, down);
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
