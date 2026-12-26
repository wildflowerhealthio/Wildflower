// Throwaway sketch: a workout as a log that unfolds. Sample data, nothing kept.
#include <pebble.h>
#define SETS 3
#define REPS 5
#define EXES 3
#define BAR_W 28
#define TOP_H 25
#define ROW 25
#define OPT 30
#define X 7
#define CW (200 - BAR_W)
#define W (CW - 2 * X)
#define REST_LENGTH 180
#ifndef PLAN_MS
#define PLAN_MS 5000
#endif
#ifndef HEAD_START
#define HEAD_START 0
#endif
static const char *NAME[2] = {"Ruth", "Chloe"};
static const char *EX[EXES] = {"Squat", "Bench Press", "Bent Over Row"};
static const int LOAD[EXES][2] = {{95, 105}, {65, 75}, {75, 85}};
static const char *PLATES[EXES][2] = {{"25 a side", "25+5 a side"}, {"10 a side", "10+5 a side"}, {"10+5 a side", "10+10 a side"}};

typedef enum { L_PLAN, L_WEARER, L_EX, L_SET, L_OUT, L_FINISHED } LogKind;
typedef struct { LogKind kind; int8_t ex, who, reps, set; time_t at; int took, rest; } Line;
static Line s_log[64];
static int s_log_n;
// What the end of the log asks. Everything it offers is on the log under it.
typedef enum { N_WAIT, N_PLAN, N_WEARER, N_EXERCISE, N_SET, N_LIFTING, N_ALL_DONE, N_SURE, N_SENDING, N_SENT, N_REPLACE } Node;
static Node s_node = N_WAIT;
typedef enum { O_START, O_WEARER, O_EX, O_LIFTER, O_FINISH, O_KEEP, O_NEW_PLAN, O_TAKE_NEW, O_NONE } OptKind;
typedef struct { OptKind kind; int8_t arg; } Opt;
static Opt s_opts[10];
static int s_opt_n;
// The option chosen from, or below 0 the lines back from the end of the log.
static int s_cur;
static int s_ex = -1, s_leader, s_who, s_reps;
static bool s_out[EXES][2], s_editing, s_new_plan;
static time_t s_lift_at, s_guard_until;
static Window *s_window;
static Layer *s_layer;
static Animation *s_anim;
static bool s_moving;

static int done(int ex, int who) {
  int n = 0;
  for (int i = 0; i < s_log_n; i++) n += s_log[i].kind == L_SET && s_log[i].ex == ex && s_log[i].who == who;
  return n;
}
static bool left(int ex, int who) { return !s_out[ex][who] && done(ex, who) < SETS; }
static bool ex_left(int ex) { return left(ex, 0) || left(ex, 1); }
static int rested(int who) {
  for (int i = s_log_n - 1; i >= 0; i--)
    if (s_log[i].kind == L_SET && s_log[i].who == who) return (int)(time(NULL) - s_log[i].at) + HEAD_START * (s_log_n - i);
  return -1;
}
static void line(Line l) { l.at = time(NULL); if (s_log_n < 64) s_log[s_log_n++] = l; }
static void opt(OptKind k, int arg) { s_opts[s_opt_n++] = (Opt){k, arg}; }

static void unfold(Node node) {
  s_node = node;
  s_cur = 0;
  s_opt_n = 0;
  switch (node) {
    case N_PLAN: opt(O_START, 0); break;
    case N_WEARER: opt(O_WEARER, 0); opt(O_WEARER, 1); break;
    case N_SET: {
      int a = done(s_ex, 0), b = done(s_ex, 1);
      int next = !left(s_ex, 0) ? 1 : !left(s_ex, 1) ? 0 : a == b ? s_leader : a < b ? 0 : 1;
      opt(O_LIFTER, next);
      if (left(s_ex, 1 - next)) opt(O_LIFTER, 1 - next);
    }  // fall through
    case N_EXERCISE:
      for (int e = 0; e < EXES; e++) if (e != s_ex && ex_left(e)) opt(O_EX, e);
      if (s_ex >= 0) opt(O_FINISH, 0);
      if (s_new_plan) opt(O_NEW_PLAN, 0);
      break;
    case N_ALL_DONE: opt(O_FINISH, 0); s_guard_until = time(NULL) + 1; break;
    case N_SURE: opt(O_KEEP, 0); opt(O_FINISH, 0); break;
    case N_REPLACE: opt(O_KEEP, 0); opt(O_TAKE_NEW, 0); break;
    default: break;
  }
}
static void unfold_workout(void) {
  if (s_ex >= 0 && ex_left(s_ex)) { unfold(N_SET); return; }
  for (int e = 0; e < EXES; e++) if (ex_left(e)) { unfold(N_EXERCISE); return; }
  unfold(N_ALL_DONE);
}

