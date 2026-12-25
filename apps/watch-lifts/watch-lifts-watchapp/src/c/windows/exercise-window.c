#include <pebble.h>

#include "exercise-window.h"
#include "appear-guard.h"
#include "finish-window.h"
#include "menu-window.h"
#include "phase-window.h"
#include "../bar-loading.h"
#include "../rest.h"
#include "../session-text.h"
#include "../state.h"
#include "../ticks.h"
#include "../ui-constants.h"
#include "../views/stats-bar-layer.h"
#include "../views/text-line.h"
#include "../views/title-layer.h"
#include "../workouts-text.h"

// The white kept between a filled half and the blue of the clock under it.
#define MARGIN_ABOVE_STATS_BAR 3
// The rule between two lifters' halves.
#define RULE_BETWEEN_HALVES 2
// Between the words of a rest long enough and the edges of their box: at the
// sides, and above and below their capitals.
#define REST_BOX_SIDE_PADDING 4
#define REST_BOX_CAP_PADDING 3
// Between the lines of a lifter alone, under the load.
#define GAP_BETWEEN_LINES_ALONE 8

// Kept as the window's user data, since window handlers receive only the
// Window.
typedef struct ExerciseWindow {
  TitleLayer *title_layer;
  Layer *halves_layer;
  StatsBarLayer *stats_bar_layer;
  // Running for a second after the window is pushed.
  AppearGuard appear_guard;
  // Whether there is a turn, and then which: read from the workouts whenever
  // the window appears or enters a set.
  bool has_turn;
  Turn turn;
  // The reps Select enters for turn: the reps asked for, less one for each
  // Down not put back by an Up. Kept nowhere else, so leaving the app forgets
  // it.
  uint8_t reps_to_enter;
} ExerciseWindow;

// The fonts and spacing of a half: two lifters' halves, or the one a lifter
// alone has, with its type larger.
typedef struct {
  const char *head_font_key;
  const char *words_font_key;
  const char *words_bold_font_key;
  // From the half's top to the top of the head line's capitals, and from the
  // bottom of the bottom line's capitals to the half's bottom.
  int top_padding;
  int bottom_padding;
  // Between the head line and the line under it.
  int gap_under_head;
} HalfLayout;

static const HalfLayout s_half_of_two = {
  .head_font_key = FONT_KEY_GOTHIC_18_BOLD,
  .words_font_key = FONT_KEY_GOTHIC_18,
  .words_bold_font_key = FONT_KEY_GOTHIC_18_BOLD,
  .top_padding = 4,
  .bottom_padding = 5,
  .gap_under_head = 7,
};

static const HalfLayout s_half_alone = {
  .head_font_key = FONT_KEY_GOTHIC_24_BOLD,
  .words_font_key = FONT_KEY_GOTHIC_24,
  .words_bold_font_key = FONT_KEY_GOTHIC_24_BOLD,
  .top_padding = 6,
  .bottom_padding = 8,
  .gap_under_head = 8,
};

static const PlannedExercise *prv_planned(uint8_t exercise, uint8_t lifter) {
  return &s_session.exercises[exercise].planned[lifter];
}

// The first of font_keys that text fits width in, or the last when none
// does.
static const char *prv_largest_font_fitting(
  const char *text,
  int width,
  const char *const font_keys[],
  size_t font_key_count
) {
  for (size_t i = 0; i + 1 < font_key_count; i++) {
    if (text_line_width(text, font_keys[i]) <= width) {
      return font_keys[i];
    }
  }
  return font_keys[font_key_count - 1];
}

