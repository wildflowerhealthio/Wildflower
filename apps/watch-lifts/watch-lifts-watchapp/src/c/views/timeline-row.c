#include <pebble.h>

#include "timeline-row.h"
#include "text-line.h"
#include "time-of-day.h"
#include "timeline-layout.h"
#include "../rest.h"
#include "../state.h"
#include "../workouts-text.h"

#define CAP_TOP 9
// From a row's capitals to those of the line under it that shows a rest.
#define REST_LINE_CAP_TOP 24
#define GAP_AFTER_NAME 7
#define GAP_AFTER_SET 5
// The rows of the lifters with short names line up under these too.
#define MIN_NAME_WIDTH 40

// How wide the lifters' names are kept, so their sets' numbers line up.
static int prv_names_width(void) {
  int width = MIN_NAME_WIDTH;
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    int name_width = text_line_width(s_session.lifter_names[lifter], FONT_KEY_GOTHIC_18_BOLD);
    width = name_width > width ? name_width : width;
  }
  return width;
}

// A row of a lifter's: the name, set_number, and at the right text.
typedef struct {
  uint8_t lifter;
  const char *set_number;
  const char *text;
  // In place of text where that leaves too little room for the name.
  const char *shorter_text;
  const char *text_font_key;
  GColor name_color;
  GColor text_color;
} LifterRow;

// A name still too wide beside the shorter text is set in lighter type, then
// cut.
static void prv_draw_lifter_row(GContext *ctx, GRect line, const LifterRow *row) {
  int set_width = text_line_width("8", FONT_KEY_GOTHIC_18);
  int widest_name = prv_names_width();
  int width_for_text = line.size.w - widest_name - GAP_AFTER_NAME - set_width - GAP_AFTER_SET;
  const char *right = text_line_width(row->text, row->text_font_key) <= width_for_text
    ? row->text
    : row->shorter_text;
  text_line_draw(ctx, right, row->text_font_key, line, GTextAlignmentRight, row->text_color);

  int width_for_name = line.size.w - text_line_width(right, row->text_font_key) - GAP_AFTER_SET -
    set_width - GAP_AFTER_NAME;
  int name_width = widest_name < width_for_name ? widest_name : width_for_name;
  GRect name_line = line;
  name_line.size.w = name_width;
  const char *name = s_session.lifter_names[row->lifter];
  const SetText names[] = {
    { name, FONT_KEY_GOTHIC_18_BOLD },
    { name, FONT_KEY_GOTHIC_18 },
  };
  text_line_draw_first_fitting(
    ctx,
    names,
    ARRAY_LENGTH(names),
    name_line,
    GTextAlignmentLeft,
    row->name_color
  );
  line.origin.x += name_width + GAP_AFTER_NAME;
  text_line_draw(
    ctx,
    row->set_number,
    FONT_KEY_GOTHIC_18,
    line,
    GTextAlignmentLeft,
    QUIET_TEXT_COLOR
  );
}

#define SET_NUMBER_SIZE sizeof("8")
static void prv_format_set_number(char text[SET_NUMBER_SIZE], uint8_t set) {
  snprintf(text, SET_NUMBER_SIZE, "%u", (set + 1u) % 10u);
}

static void prv_draw_entry(GContext *ctx, GRect line, const Entry *entry) {
  if (entry->kind == EntrySitOut) {
    prv_draw_lifter_row(
      ctx,
      line,
      &(LifterRow){
        .lifter = entry->lifter,
        .set_number = "",
        .text = "sat out",
        .shorter_text = "sat out",
        .text_font_key = FONT_KEY_GOTHIC_18,
        .name_color = QUIET_TEXT_COLOR,
        .text_color = QUIET_TEXT_COLOR,
      }
    );
    return;
  }
  uint8_t reps_asked_for = s_session.exercises[entry->exercise].planned[entry->lifter].reps;
  bool is_short = entry->reps < reps_asked_for;
  char set_number[SET_NUMBER_SIZE];
  prv_format_set_number(set_number, entry->set);
  char reps[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE];
  workouts_text_format_reps_of_asked_for(reps, entry->reps, reps_asked_for);
  char shorter[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE];
  snprintf(shorter, sizeof(shorter), "%u of %u", entry->reps, reps_asked_for);
  prv_draw_lifter_row(
    ctx,
    line,
    &(LifterRow){
      .lifter = entry->lifter,
      .set_number = set_number,
      .text = reps,
      .shorter_text = shorter,
      .text_font_key = is_short ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18,
      .name_color = QUIET_TEXT_COLOR,
      .text_color = is_short ? SHORT_SET_COLOR : QUIET_TEXT_COLOR,
    }
  );
}