// ---- drawing
#define G14 FONT_KEY_GOTHIC_14
#define G18 FONT_KEY_GOTHIC_18
#define G18B FONT_KEY_GOTHIC_18_BOLD
#define G24 FONT_KEY_GOTHIC_24
#define G24B FONT_KEY_GOTHIC_24_BOLD
#define LEFT GTextAlignmentLeft
#define RIGHT GTextAlignmentRight
static void text(GContext *c, const char *t, const char *font, int x, int y, int w, int h, GTextAlignment a, GColor col) {
  graphics_context_set_text_color(c, col);
  graphics_draw_text(c, t, fonts_get_system_font(font), GRect(x, y, w, h), GTextOverflowModeTrailingEllipsis, a, NULL);
}
static void fill(GContext *c, GRect r, GColor col) { graphics_context_set_fill_color(c, col); graphics_fill_rect(c, r, 0, GCornerNone); }
static void clock_text(char *b, size_t n, int s) { snprintf(b, n, "%d:%02d", s / 60, s % 60); }
#define GREEN GColorIslamicGreen
#define GREY GColorDarkGray

static int log_ex(int i) { for (; i >= 0; i--) if (s_log[i].kind == L_EX) return s_log[i].ex; return -1; }
static bool past(void) { return s_cur < 0; }
static int focus_line(void) { return s_log_n + s_cur; }

#define PLAN_EX_H 48
#define PLAN_H (EXES * PLAN_EX_H)
static int line_h(int i) {
  if (past() && i == focus_line() && s_log[i].kind == L_PLAN) return ROW + PLAN_H;
  if (past() && i == focus_line() && s_log[i].kind == L_SET) return s_editing ? 92 : 78;
  return ROW;
}
// Every exercise of the plan with what each lifter has there.
static void draw_plan(GContext *c, int y) {
  char b[24];
  for (int e = 0; e < EXES; e++, y += PLAN_EX_H) {
    text(c, EX[e], G24B, X, y - 4, W, 30, LEFT, GColorBlack);
    snprintf(b, sizeof b, "%dx%d", SETS, REPS);
    text(c, b, G24, X, y - 4, W, 30, RIGHT, GColorBlack);
    snprintf(b, sizeof b, "%s %d", NAME[0], LOAD[e][0]);
    text(c, b, G18, X, y + 21, W, 24, LEFT, GColorBlack);
    snprintf(b, sizeof b, "%s %d lb", NAME[1], LOAD[e][1]);
    text(c, b, G18, X, y + 21, W, 24, RIGHT, GColorBlack);
  }
}
static void draw_line(GContext *c, int i, int y) {
  const Line *l = &s_log[i];
  char b[32], t[12];
  bool focus = past() && i == focus_line();
  struct tm *tm = localtime(&l->at);
  strftime(t, sizeof t, "%H:%M", tm);
  if (l->kind == L_EX) {
    fill(c, GRect(0, y, CW, ROW), GColorLightGray);
    text(c, EX[l->ex], G18B, X, y - 1, W, ROW, LEFT, GColorBlack);
    return;
  }
  if (l->kind == L_SET && focus) {
    text(c, NAME[l->who], G24B, X, y - 4, W, 30, LEFT, GColorBlack);
    snprintf(b, sizeof b, "set %d", l->set);
    text(c, b, G24, X, y - 4, W, 30, RIGHT, GColorBlack);
    if (s_editing && s_reps < 0) snprintf(b, sizeof b, "take back"); else snprintf(b, sizeof b, "%d of %d reps", s_editing ? s_reps : l->reps, REPS);
    text(c, b, s_editing ? FONT_KEY_GOTHIC_28_BOLD : G24B, X, y + 20, W, 34, LEFT, !s_editing && l->reps < REPS ? GColorDarkCandyAppleRed : GColorBlack);
    if (l->took >= 5) { clock_text(t, sizeof t, l->took); snprintf(b, sizeof b, "took %s", t); } else snprintf(b, sizeof b, "not timed");
    text(c, b, G18, X, y + (s_editing ? 62 : 50), W, 24, LEFT, GColorBlack);
    if (l->rest >= 0) { clock_text(t, sizeof t, l->rest); snprintf(b, sizeof b, "rest %s", t); text(c, b, G18, X, y + (s_editing ? 62 : 50), W, 24, RIGHT, GColorBlack); }
    return;
  }
  switch (l->kind) {
    case L_PLAN: text(c, "Plan from phone", G18, X, y - 1, W, ROW, LEFT, GREY); text(c, t, G18, X, y - 1, W, ROW, RIGHT, GREY); if (focus) draw_plan(c, y + ROW); break;
    case L_WEARER: snprintf(b, sizeof b, "%s wears the watch", NAME[l->who]); text(c, b, G18, X, y - 1, W, ROW, LEFT, GREY); break;
    case L_FINISHED: text(c, "Finished", G18B, X, y - 1, W, ROW, LEFT, GColorBlack); text(c, t, G18, X, y - 1, W, ROW, RIGHT, GREY); break;
    case L_OUT: snprintf(b, sizeof b, "%s sat out", NAME[l->who]); text(c, b, G18, X, y - 1, W, ROW, LEFT, GREY); break;
    default:
      text(c, NAME[l->who], G18B, X, y - 1, 60, ROW, LEFT, GREY);
      snprintf(b, sizeof b, "%d of %d", l->reps, REPS);
      text(c, b, l->reps < REPS ? G18B : G18, X, y - 1, W, ROW, RIGHT, l->reps < REPS ? GColorDarkCandyAppleRed : GREY);
  }
}

