#include <pebble.h>

#include "timeline-question.h"
#include "text-line.h"
#include "timeline-layout.h"
#include "../state.h"
#include "../workouts-text.h"

// Where the capitals of the card's lines start, from its top.
#define HEAD_CAP_TOP 13
#define ANSWER_CAP_TOP 49
#define BOTTOM_CAP_TOP 109
#define TIMER_CAP_TOP 101

#define GAP_BETWEEN 6
// Each name to answer QuestionWearer with, and the box round the one chosen.
#define NAME_ROW_HEIGHT 30
#define NAME_BOX_PADDING 6

// The lifter a set or a sit-out is of, and which set it is.
static void prv_draw_lifter_and_set(
  GContext *ctx,
  GRect card,
  uint8_t lifter,
  const char *set,
  GColor color
) {
  GRect line = timeline_line(card, HEAD_CAP_TOP);
  text_line_draw(ctx, set, FONT_KEY_GOTHIC_24, line, GTextAlignmentRight, color);
  line.size.w -= text_line_width(set, FONT_KEY_GOTHIC_24) + GAP_BETWEEN;
  text_line_draw(
    ctx,
    s_session.lifter_names[lifter],
    FONT_KEY_GOTHIC_24_BOLD,
    line,
    GTextAlignmentLeft,
    color
  );
}

// An answer in words, "sit out", or a question short enough to be as large.
static void prv_draw_large_words(GContext *ctx, GRect card, const char *words, GColor color) {
  text_line_draw(
    ctx,
    words,
    FONT_KEY_BITHAM_30_BLACK,
    timeline_line(card, ANSWER_CAP_TOP + 4),
    GTextAlignmentLeft,
    color
  );
}