static void prv_draw_turn(GContext *ctx, GRect line, const Turn *turn, StopPlace place) {
  const PlannedExercise *planned = &s_session.exercises[turn->exercise].planned[turn->lifter];
  char set_number[SET_NUMBER_SIZE];
  prv_format_set_number(set_number, turn->set);
  char load_and_reps[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  workouts_text_format_load_and_reps(load_and_reps, &s_session, planned->load, planned->reps);
  // Every load is in the one unit, and the card has it.
  char load[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(load, planned->load);
  char without_unit[WORKOUTS_TEXT_LOAD_AND_REPS_SIZE];
  snprintf(without_unit, sizeof(without_unit), "%s x %u", load, planned->reps);
  prv_draw_lifter_row(
    ctx,
    line,
    &(LifterRow){
      .lifter = turn->lifter,
      .set_number = set_number,
      .text = load_and_reps,
      .shorter_text = without_unit,
      .text_font_key = FONT_KEY_GOTHIC_18_BOLD,
      .name_color = timeline_name_color(place),
      .text_color = GColorBlack,
    }
  );
}

// A row with a word at the left and what it comes with at the right.
static void prv_draw_word_row(GContext *ctx, GRect line, const char *word, const char *text) {
  text_line_draw(ctx, word, FONT_KEY_GOTHIC_18_BOLD, line, GTextAlignmentLeft, GColorBlack);
  text_line_draw(ctx, text, FONT_KEY_GOTHIC_18, line, GTextAlignmentRight, QUIET_TEXT_COLOR);
}

static void prv_draw_start(GContext *ctx, GRect line) {
  char started_at[TIME_OF_DAY_SIZE] = "";
  if (s_workouts.phase != WorkoutsNotStarted) {
    time_of_day_format(started_at, s_workouts.started_at);
  }
  prv_draw_word_row(ctx, line, "Start", started_at);
}

static void prv_draw_finish(GContext *ctx, GRect line) {
  char sets[WORKOUTS_TEXT_SETS_OF_SESSION_SIZE];
  workouts_text_format_sets_of_session(sets, &s_session, &s_workouts);
  prv_draw_word_row(ctx, line, "Finish", sets);
}

static void prv_draw_heading(GContext *ctx, GRect row, uint8_t exercise) {
  graphics_context_set_fill_color(ctx, GColorLightGray);
  graphics_fill_rect(ctx, row, 0, GCornerNone);
  text_line_draw(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    timeline_line(row, CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
}

static void prv_draw_row(GContext *ctx, GRect row, const Timeline *timeline, uint16_t index) {
  const Stop *stop = &timeline->stops[index];
  GRect line = timeline_line(row, CAP_TOP);
  switch (stop->kind) {
    case StopStart:
      prv_draw_start(ctx, line);
      break;
    case StopExercise:
      prv_draw_heading(ctx, row, stop->exercise);
      break;
    case StopEntry:
      prv_draw_entry(ctx, line, &stop->entry);
      break;
    case StopTurn:
      prv_draw_turn(ctx, line, &stop->turn, timeline_stop_place(timeline, index));
      break;
    case StopFinish:
      prv_draw_finish(ctx, line);
      break;
  }
}

// The turn after now's, when it is the other lifter's. Returns false when it
// is not, or none is left.
static bool prv_other_lifter_up_next(const Timeline *timeline, uint16_t *index) {
  const Stop *now = &timeline->stops[timeline->now];
  uint16_t next = timeline->now + 1;
  if (now->kind != StopTurn) {
    return false;
  }
  if (timeline->stops[next].kind == StopExercise) {
    next++;
  }
  *index = next;
  return timeline->stops[next].kind == StopTurn &&
    timeline->stops[next].turn.lifter != now->turn.lifter;
}

// The other lifter's next set, and under it their rest; beside that the
// exercise, where the set is at another one.
static void prv_draw_other_lifter(
  GContext *ctx,
  GRect row,
  const Timeline *timeline,
  uint16_t index,
  const Rest *rest,
  uint32_t now
) {
  prv_draw_row(ctx, row, timeline, index);
  const Turn *turn = &timeline->stops[index].turn;
  bool is_at_another_exercise = turn->exercise != timeline->stops[timeline->now].turn.exercise;
  char rested[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(rested, rest_seconds_rested(rest, now));
  GRect line = timeline_line(row, CAP_TOP + REST_LINE_CAP_TOP);
  const char *word = is_at_another_exercise ? s_session.exercises[turn->exercise].name
                                            : workouts_text_rest_word(rest, now);
  GRect word_line = line;
  word_line.size.w -= text_line_width(rested, FONT_KEY_GOTHIC_24_BOLD) + GAP_AFTER_NAME;
  text_line_draw(ctx, word, FONT_KEY_GOTHIC_18, word_line, GTextAlignmentLeft, GColorBlack);
  line.origin.y -=
    text_line_cap_height(FONT_KEY_GOTHIC_24_BOLD) - text_line_cap_height(FONT_KEY_GOTHIC_18);
  text_line_draw(ctx, rested, FONT_KEY_GOTHIC_24_BOLD, line, GTextAlignmentRight, GColorBlack);
}

void timeline_rows_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
) {
  GRect row = GRect(card.origin.x, card.origin.y, card.size.w, TIMELINE_ROW_HEIGHT);
  for (uint16_t above = view->cursor; above > 0 && row.origin.y > TOP_LINE_HEIGHT; above--) {
    row.origin.y -= TIMELINE_ROW_HEIGHT;
    prv_draw_row(ctx, row, timeline, above - 1);
  }

  row.origin.y = card.origin.y + card.size.h;
  uint16_t other_lifter_next;
  Rest rest;
  if (
    view->cursor == timeline->now && prv_other_lifter_up_next(timeline, &other_lifter_next) &&
    rest_of_lifter(&s_session, &s_workouts, timeline->stops[other_lifter_next].turn.lifter, &rest)
  ) {
    prv_draw_other_lifter(ctx, row, timeline, other_lifter_next, &rest, now);
    return;
  }
  for (uint16_t below = view->cursor + 1;
       below < timeline->stop_count && row.origin.y < PBL_DISPLAY_HEIGHT;
       below++) {
    prv_draw_row(ctx, row, timeline, below);
    row.origin.y += TIMELINE_ROW_HEIGHT;
  }
}