// The set a lifter of two is to lift, on one line: "60 lb x 5", the largest
// type on the screen when the turn is theirs.
static void prv_draw_load_and_reps(
  GContext *ctx,
  GRect line,
  Load load,
  uint8_t reps,
  bool is_turn,
  GColor color
) {
  char load_and_reps[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  workouts_text_format_load_and_reps(load_and_reps, &s_session, load, reps);
  static const char *const turn_font_keys[] = {
    FONT_KEY_BITHAM_30_BLACK,
    FONT_KEY_GOTHIC_28_BOLD,
    FONT_KEY_GOTHIC_24_BOLD,
  };
  const char *font_key = is_turn ? prv_largest_font_fitting(
                                     load_and_reps,
                                     line.size.w,
                                     turn_font_keys,
                                     ARRAY_LENGTH(turn_font_keys)
                                   )
                                 : FONT_KEY_GOTHIC_24_BOLD;
  text_line_draw(ctx, load_and_reps, font_key, line, GTextAlignmentLeft, color);
}

// Which plates go on each side of the bar for load, in the first of these
// that fits line's width: bold in full, then in short, then in lighter and in
// smaller type. When none fits, the weight a side, "158.75/side", so no plate
// is ever cut off unseen.
static void prv_draw_bar_loading(
  GContext *ctx,
  GRect line,
  const HalfLayout *layout,
  Load load,
  GColor color
) {
  BarLoading loading = bar_loading_make(&s_session, load);
  const struct {
    const char *font_key;
    BarLoadingLength length;
  } settings[] = {
    { layout->words_bold_font_key, BarLoadingInFull },
    { layout->words_bold_font_key, BarLoadingInShort },
    { layout->words_font_key, BarLoadingInShort },
    { FONT_KEY_GOTHIC_14_BOLD, BarLoadingInShort },
  };
  for (size_t i = 0; i < ARRAY_LENGTH(settings); i++) {
    const char *font_key = settings[i].font_key;
    char plates[WORKOUTS_TEXT_BAR_LOADING_SIZE];
    workouts_text_format_bar_loading(plates, &loading, settings[i].length);
    if (text_line_width(plates, font_key) <= line.size.w) {
      // Smaller type stands on the same baseline.
      line.origin.y +=
        text_line_cap_height(layout->words_bold_font_key) - text_line_cap_height(font_key);
      text_line_draw(ctx, plates, font_key, line, GTextAlignmentLeft, color);
      return;
    }
  }
  char per_side[SESSION_TEXT_PER_SIDE_SIZE];
  session_text_format_per_side(per_side, &s_session, load);
  text_line_draw(ctx, per_side, layout->words_bold_font_key, line, GTextAlignmentLeft, color);
}

// The set a lifter alone is to lift, a line each: the load in the largest
// type, the reps, and the plates across the whole width.
static void prv_draw_load_reps_and_plates(
  GContext *ctx,
  GRect line,
  const HalfLayout *layout,
  Load load,
  uint8_t reps,
  GColor color
) {
  char load_text[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load_text, &s_session, load);
  static const char *const load_font_keys[] = {
    FONT_KEY_BITHAM_42_BOLD,
    FONT_KEY_BITHAM_30_BLACK,
  };
  const char *load_font_key =
    prv_largest_font_fitting(load_text, line.size.w, load_font_keys, ARRAY_LENGTH(load_font_keys));
  text_line_draw(ctx, load_text, load_font_key, line, GTextAlignmentLeft, color);

  char reps_text[WORKOUTS_TEXT_REPS_SIZE];
  workouts_text_format_reps(reps_text, reps);
  GRect reps_line = line;
  reps_line.origin.y += text_line_cap_height(FONT_KEY_BITHAM_42_BOLD) + GAP_BETWEEN_LINES_ALONE;
  text_line_draw(ctx, reps_text, FONT_KEY_BITHAM_30_BLACK, reps_line, GTextAlignmentLeft, color);

  GRect plates_line = reps_line;
  plates_line.origin.y += text_line_cap_height(FONT_KEY_BITHAM_30_BLACK) + GAP_BETWEEN_LINES_ALONE;
  prv_draw_bar_loading(ctx, plates_line, layout, load, color);
}

// How many reps lifter's last set at exercise fell short of the reps asked
// for: 0 when it reached them, or the lifter has entered none there.
static uint8_t prv_last_set_reps_short(uint8_t exercise, uint8_t lifter) {
  const WorkoutExercise *at_exercise = &s_workouts.workouts[lifter].exercises[exercise];
  if (at_exercise->entered_set_count == 0) {
    return 0;
  }
  uint8_t last_reps = at_exercise->entered_sets[at_exercise->entered_set_count - 1].reps;
  return (uint8_t)(prv_planned(exercise, lifter)->reps - last_reps);
}

// The rest of the lifter whose turn it is, at the right of line: how long,
// counting up, and once rested enough boxed in the half's colours reversed,
// so the change reads from across the rack. Returns the width to keep for it,
// 0 when there is no rest: always at least the box's, so the plates beside it
// keep their wording and type when the box appears.
static int prv_draw_rest(GContext *ctx, GRect line, const HalfLayout *layout) {
  Rest rest;
  if (!rest_before_turn(&s_session, &s_workouts, &rest)) {
    return 0;
  }
  uint32_t now = (uint32_t)time(NULL);
  char rest_text[WORKOUTS_TEXT_REST_SIZE];
  workouts_text_format_rest(rest_text, &rest, now);
  if (!rest_rested_enough(&rest, now)) {
    text_line_draw(
      ctx,
      rest_text,
      layout->words_font_key,
      line,
      GTextAlignmentRight,
      TURN_TEXT_COLOR
    );
    return text_line_width("rested 0:00", layout->words_bold_font_key) + 2 * REST_BOX_SIDE_PADDING;
  }
  int width = text_line_width(rest_text, layout->words_bold_font_key);
  GRect text_line = line;
  text_line.size.w -= REST_BOX_SIDE_PADDING;
  GRect box = GRect(
    line.origin.x + line.size.w - width - 2 * REST_BOX_SIDE_PADDING,
    line.origin.y - REST_BOX_CAP_PADDING,
    width + 2 * REST_BOX_SIDE_PADDING,
    text_line_cap_height(layout->words_bold_font_key) + 2 * REST_BOX_CAP_PADDING
  );
  graphics_context_set_fill_color(ctx, TURN_TEXT_COLOR);
  graphics_fill_rect(ctx, box, 3, GCornersAll);
  text_line_draw(
    ctx,
    rest_text,
    layout->words_bold_font_key,
    text_line,
    GTextAlignmentRight,
    TURN_FILL_COLOR
  );
  return box.size.w;
}

// The bottom line of a lifter with sets left. Left: what goes on each end of
// the bar, or while the reps to enter are fewer than asked for, how many of
// how many. Right, for the lifter whose turn it is: their rest. For the
// other: how far their last set fell short, or that theirs is the bar to
// load next.
static void prv_draw_bottom_line(
  GContext *ctx,
  GRect line,
  const HalfLayout *layout,
  const ExerciseWindow *exercise_window,
  uint8_t lifter,
  GColor color
) {
  const Turn *turn = &exercise_window->turn;
  const PlannedExercise *planned = prv_planned(turn->exercise, lifter);
  bool is_turn = turn->lifter == lifter;

  char note[WORKOUTS_TEXT_LAST_SET_SHORT_SIZE] = "";
  uint8_t reps_short = prv_last_set_reps_short(turn->exercise, lifter);
  Turn turn_after;
  if (!is_turn && reps_short > 0) {
    workouts_text_format_last_set_short(note, reps_short);
  } else if (
    !is_turn && workouts_turn_after(&s_session, &s_workouts, &turn_after) &&
    turn_after.lifter == lifter && turn_after.exercise == turn->exercise
  ) {
    snprintf(note, sizeof(note), "load next");
  }
  text_line_draw(ctx, note, layout->words_font_key, line, GTextAlignmentRight, color);

  GRect left = line;
  int right_width =
    is_turn ? prv_draw_rest(ctx, line, layout) : text_line_width(note, layout->words_font_key);
  left.size.w -= right_width > 0 ? right_width + side_margin : 0;
  if (is_turn && exercise_window->reps_to_enter < planned->reps) {
    char reps_of_asked_for[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE];
    workouts_text_format_reps_of_asked_for(
      reps_of_asked_for,
      exercise_window->reps_to_enter,
      planned->reps
    );
    text_line_draw(
      ctx,
      reps_of_asked_for,
      layout->words_bold_font_key,
      left,
      GTextAlignmentLeft,
      color
    );
  } else if (layout != &s_half_alone) {
    prv_draw_bar_loading(ctx, left, layout, planned->load, color);
  }
}

// The exercise after exercise that lifter's planned workout has, if any.
static bool prv_next_exercise_of_lifter(uint8_t exercise, uint8_t lifter, uint8_t *next) {
  for (uint8_t later = exercise + 1; later < s_session.exercise_count; later++) {
    if (prv_planned(later, lifter)->sets > 0) {
      *next = later;
      return true;
    }
  }
  return false;
}

// The two lines of a lifter with no set left at the exercise under way: why,
// then for one sitting out the sets entered before, and for the others what
// they load at their next exercise.
static void prv_draw_no_sets_left(
  GContext *ctx,
  GRect why_line,
  GRect bottom_line,
  const HalfLayout *layout,
  uint8_t exercise,
  uint8_t lifter,
  LifterStanding standing
) {
  const char *why = standing == LifterSatOut ? "sitting out"
    : standing == LifterNotAsked             ? "not in your workout"
                                             : "done";
  text_line_draw(ctx, why, FONT_KEY_GOTHIC_24_BOLD, why_line, GTextAlignmentLeft, GColorBlack);

  char bottom[WORKOUTS_TEXT_NEXT_EXERCISE_SIZE] = "";
  uint8_t next_exercise;
  if (standing == LifterSatOut) {
    workouts_text_format_sets_entered(
      bottom,
      s_workouts.workouts[lifter].exercises[exercise].entered_set_count,
      prv_planned(exercise, lifter)->sets
    );
  } else if (prv_next_exercise_of_lifter(exercise, lifter, &next_exercise)) {
    workouts_text_format_next_exercise(bottom, &s_session, next_exercise, lifter);
  }
  text_line_draw(
    ctx,
    bottom,
    layout->words_font_key,
    bottom_line,
    GTextAlignmentLeft,
    QUIET_TEXT_COLOR
  );
}

static void prv_draw_half(
  GContext *ctx,
  GRect half,
  const HalfLayout *layout,
  const ExerciseWindow *exercise_window,
  uint8_t lifter
) {
  const Turn *turn = &exercise_window->turn;
  bool is_turn = turn->lifter == lifter;
  if (is_turn) {
    graphics_context_set_fill_color(ctx, TURN_FILL_COLOR);
    graphics_fill_rect(ctx, half, 0, GCornerNone);
  }
  GColor color = is_turn ? TURN_TEXT_COLOR : GColorBlack;
  int head_height = text_line_cap_height(layout->head_font_key);
  GRect head_line = GRect(
    half.origin.x + side_margin,
    half.origin.y + layout->top_padding,
    half.size.w - 2 * side_margin,
    head_height
  );
  GRect middle_line = head_line;
  middle_line.origin.y += head_height + layout->gap_under_head;
  GRect bottom_line = head_line;
  bottom_line.origin.y = half.origin.y + half.size.h - layout->bottom_padding -
    text_line_cap_height(layout->words_font_key);

  LifterStanding standing =
    workouts_lifter_standing(&s_session, &s_workouts, turn->exercise, lifter);
  char set[WORKOUTS_TEXT_SET_SIZE] = "";
  if (standing == LifterHasSetsLeft) {
    workouts_text_format_set(
      set,
      s_workouts.workouts[lifter].exercises[turn->exercise].entered_set_count,
      prv_planned(turn->exercise, lifter)->sets
    );
  }
  GRect name_line = head_line;
  name_line.size.w -= text_line_width(set, layout->head_font_key) + side_margin;
  text_line_draw(
    ctx,
    s_session.lifter_names[lifter],
    layout->head_font_key,
    name_line,
    GTextAlignmentLeft,
    color
  );
  text_line_draw(ctx, set, layout->head_font_key, head_line, GTextAlignmentRight, color);

  if (standing != LifterHasSetsLeft) {
    prv_draw_no_sets_left(ctx, middle_line, bottom_line, layout, turn->exercise, lifter, standing);
    return;
  }
  const PlannedExercise *planned = prv_planned(turn->exercise, lifter);
  uint8_t reps = is_turn ? exercise_window->reps_to_enter : planned->reps;
  if (layout == &s_half_alone) {
    prv_draw_load_reps_and_plates(ctx, middle_line, layout, planned->load, reps, color);
  } else {
    prv_draw_load_and_reps(ctx, middle_line, planned->load, reps, is_turn, color);
  }
  prv_draw_bottom_line(ctx, bottom_line, layout, exercise_window, lifter, color);
}

static void prv_draw_no_set_left(GContext *ctx, GRect bounds) {
  GRect line = GRect(side_margin, 12, bounds.size.w - 2 * side_margin, 0);
  text_line_draw(
    ctx,
    "No set left.",
    FONT_KEY_GOTHIC_24_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(
    ctx,
    "Select: finish. Hold Select: the menu, to take a set back.",
    fonts_get_system_font(FONT_KEY_GOTHIC_24),
    GRect(side_margin, 33, bounds.size.w - 2 * side_margin, bounds.size.h - 33),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft,
    NULL
  );
}

static void prv_update_halves_layer(Layer *layer, GContext *ctx) {
  const ExerciseWindow *exercise_window = window_get_user_data(layer_get_window(layer));
  GRect bounds = layer_get_bounds(layer);
  if (!exercise_window->has_turn) {
    prv_draw_no_set_left(ctx, bounds);
    return;
  }
  int height = bounds.size.h - MARGIN_ABOVE_STATS_BAR;
  if (s_session.lifter_count == 1) {
    prv_draw_half(ctx, GRect(0, 0, bounds.size.w, height), &s_half_alone, exercise_window, 0);
    return;
  }
  int top_height = bounds.size.h / 2;
  prv_draw_half(ctx, GRect(0, 0, bounds.size.w, top_height), &s_half_of_two, exercise_window, 0);
  prv_draw_half(
    ctx,
    GRect(0, top_height, bounds.size.w, height - top_height),
    &s_half_of_two,
    exercise_window,
    1
  );
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(
    ctx,
    GRect(0, top_height - RULE_BETWEEN_HALVES / 2, bounds.size.w, RULE_BETWEEN_HALVES),
    0,
    GCornerNone
  );
}

static void prv_on_second(void *context) {
  ExerciseWindow *exercise_window = window_get_user_data(context);
  layer_mark_dirty(exercise_window->halves_layer);
}

// The screen changes every second only while it shows a rest counting.
static void prv_watch_seconds_of_rest(Window *window) {
  Rest rest;
  if (rest_before_turn(&s_session, &s_workouts, &rest)) {
    ticks_watch_seconds(prv_on_second, window);
  } else {
    ticks_stop_watching_seconds();
  }
}

static bool prv_is_same_turn(const Turn *one, const Turn *other) {
  return one->exercise == other->exercise && one->lifter == other->lifter && one->set == other->set;
}

// Reads the turn from the workouts. A turn other than the one shown starts
// at the reps asked for; the same one keeps the reps to enter.
static void prv_reload(Window *window) {
  ExerciseWindow *exercise_window = window_get_user_data(window);
  Turn turn = { 0 };
  bool has_turn = workouts_turn(&s_session, &s_workouts, &turn);
  if (has_turn && !(exercise_window->has_turn && prv_is_same_turn(&exercise_window->turn, &turn))) {
    exercise_window->reps_to_enter = prv_planned(turn.exercise, turn.lifter)->reps;
  }
  exercise_window->has_turn = has_turn;
  exercise_window->turn = turn;
  title_layer_update_title(
    exercise_window->title_layer,
    has_turn ? s_session.exercises[turn.exercise].name : "Workout"
  );
  layer_mark_dirty(exercise_window->halves_layer);
  prv_watch_seconds_of_rest(window);
}

static void prv_on_select_click(ClickRecognizerRef recognizer, void *context) {
  Window *window = context;
  ExerciseWindow *exercise_window = window_get_user_data(window);
  // The Select that starts the workouts pushes this window, and a double
  // press of it is not a set lifted.
  if (appear_guard_ignores_press(&exercise_window->appear_guard)) {
    return;
  }
  if (phase_window_show_if_timed_out()) {
    return;
  }
  if (exercise_window->has_turn) {
    state_enter_set(exercise_window->reps_to_enter, (uint32_t)time(NULL));
    prv_reload(window);
  }
  if (!exercise_window->has_turn) {
    finish_window_push();
  }
}

static void prv_on_select_long_click(ClickRecognizerRef recognizer, void *context) {
  if (phase_window_show_if_timed_out()) {
    return;
  }
  menu_window_push();
}

static void prv_change_reps_to_enter(Window *window, int change) {
  ExerciseWindow *exercise_window = window_get_user_data(window);
  if (phase_window_show_if_timed_out() || !exercise_window->has_turn) {
    return;
  }
  const Turn *turn = &exercise_window->turn;
  int reps = exercise_window->reps_to_enter + change;
  if (reps < 0 || reps > prv_planned(turn->exercise, turn->lifter)->reps) {
    return;
  }
  exercise_window->reps_to_enter = (uint8_t)reps;
  layer_mark_dirty(exercise_window->halves_layer);
}

static void prv_on_up_click(ClickRecognizerRef recognizer, void *context) {
  prv_change_reps_to_enter(context, 1);
}

static void prv_on_down_click(ClickRecognizerRef recognizer, void *context) {
  prv_change_reps_to_enter(context, -1);
}

static void prv_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_on_select_click);
  // 0 is the default delay before a press is a long one.
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, prv_on_select_long_click, NULL);
  window_single_click_subscribe(BUTTON_ID_UP, prv_on_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_on_down_click);
}

