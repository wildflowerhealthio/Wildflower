#include <pebble.h>

#include "plan.h"
#include "text-line.h"
#include "../session-text.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../workouts-text.h"

#define NAME_CAP_TOP 6
#define LOADS_CAP_TOP 28
#define LOADS_FONT FONT_KEY_GOTHIC_18
#define GAP_AFTER_NAME 5
// The least there is between the lifters.
#define GAP_BETWEEN 8

// What one lifter loads. Empty for one whose planned workout lacks exercise.
typedef struct {
  const char *name;
  char load[WORKOUTS_TEXT_LOAD_SIZE];
} NameAndLoad;

typedef enum {
  LoadWithoutUnit = 0,
  LoadWithUnit,
} LoadLength;

static NameAndLoad prv_name_and_load(uint8_t exercise, uint8_t lifter, LoadLength length) {
  const PlannedExercise *planned = &s_session.exercises[exercise].planned[lifter];
  NameAndLoad name_and_load = { .name = "" };
  if (planned->sets == 0) {
    return name_and_load;
  }
  name_and_load.name = s_session.lifter_names[lifter];
  if (length == LoadWithUnit) {
    workouts_text_format_load(name_and_load.load, &s_session, planned->load);
  } else {
    char load[SESSION_TEXT_LOAD_SIZE];
    session_text_format_load(load, planned->load);
    snprintf(name_and_load.load, sizeof(name_and_load.load), "%s", load);
  }
  return name_and_load;
}

static int prv_width(const NameAndLoad *name_and_load) {
  return text_line_width(name_and_load->name, LOADS_FONT) + GAP_AFTER_NAME +
    text_line_width(name_and_load->load, LOADS_FONT);
}

// Draws name_and_load from line's left, the name cut to what the load leaves of
// line.
static void prv_draw_name_and_load(GContext *ctx, GRect line, const NameAndLoad *name_and_load) {
  int name_width = text_line_width(name_and_load->name, LOADS_FONT);
  int room = line.size.w - GAP_AFTER_NAME - text_line_width(name_and_load->load, LOADS_FONT);
  GRect name_line = line;
  name_line.size.w = name_width < room ? name_width : room;
  text_line_draw(ctx, name_and_load->name, LOADS_FONT, name_line, GTextAlignmentLeft, GColorBlack);
  line.origin.x += name_line.size.w + GAP_AFTER_NAME;
  line.size.w -= name_line.size.w + GAP_AFTER_NAME;
  text_line_draw(ctx, name_and_load->load, LOADS_FONT, line, GTextAlignmentLeft, GColorBlack);
}

void plan_draw_loads(GContext *ctx, GRect line, uint8_t exercise) {
  if (s_session.lifter_count == 1) {
    NameAndLoad alone = prv_name_and_load(exercise, 0, LoadWithUnit);
    text_line_draw(ctx, alone.load, LOADS_FONT, line, GTextAlignmentLeft, GColorBlack);
    return;
  }
  NameAndLoad first = prv_name_and_load(exercise, 0, LoadWithoutUnit);
  // The unit is said once, by whichever lifter is the last with a load.
  bool has_second = s_session.exercises[exercise].planned[1].sets > 0;
  if (!has_second) {
    first = prv_name_and_load(exercise, 0, LoadWithUnit);
  }
  NameAndLoad second = prv_name_and_load(exercise, 1, LoadWithUnit);
  int room = line.size.w - GAP_BETWEEN;
  if (prv_width(&first) + prv_width(&second) > room) {
    second = prv_name_and_load(exercise, 1, LoadWithoutUnit);
  }
  int first_width = prv_width(&first);
  int second_width = prv_width(&second);
  if (first_width + second_width > room) {
    // The shorter one stays whole where it is no more than half.
    int half = room / 2;
    if (first_width <= half) {
      second_width = room - first_width;
    } else if (second_width <= half) {
      first_width = room - second_width;
    } else {
      first_width = half;
      second_width = half;
    }
  }
  prv_draw_name_and_load(ctx, GRect(line.origin.x, line.origin.y, first_width, 0), &first);
  prv_draw_name_and_load(
    ctx,
    GRect(line.origin.x + line.size.w - second_width, line.origin.y, second_width, 0),
    &second
  );
}

static void prv_draw_exercise(GContext *ctx, GRect area, uint8_t exercise) {
  const char *name = s_session.exercises[exercise].name;
  char sets_and_reps[WORKOUTS_TEXT_SETS_AND_REPS_SIZE];
  workouts_text_format_sets_and_reps(sets_and_reps, &s_session, exercise);
  const SetPair pairs[] = {
    { { name, FONT_KEY_GOTHIC_24_BOLD }, { sets_and_reps, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_24_BOLD }, { sets_and_reps, FONT_KEY_GOTHIC_18 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { sets_and_reps, FONT_KEY_GOTHIC_18 } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    text_line_in(area, NAME_CAP_TOP),
    GColorBlack,
    GColorBlack
  );
  plan_draw_loads(ctx, text_line_in(area, LOADS_CAP_TOP), exercise);
}

void plan_draw(GContext *ctx, GRect area) {
  area.size.h = LOG_PLAN_EXERCISE_HEIGHT;
  for (uint8_t exercise = 0; exercise < s_session.exercise_count; exercise++) {
    if (area.origin.y > -area.size.h && area.origin.y < LOG_SCREEN_HEIGHT) {
      prv_draw_exercise(ctx, area, exercise);
    }
    area.origin.y += area.size.h;
  }
}