static const char *title(void) {
  switch (s_node) {
    case N_WEARER: return "Who has the watch on?";
    case N_EXERCISE: return s_ex < 0 ? "Start with" : "Next exercise";
    case N_SET: return done(s_ex, 0) + done(s_ex, 1) == 0 && left(s_ex, 0) && left(s_ex, 1) ? "Who goes first?" : NULL;
    case N_ALL_DONE: return "Every set is done";
    case N_SURE: return "Finish with sets left?";
    case N_REPLACE: return "Drop this workout?";
    default: return NULL;
  }
}
static int title_h(void) { return s_node == N_PLAN ? PLAN_H : title() ? 24 : 0; }
static int opt_h(int i) {
  if (s_opts[i].kind == O_LIFTER && s_cur == i) return 96;
  if (s_opts[i].kind == O_LIFTER) return 28;
  if (s_opts[i].kind == O_EX && s_node == N_EXERCISE) return 49;
  return s_node == N_SET || s_node == N_PLAN ? 28 : OPT;
}
// h is its height now, on the way between its row and its card.
static void draw_opt(GContext *c, int i, int y, int h) {
  Opt o = s_opts[i];
  bool on = s_cur == i;
  char b[32], t[12];
  GColor fg = GColorBlack;
  int ty = y + (h - 30) / 2 - 1;
  switch (o.kind) {
    case O_START: text(c, "Start", G24B, X, ty, W, 30, LEFT, fg); return;
    case O_WEARER: text(c, NAME[o.arg], G24B, X, ty, W, 30, LEFT, fg); return;
    case O_LIFTER: {
      int who = o.arg, r = rested(who);
      if (h < 62) {
        text(c, NAME[who], G18B, X, y + 1, 60, ROW, LEFT, GColorBlack);
        if (r < 0) snprintf(b, sizeof b, "%d lb x %d", LOAD[s_ex][who], REPS);
        else { clock_text(t, sizeof t, r); snprintf(b, sizeof b, "%s %s", r >= REST_LENGTH ? "rested" : "resting", t); }
        text(c, b, r < 0 ? G18 : G18B, X, y + 1, W, ROW, RIGHT, GColorBlack);
        return;
      }
      text(c, NAME[who], G24B, X, y - 2, W, 30, LEFT, fg);
      if (r >= 0) { clock_text(t, sizeof t, r); text(c, t, FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, X, y + 1, W, 32, RIGHT, fg); text(c, r >= REST_LENGTH ? "rested" : "rest", G18, X, y + 5, W - (r >= 600 ? 80 : 62), 24, RIGHT, fg); }
      snprintf(b, sizeof b, "%d lb x %d", LOAD[s_ex][who], REPS);
      text(c, b, FONT_KEY_BITHAM_30_BLACK, X, y + 28, CW - X, 36, LEFT, fg);
      text(c, PLATES[s_ex][who], G18, X, y + 67, W, 24, LEFT, fg);
      snprintf(b, sizeof b, "%d of %d", done(s_ex, who) + 1, SETS);
      text(c, b, G18, X, y + 67, W, 24, RIGHT, fg);
      return;
    }
    case O_EX:
      if (s_node == N_SET) {
        snprintf(b, sizeof b, "%s", EX[o.arg]);
        text(c, "switch to", G18, X, y + 1, 60, ROW, LEFT, on ? GColorBlack : GREY);
        text(c, b, G18B, X + 58, y + 1, W - 58, ROW, RIGHT, fg);
        return;
      }
      text(c, EX[o.arg], G24B, X, y - 2, W, 30, LEFT, fg);
      snprintf(b, sizeof b, "%s %d", NAME[0], LOAD[o.arg][0]);
      text(c, b, G18, X, y + 23, W, 24, LEFT, fg);
      snprintf(b, sizeof b, "%s %d lb", NAME[1], LOAD[o.arg][1]);
      text(c, b, G18, X, y + 23, W, 24, RIGHT, fg);
      return;
    case O_FINISH: text(c, s_node == N_SET || s_node == N_EXERCISE ? "Finish early" : "Finish", s_node == N_SET ? G18B : G24B, X, s_node == N_SET ? y + 1 : ty, W, 30, LEFT, fg); return;
    case O_KEEP: text(c, "Keep lifting", G24B, X, ty, W, 30, LEFT, fg); return;
    case O_NEW_PLAN: text(c, "New plan arrived", s_node == N_SET ? G18B : G24B, X, s_node == N_SET ? y + 1 : ty, W, 30, LEFT, GColorCobaltBlue); return;
    case O_TAKE_NEW: text(c, "Take the new plan", G24B, X, ty, W, 30, LEFT, fg); return;
    default: return;
  }
}
// The set under way.
#define LIFT_H 116
static void draw_lifting(GContext *c, int y) {
  char b[24];
  fill(c, GRect(0, y, CW, LIFT_H), GREEN);
  text(c, NAME[s_who], G24B, X, y - 2, W, 30, LEFT, GColorWhite);
  snprintf(b, sizeof b, "%d lb", LOAD[s_ex][s_who]);
  text(c, b, G24, X, y - 2, W, 30, RIGHT, GColorWhite);
  if (s_reps < 0) text(c, "sit out", FONT_KEY_BITHAM_30_BLACK, X, y + 32, W, 40, LEFT, GColorWhite);
  else {
    snprintf(b, sizeof b, "%d", s_reps);
    text(c, b, FONT_KEY_BITHAM_42_BOLD, X, y + 24, 60, 48, LEFT, GColorWhite);
    snprintf(b, sizeof b, "of %d reps", REPS);
    text(c, b, G24B, X + (s_reps > 9 ? 60 : 34), y + 38, W, 30, LEFT, GColorWhite);
  }
  clock_text(b, sizeof b, (int)(time(NULL) - s_lift_at));
  text(c, b, FONT_KEY_LECO_32_BOLD_NUMBERS, X, y + 74, W, 38, LEFT, GColorWhite);
}
static void draw_other_rest(GContext *c, int y) {
  int o = 1 - s_who, r = rested(o);
  char b[24], t[12];
  text(c, NAME[o], G18B, X, y + 1, 60, ROW, LEFT, GColorBlack);
  if (!left(s_ex, o)) snprintf(b, sizeof b, "done here");
  else if (r < 0) snprintf(b, sizeof b, "next, %d lb", LOAD[s_ex][o]);
  else { clock_text(t, sizeof t, r); snprintf(b, sizeof b, "%s %s", r >= REST_LENGTH ? "rested" : "resting", t); }
  text(c, b, G18B, X, y + 1, W, ROW, RIGHT, GColorBlack);
}
static void draw_message(GContext *c, int y) {
  if (s_node == N_WAIT) {
    text(c, "Waiting for today's plan", G24B, X, y, W, 60, LEFT, GColorBlack);
    text(c, "Send it from WatchLifts on the phone.", G18, X, y + 58, W, 60, LEFT, GREY);
    int n = time(NULL) % 3;
    for (int i = 0; i < 3; i++) { graphics_context_set_fill_color(c, i == n ? GREEN : GColorLightGray); graphics_fill_circle(c, GPoint(X + 6 + 16 * i, y + 114), 4); }
    return;
  }
  for (int w = 0; w < 2; w++) {
    text(c, NAME[w], G24B, X, y + 26 * w, W, 30, LEFT, GColorBlack);
    text(c, s_node == N_SENT ? "on the phone" : "sending", G24, X, y + 26 * w, W, 30, RIGHT, s_node == N_SENT ? GREEN : GREY);
  }
  text(c, s_node == N_SENT ? "Save them to your records from WatchLifts on the phone." : "Kept here until the phone has them.", G18, X, y + 60, W, 66, LEFT, GREY);
}
static int node_h(void) {
  if (s_node == N_LIFTING) return LIFT_H + 28;
  if (s_node == N_WAIT || s_node == N_SENDING || s_node == N_SENT) return 130;
  int h = title_h();
  for (int i = 0; i < s_opt_n; i++) h += opt_h(i);
  return h;
}
static void icon(GContext *c, int y) {
  int x = CW + BAR_W / 2;
  graphics_context_set_fill_color(c, past() ? GColorBlack : GColorWhite);
  graphics_context_set_stroke_color(c, past() ? GColorBlack : GColorWhite);
  graphics_context_set_stroke_width(c, 3);
  if (past() && !s_editing) { if (s_log[focus_line()].kind == L_SET || s_log[focus_line()].kind == L_WEARER) for (int i = -1; i < 2; i++) graphics_fill_circle(c, GPoint(x + 7 * i, y), 2); return; }
  if (s_node == N_WAIT || s_node == N_SENDING || s_node == N_SENT) return;
  if (!past() && s_opt_n && (s_opts[s_cur].kind == O_LIFTER || s_opts[s_cur].kind == O_START)) { for (int i = 0; i < 9; i++) graphics_fill_rect(c, GRect(x - 5 + i, y - 8 + i, 1, 17 - 2 * i), 0, GCornerNone); return; }
  graphics_draw_line(c, GPoint(x - 6, y), GPoint(x - 2, y + 5));
  graphics_draw_line(c, GPoint(x - 2, y + 5), GPoint(x + 6, y - 5));
}
static void chevron(GContext *c, int y, int d) {
  int x = CW + BAR_W / 2;
  graphics_context_set_stroke_color(c, past() ? GColorBlack : GColorWhite);
  graphics_context_set_stroke_width(c, 3);
  graphics_draw_line(c, GPoint(x - 6, y + 3 * d), GPoint(x, y - 3 * d));
  graphics_draw_line(c, GPoint(x, y - 3 * d), GPoint(x + 6, y + 3 * d));
}
// Where everything is: the height of each line of the log, then of the title
// and of each option (or of the one block a node without options is), and how
// far down the log's top is drawn.
#define ITEMS 80
typedef struct { int n, offset, hl_top, hl_h, h[ITEMS]; } Layout;
static Layout s_shown, s_from, s_to;
static int focus_item(void) { return past() ? focus_line() : s_opt_n ? s_log_n + 1 + s_cur : s_log_n; }
static void lay_out(Layout *l) {
  l->n = 0;
  for (int i = 0; i < s_log_n; i++) l->h[l->n++] = line_h(i);
  int node_top = 0;
  for (int i = 0; i < l->n; i++) node_top += l->h[i];
  if (s_opt_n) { l->h[l->n++] = title_h(); for (int i = 0; i < s_opt_n; i++) l->h[l->n++] = opt_h(i); }
  else l->h[l->n++] = node_h();
  int f = focus_item(), top = 0;
  for (int i = 0; i < f; i++) top += l->h[i];
  int above = s_node == N_SET || s_node == N_LIFTING ? 2 : s_opt_n > 2 ? 1 : 2;
  int view_top = TOP_H + 2;
  int offset = past() ? view_top + ROW * 2 - top : view_top + ROW * above - node_top;
  if (past() && offset > view_top) offset = view_top;
  if (!past() && s_log_n < above) offset = view_top;
  int spare = top + l->h[f] + offset - (228 - (!past() && s_cur + 1 < s_opt_n ? 28 : 0));
  if (spare > 0) offset -= spare;
  l->offset = offset;
  l->hl_top = top + offset;
  l->hl_h = l->h[f];
}
static void update(Layer *layer, GContext *c) {
  if (!s_moving) lay_out(&s_shown);
  const Layout *l = &s_shown;
  fill(c, GRect(0, 0, 200, 228), GColorWhite);
  GColor hl = s_editing ? GColorChromeYellow : past() ? GColorPastelYellow : s_opt_n ? GColorMintGreen : GColorWhite;
  int y = l->offset;
  for (int i = 0; i < l->n; i++) {
    int h = l->h[i];
    if (y > -h && y < 228) {
      // Over what the item above has not room for while it shrinks or grows.
      fill(c, GRect(0, y, CW, 228 - y), GColorWhite);
      int from = l->hl_top > y ? l->hl_top : y, to = l->hl_top + l->hl_h < y + h ? l->hl_top + l->hl_h : y + h;
      if (to > from) fill(c, GRect(0, from, CW, to - from), hl);
      if (i < s_log_n) draw_line(c, i, y);
      else if (s_node == N_LIFTING) { draw_lifting(c, y); draw_other_rest(c, y + LIFT_H); }
      else if (!s_opt_n) draw_message(c, y);
      else if (i == s_log_n) { if (s_node == N_PLAN) draw_plan(c, y); if (title()) text(c, title(), G18B, X, y - 1, CW - X, 24, LEFT, GColorBlack); }
      else {
        int o = i - s_log_n - 1;
        draw_opt(c, o, y, h);
        if (o != s_cur && o - 1 != s_cur) fill(c, GRect(X, y, W, 1), GColorLightGray);
      }
    }
    y += h;
  }
  if (y < 228) fill(c, GRect(0, y, CW, 228 - y), GColorWhite);
  int focus_y = l->hl_top + (!past() && s_node == N_LIFTING ? LIFT_H : l->hl_h) / 2;
  // The exercise stays in sight over its sets.
  int ex = past() ? log_ex(focus_line()) : s_node == N_SET || s_node == N_LIFTING ? s_ex : -1;
  if (ex >= 0) {
    int hy = l->offset, heading = -1;
    for (int i = 0; i < s_log_n; i++) { if (s_log[i].kind == L_EX && s_log[i].ex == ex && i <= (past() ? focus_line() : s_log_n)) heading = hy; hy += l->h[i]; }
    if (heading < TOP_H) { fill(c, GRect(0, TOP_H, CW, ROW), GColorLightGray); text(c, EX[ex], G18B, X, TOP_H - 1, W, ROW, LEFT, GColorBlack); }
  }
  // The top line.
  fill(c, GRect(0, 0, CW, TOP_H), GColorWhite);
  char b[16];
  time_t now = time(NULL);
  strftime(b, sizeof b, "%H:%M", localtime(&now));
  text(c, b, G24B, X, -5, W, 30, LEFT, GColorBlack);
  text(c, "112", G24B, X, -5, W, 30, RIGHT, GColorBlack);
  graphics_context_set_fill_color(c, GColorRed);
  graphics_fill_circle(c, GPoint(CW - 50, 10), 4); graphics_fill_circle(c, GPoint(CW - 43, 10), 4);
  for (int r = 0; r < 8; r++) graphics_fill_rect(c, GRect(CW - 54 + r, 12 + r, 16 - 2 * r, 1), 0, GCornerNone);
  // The side bar: yellow back in the log, green at its end.
  bool idle = !past() && !s_opt_n && s_node != N_LIFTING;
  fill(c, GRect(CW, 0, BAR_W, 228), past() ? GColorChromeYellow : idle ? GColorLightGray : GREEN);
  icon(c, focus_y);
  if (s_node == N_LIFTING || s_editing) { chevron(c, 14, 1); chevron(c, 214, -1); }
  else {
    if (s_log_n + s_cur > 0) chevron(c, 14, 1);
    if (past() || s_cur + 1 < s_opt_n) chevron(c, 214, -1);
  }
}