static void prv_draw_bottom(GContext *ctx, GRect card, const char *words, GColor color) {
  text_line_draw(
    ctx,
    words,
    FONT_KEY_GOTHIC_18,
    timeline_line(card, BOTTOM_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
}

// The answer to a question of reps: "4 of 5 reps", the 4 the larger.
static void prv_draw_reps(
  GContext *ctx,
  GRect card,
  uint8_t reps,
  uint8_t reps_asked_for,
  GColor color
) {
  GRect line = timeline_line(card, ANSWER_CAP_TOP);
  char reps_text[sizeof("99")];
  snprintf(reps_text, sizeof(reps_text), "%u", reps % 100u);
  text_line_draw(ctx, reps_text, FONT_KEY_BITHAM_42_BOLD, line, GTextAlignmentLeft, color);

  int reps_width = text_line_width(reps_text, FONT_KEY_BITHAM_42_BOLD) + GAP_BETWEEN;
  line.origin.x += reps_width;
  line.size.w -= reps_width;
  line.origin.y +=
    text_line_cap_height(FONT_KEY_BITHAM_42_BOLD) - text_line_cap_height(FONT_KEY_GOTHIC_28_BOLD);
  char of_asked_for[sizeof("of 99 reps")];
  snprintf(of_asked_for, sizeof(of_asked_for), "of %u reps", reps_asked_for % 100u);
  const SetText settings[] = {
    { of_asked_for, FONT_KEY_GOTHIC_28_BOLD },
    { of_asked_for, FONT_KEY_GOTHIC_24_BOLD },
  };
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    line,
    GTextAlignmentLeft,
    color
  );
}

// "Squat, 60 lb", or the exercise alone where both don't fit.
static void prv_draw_exercise_and_load(
  GContext *ctx,
  GRect card,
  uint8_t exercise,
  uint8_t lifter,
  GColor color
) {
  const char *name = s_session.exercises[exercise].name;
  char load[WORKOUTS_TEXT_LOAD_SIZE];
  workouts_text_format_load(load, &s_session, s_session.exercises[exercise].planned[lifter].load);
  char name_and_load[SESSION_EXERCISE_NAME_SIZE + sizeof(", ") + WORKOUTS_TEXT_LOAD_SIZE];
  snprintf(name_and_load, sizeof(name_and_load), "%s, %s", name, load);
  const SetText settings[] = {
    { name_and_load, FONT_KEY_GOTHIC_18 },
    { name, FONT_KEY_GOTHIC_18 },
  };
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    timeline_line(card, BOTTOM_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
}

static void prv_draw_reps_of_started_set(
  GContext *ctx,
  GRect card,
  const Turn *turn,
  const TimelineView *view,
  uint8_t reps_asked_for,
  uint32_t now,
  GColor color
) {
  char set[WORKOUTS_TEXT_SET_SIZE];
  workouts_text_format_set(set, turn->set);
  prv_draw_lifter_and_set(ctx, card, turn->lifter, set, color);
  if (view->answers_other_than_reps) {
    prv_draw_large_words(ctx, card, "sit out", color);
  } else {
    prv_draw_reps(ctx, card, view->reps, reps_asked_for, color);
  }
  StartedSet started_set;
  if (!workouts_started_set(&s_session, &s_workouts, &started_set)) {
    return;
  }
  char lasted[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(
    lasted,
    now > started_set.started_at ? now - started_set.started_at : 0
  );
  text_line_draw(
    ctx,
    lasted,
    FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM,
    timeline_line(card, TIMER_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
}

static void prv_draw_change_of_entry(
  GContext *ctx,
  GRect card,
  const Entry *entry,
  const TimelineView *view,
  uint8_t reps_asked_for,
  GColor color
) {
  char set[WORKOUTS_TEXT_SET_SIZE] = "";
  if (entry->kind == EntrySet) {
    workouts_text_format_set(set, entry->set);
  }
  prv_draw_lifter_and_set(ctx, card, entry->lifter, set, color);
  if (entry->kind == EntrySitOut || view->answers_other_than_reps) {
    prv_draw_large_words(ctx, card, "take back", color);
  } else {
    prv_draw_reps(ctx, card, view->reps, reps_asked_for, color);
  }
  prv_draw_exercise_and_load(ctx, card, entry->exercise, entry->lifter, color);
}

static void prv_draw_wearer(
  GContext *ctx,
  GRect card,
  const Stop *stop,
  WearerAnswer chosen,
  GColor color,
  GColor fill
) {
  text_line_draw(
    ctx,
    "Who has the watch on?",
    FONT_KEY_GOTHIC_18_BOLD,
    timeline_line(card, HEAD_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    const char *name = s_session.lifter_names[lifter];
    GRect line = timeline_line(card, 43 + lifter * NAME_ROW_HEIGHT);
    line.origin.x += NAME_BOX_PADDING;
    line.size.w -= 2 * NAME_BOX_PADDING;
    bool is_chosen = chosen.has_lifter && lifter == chosen.lifter;
    if (is_chosen) {
      GRect box = GRect(
        line.origin.x - NAME_BOX_PADDING,
        line.origin.y - NAME_BOX_PADDING,
        text_line_width(name, FONT_KEY_GOTHIC_24_BOLD) + 2 * NAME_BOX_PADDING,
        text_line_cap_height(FONT_KEY_GOTHIC_24_BOLD) + 2 * NAME_BOX_PADDING
      );
      graphics_context_set_fill_color(ctx, color);
      graphics_fill_rect(ctx, box, 4, GCornersAll);
    }
    text_line_draw(
      ctx,
      name,
      FONT_KEY_GOTHIC_24_BOLD,
      line,
      GTextAlignmentLeft,
      is_chosen ? fill : color
    );
  }
  uint8_t exercise;
  if (!chosen.has_lifter) {
    prv_draw_bottom(ctx, card, "Up or Down to choose", color);
  } else if (timeline_stop_exercise(stop, &exercise)) {
    char first[sizeof("first: ") + SESSION_EXERCISE_NAME_SIZE];
    snprintf(first, sizeof(first), "first: %s", s_session.exercises[exercise].name);
    prv_draw_bottom(ctx, card, first, color);
  }
}

static void prv_draw_finish(GContext *ctx, GRect card, GColor color) {
  char sets[WORKOUTS_TEXT_SETS_OF_SESSION_SIZE];
  workouts_text_format_sets_of_session(sets, &s_session, &s_workouts);
  text_line_draw(
    ctx,
    sets,
    FONT_KEY_GOTHIC_24,
    timeline_line(card, HEAD_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
  prv_draw_large_words(ctx, card, "Finish?", color);
  Turn turn;
  bool has_sets_left = workouts_turn(&s_session, &s_workouts, &turn);
  prv_draw_bottom(ctx, card, has_sets_left ? "Back: keep lifting" : "Back: not yet", color);
}

void timeline_question_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
) {
  const Stop *stop = &timeline->stops[view->cursor];
  StopPlace place = timeline_stop_place(timeline, view->cursor);
  GColor fill = timeline_place_color(place);
  GColor color = timeline_color_on_place(place);
  graphics_context_set_fill_color(ctx, fill);
  graphics_fill_rect(ctx, card, 0, GCornerNone);
  switch (view->question) {
    case QuestionNone:
      break;
    case QuestionRepsOfStartedSet:
      prv_draw_reps_of_started_set(
        ctx,
        card,
        &stop->turn,
        view,
        timeline_view_reps_asked_for(&s_session, stop),
        now,
        color
      );
      break;
    case QuestionRepsOfEnteredSet:
    case QuestionTakeBackSitOut:
      prv_draw_change_of_entry(
        ctx,
        card,
        &stop->entry,
        view,
        timeline_view_reps_asked_for(&s_session, stop),
        color
      );
      break;
    case QuestionWearer:
      prv_draw_wearer(ctx, card, stop, view->wearer, color, fill);
      break;
    case QuestionFinish:
      prv_draw_finish(ctx, card, color);
      break;
  }
}