static void prv_window_load(Window *window) {
  ExerciseWindow *exercise_window = window_get_user_data(window);
  Layer *root_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root_layer);

  exercise_window->title_layer =
    title_layer_create(GRect(0, 0, bounds.size.w, title_bar_height), "");
  layer_add_child(root_layer, title_layer_get_layer(exercise_window->title_layer));

  exercise_window->halves_layer = layer_create(
    GRect(0, title_bar_height, bounds.size.w, bounds.size.h - (title_bar_height + stats_bar_height))
  );
  layer_set_update_proc(exercise_window->halves_layer, prv_update_halves_layer);
  layer_add_child(root_layer, exercise_window->halves_layer);

  exercise_window->stats_bar_layer = stats_bar_layer_create(
    GRect(0, bounds.size.h - stats_bar_height, bounds.size.w, stats_bar_height)
  );
  layer_add_child(root_layer, stats_bar_layer_get_layer(exercise_window->stats_bar_layer));
}

// The menu over this window may have taken an entry back or sat a lifter
// out.
static void prv_window_appear(Window *window) {
  prv_reload(window);
}

// Under another window, or with the app left, nothing counts on the screen.
static void prv_window_disappear(Window *window) {
  ticks_stop_watching_seconds();
}

static void prv_window_unload(Window *window) {
  ExerciseWindow *exercise_window = window_get_user_data(window);
  appear_guard_stop(&exercise_window->appear_guard);
  stats_bar_layer_destroy(exercise_window->stats_bar_layer);
  layer_destroy(exercise_window->halves_layer);
  title_layer_destroy(exercise_window->title_layer);
  free(exercise_window);
  window_destroy(window);
}

Window *exercise_window_push(void) {
  ExerciseWindow *exercise_window = malloc(sizeof(ExerciseWindow));
  // The layers are created when the window loads.
  *exercise_window = (ExerciseWindow){ 0 };
  appear_guard_start(&exercise_window->appear_guard);
  Window *window = window_create();
  window_set_user_data(window, exercise_window);
  window_set_click_config_provider_with_context(window, prv_click_config_provider, window);
  window_set_window_handlers(
    window,
    (WindowHandlers){
      .load = prv_window_load,
      .appear = prv_window_appear,
      .disappear = prv_window_disappear,
      .unload = prv_window_unload,
    }
  );
  window_stack_push(window, true);
  return window;
}