// ---- pressing
// Sizes, places and the highlight all go from where they are on the screen now
// to where they belong in about 115 ms, a little past it, then back. The watch's
// own lists have the highlight on the next row after 100 ms and settle it after
// (PebbleOS menu_layer.c); 7 frames is their time on a round watch.
#define MOVE_MS (7 * 33)
#define PAST_BY 4
static int between(int a, int b, int p) { return a + (b - a) * p / 1024; }
static int sign(int n) { return (n > 0) - (n < 0); }
static void on_move(Animation *a, const AnimationProgress progress) {
  int t = (int)(progress * 16 / (ANIMATION_NORMALIZED_MAX / 64));
  int left = t < 512 ? 1024 - 2 * t : 0, p = 1024 - left * left / 1024;
  int over = t < 512 ? PAST_BY * p / 1024 : PAST_BY * (1024 - t) / 512;
  int scrolls = over * sign(s_to.offset - s_from.offset);
  s_shown.n = s_to.n;
  for (int i = 0; i < s_to.n; i++) s_shown.h[i] = between(s_from.h[i], s_to.h[i], p);
  s_shown.offset = between(s_from.offset, s_to.offset, p) + scrolls;
  s_shown.hl_top = between(s_from.hl_top, s_to.hl_top, p) + (scrolls ? scrolls : over * sign(s_to.hl_top - s_from.hl_top));
  s_shown.hl_h = between(s_from.hl_h, s_to.hl_h, p);
  layer_mark_dirty(s_layer);
}
static void move_end(Animation *a, bool finished, void *x) { if (a == s_anim) { s_anim = NULL; s_moving = false; } layer_mark_dirty(s_layer); }
static const AnimationImplementation MOVE = {.update = on_move};
static void stop_moving(void) {
  Animation *old = s_anim;
  s_anim = NULL;
  s_moving = false;
  if (old) animation_unschedule(old);
}
// 40: something new is under the log, and rises to its place.
static void slide(int how) {
  // A press while it still moves goes on from where it was going, so a run of
  // them never lags behind the thumb.
  if (s_moving) s_shown = s_to;
  stop_moving();
  lay_out(&s_to);
  s_from = s_shown;
  if (how == 40 || s_from.n != s_to.n) { s_from = s_to; s_from.offset += 40; s_from.hl_top += 40; }
  s_shown = s_from;
  s_moving = true;
  s_anim = animation_create();
  animation_set_duration(s_anim, MOVE_MS);
  animation_set_curve(s_anim, AnimationCurveLinear);
  animation_set_implementation(s_anim, &MOVE);
  animation_set_handlers(s_anim, (AnimationHandlers){.stopped = move_end}, NULL);
  animation_schedule(s_anim);
}
static void phone_has_them(void *x) { if (s_node == N_SENDING) { stop_moving(); unfold(N_SENT); layer_mark_dirty(s_layer); } }
static void plan_arrives(void *x) { if (s_node == N_WAIT) { line((Line){.kind = L_PLAN}); unfold(N_PLAN); slide(40); } }
static void take_back(int i) {
  int who = s_log[i].who, ex = s_log[i].ex;
  for (; i + 1 < s_log_n; i++) s_log[i] = s_log[i + 1];
  s_log_n--;
  int n = 0;
  for (int j = 0; j < s_log_n; j++) if (s_log[j].kind == L_SET && s_log[j].who == who && s_log[j].ex == ex) s_log[j].set = ++n;
}
static void select(ClickRecognizerRef r, void *x) {
  if (past()) {
    Line *l = &s_log[focus_line()];
    if (s_editing) {
      s_editing = false;
      if (s_reps < 0) take_back(focus_line()); else l->reps = s_reps;
      if (s_node == N_LIFTING) { s_cur = 0; } else unfold_workout();
      slide(40);
    } else if (l->kind == L_SET) { s_editing = true; s_reps = l->reps; slide(0); return; }
    else if (l->kind == L_WEARER) { l->who = 1 - l->who; }
    layer_mark_dirty(s_layer);
    return;
  }
  if (s_node == N_LIFTING) {
    if (s_reps < 0) { s_out[s_ex][s_who] = true; line((Line){.kind = L_OUT, .ex = s_ex, .who = s_who}); }
    else {
      int rest = rested(s_who), took = (int)(time(NULL) - s_lift_at);
      line((Line){.kind = L_SET, .ex = s_ex, .who = s_who, .reps = s_reps, .set = done(s_ex, s_who) + 1, .took = took, .rest = rest < 0 ? -1 : rest - took});
    }
    unfold_workout();
    slide(40);
    return;
  }
  if (!s_opt_n) return;
  Opt o = s_opts[s_cur];
  switch (o.kind) {
    case O_START: unfold(N_WEARER); break;
    case O_WEARER: line((Line){.kind = L_WEARER, .who = o.arg}); unfold(N_EXERCISE); break;
    case O_EX: s_ex = o.arg; if (s_log_n && s_log[s_log_n - 1].kind == L_EX) s_log_n--; line((Line){.kind = L_EX, .ex = s_ex}); unfold(N_SET); break;
    case O_LIFTER:
      if (done(s_ex, 0) + done(s_ex, 1) == 0) s_leader = o.arg;
      s_who = o.arg; s_reps = REPS; s_lift_at = time(NULL); s_node = N_LIFTING; s_opt_n = 0; s_cur = 0; stop_moving();
      layer_mark_dirty(s_layer);
      return;
    case O_FINISH:
      if (s_node == N_SET || s_node == N_EXERCISE) { unfold(N_SURE); break; }
      if (time(NULL) < s_guard_until) return;
      line((Line){.kind = L_FINISHED}); unfold(N_SENDING); app_timer_register(4000, phone_has_them, NULL); break;
    case O_NEW_PLAN: unfold(N_REPLACE); break;
    case O_KEEP: unfold_workout(); break;
    case O_TAKE_NEW: s_log_n = 0; s_ex = -1; s_new_plan = false; memset(s_out, 0, sizeof s_out); line((Line){.kind = L_PLAN}); unfold(N_PLAN); break;
    default: return;
  }
  slide(40);
}
static void count(int d) { s_reps += d; if (s_reps < -1) s_reps = -1; if (s_reps > 99) s_reps = 99; layer_mark_dirty(s_layer); }
static void up(ClickRecognizerRef r, void *x) {
  if (s_editing || (s_node == N_LIFTING && !past())) { count(1); return; }
  if (s_log_n + s_cur > 0) { s_cur--; slide(-20); }
}
static void down(ClickRecognizerRef r, void *x) {
  if (s_editing || (s_node == N_LIFTING && !past())) { count(-1); return; }
  if (past() || s_cur + 1 < s_opt_n) { s_cur++; slide(20); }
}
static void hold_down(ClickRecognizerRef r, void *x) {
  if (s_editing || s_node == N_LIFTING) { s_reps = -1; layer_mark_dirty(s_layer); return; }
  if (past()) { s_cur = 0; slide(20); }
}
static void hold_up(ClickRecognizerRef r, void *x) {
  if (s_editing || s_node == N_LIFTING) { s_reps = REPS; layer_mark_dirty(s_layer); return; }
  // Back to the heading before.
  int i = s_log_n + (s_cur > 0 ? 0 : s_cur) - 1;
  while (i > 0 && s_log[i].kind != L_EX) i--;
  if (i >= 0) { s_cur = i - s_log_n; slide(-20); }
}
// In the sketch, holding Select has the phone send a new plan.
static void hold_select(ClickRecognizerRef r, void *x) { stop_moving(); s_new_plan = true; if (s_node == N_SET || s_node == N_EXERCISE) { int cur = s_cur; unfold(s_node); s_cur = cur; } vibes_short_pulse(); layer_mark_dirty(s_layer); }
static void back(ClickRecognizerRef r, void *x) {
  if (s_editing) { s_editing = false; slide(0); return; }
  else if (past()) { s_cur = 0; slide(20); return; }
  else if (s_node == N_LIFTING || s_node == N_SURE || s_node == N_REPLACE) { stop_moving(); unfold_workout(); }
  else if (s_cur > 0) { s_cur = 0; slide(-20); return; }
  else { window_stack_pop_all(true); return; }
  layer_mark_dirty(s_layer);
}
static void clicks(void *x) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select);
  window_single_click_subscribe(BUTTON_ID_UP, up);
  window_single_click_subscribe(BUTTON_ID_DOWN, down);
  window_single_click_subscribe(BUTTON_ID_BACK, back);
  window_long_click_subscribe(BUTTON_ID_UP, 0, hold_up, NULL);
  window_long_click_subscribe(BUTTON_ID_DOWN, 0, hold_down, NULL);
  window_long_click_subscribe(BUTTON_ID_SELECT, 700, hold_select, NULL);
}
static void tick(struct tm *t, TimeUnits u) { layer_mark_dirty(s_layer); }
int main(void) {
  s_window = window_create();
  s_layer = layer_create(GRect(0, 0, 200, 228));
  layer_set_update_proc(s_layer, update);
  layer_add_child(window_get_root_layer(s_window), s_layer);
  window_set_click_config_provider(s_window, clicks);
  window_stack_push(s_window, true);
  tick_timer_service_subscribe(SECOND_UNIT, tick);
  app_timer_register(PLAN_MS, plan_arrives, NULL);
  app_event_loop();
  layer_destroy(s_layer);
  window_destroy(s_window);
}
