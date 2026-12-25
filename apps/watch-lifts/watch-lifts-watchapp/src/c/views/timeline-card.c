#include <pebble.h>

#include "timeline-card.h"
#include "set-load.h"
#include "text-line.h"
#include "time-of-day.h"
#include "timeline-layout.h"
#include "../rest.h"
#include "../state.h"
#include "../workouts-text.h"

// Where the capitals of a set's lines start, from the top of the card.
#define EXERCISE_CAP_TOP 9
#define REST_WORD_CAP_TOP 27
#define REST_CAP_TOP 11
#define REST_UNDER_NAME_CAP_TOP 24
#define LIFTER_CAP_TOP 48
#define LOAD_CAP_TOP 75
#define REPS_CAP_TOP 77
#define BOTTOM_CAP_TOP 109
// And of the other cards'.
#define TITLE_CAP_TOP 11

#define GAP_BETWEEN 6

static const PlannedExercise *prv_planned(uint8_t exercise, uint8_t lifter) {
  return &s_session.exercises[exercise].planned[lifter];
}

static void prv_draw_exercise_name(GContext *ctx, GRect card, uint8_t exercise) {
  GRect line = timeline_line(card, EXERCISE_CAP_TOP);
  line.size.w -= NOTCH_WIDTH;
  text_line_draw(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}

// The top of a set: its exercise, and under it word, "rest", with how long at
// the right. The digits are as tall as both lines, or where the exercise's name
// needs the room, what is left under it.
static void prv_draw_exercise_and_rest(
  GContext *ctx,
  GRect card,
  uint8_t exercise,
  const char *word,
  uint32_t seconds_rested
) {
  prv_draw_exercise_name(ctx, card, exercise);
  text_line_draw(
    ctx,
    word,
    FONT_KEY_GOTHIC_18,
    timeline_line(card, REST_WORD_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
  char rested[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(rested, seconds_rested);
  int name_width = text_line_width(s_session.exercises[exercise].name, FONT_KEY_GOTHIC_18_BOLD);
  int large_width = text_line_width(rested, FONT_KEY_LECO_32_BOLD_NUMBERS);
  GRect large_line = timeline_line(card, REST_CAP_TOP);
  large_line.size.w -= NOTCH_WIDTH;
  if (name_width + GAP_BETWEEN + large_width <= large_line.size.w) {
    text_line_draw(
      ctx,
      rested,
      FONT_KEY_LECO_32_BOLD_NUMBERS,
      large_line,
      GTextAlignmentRight,
      GColorBlack
    );
    return;
  }
  GRect line_under_name = large_line;
  line_under_name.origin.y = card.origin.y + REST_UNDER_NAME_CAP_TOP;
  text_line_draw(
    ctx,
    rested,
    FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM,
    line_under_name,
    GTextAlignmentRight,
    GColorBlack
  );
}

// The top of a set with no rest to show: its exercise, and under it note.
static void prv_draw_exercise_and_note(
  GContext *ctx,
  GRect card,
  uint8_t exercise,
  const char *note
) {
  prv_draw_exercise_name(ctx, card, exercise);
  text_line_draw(
    ctx,
    note,
    FONT_KEY_GOTHIC_18_BOLD,
    timeline_line(card, REST_WORD_CAP_TOP),
    GTextAlignmentLeft,
    timeline_name_color(StopToCome)
  );
}

// A set's lifter, and at the right which set it is.
static void prv_draw_lifter_and_set(
  GContext *ctx,
  GRect card,
  uint8_t lifter,
  const char *set,
  StopPlace place
) {
  GRect line = timeline_line(card, LIFTER_CAP_TOP);
  text_line_draw(ctx, set, FONT_KEY_GOTHIC_24, line, GTextAlignmentRight, GColorBlack);
  line.size.w -= text_line_width(set, FONT_KEY_GOTHIC_24) + GAP_BETWEEN;
  const char *name = s_session.lifter_names[lifter];
  const SetText names[] = {
    { name, FONT_KEY_GOTHIC_24_BOLD },
    { name, FONT_KEY_GOTHIC_18_BOLD },
  };
  text_line_draw_first_fitting(
    ctx,
    names,
    ARRAY_LENGTH(names),
    line,
    GTextAlignmentLeft,
    timeline_name_color(place)
  );
}

// What Select does with a stop of another exercise, as the card says it.
static const char *prv_words_on_choosing(void) {
  return s_workouts.phase == WorkoutsNotStarted ? "start with this" : "do this now";
}

// Under a set's exercise, before it: the lifter's rest when it is now, and
// otherwise what Select does with it.
static void prv_draw_top_of_turn(
  GContext *ctx,
  GRect card,
  const Turn *turn,
  bool is_current,
  uint32_t now
) {
  Rest rest;
  if (is_current && rest_of_lifter(&s_session, &s_workouts, turn->lifter, &rest)) {
    prv_draw_exercise_and_rest(
      ctx,
      card,
      turn->exercise,
      workouts_text_rest_word(&rest, now),
      rest_seconds_rested(&rest, now)
    );
    return;
  }
  Turn current;
  bool is_at_exercise_under_way =
    workouts_turn(&s_session, &s_workouts, &current) && current.exercise == turn->exercise;
  const char *note = is_at_exercise_under_way ? "to come" : prv_words_on_choosing();
  prv_draw_exercise_and_note(ctx, card, turn->exercise, is_current ? "" : note);
}

static void prv_draw_turn(
  GContext *ctx,
  GRect card,
  const Turn *turn,
  StopPlace place,
  uint32_t now
) {
  prv_draw_top_of_turn(ctx, card, turn, place == CurrentStop, now);
  const PlannedExercise *planned = prv_planned(turn->exercise, turn->lifter);
  char set_of_sets[WORKOUTS_TEXT_SET_OF_SETS_SIZE];
  workouts_text_format_set_of_sets(set_of_sets, turn->set, planned->sets);
  prv_draw_lifter_and_set(ctx, card, turn->lifter, set_of_sets, place);
  set_load_draw_large(ctx, timeline_line(card, LOAD_CAP_TOP), &s_session, planned);
  set_load_draw_plates(ctx, timeline_line(card, BOTTOM_CAP_TOP), &s_session, planned->load);
}

static void prv_draw_entry(GContext *ctx, GRect card, const Entry *entry) {
  uint32_t seconds_rested;
  if (rest_before_entered_set(&s_session, &s_workouts, entry, &seconds_rested)) {
    prv_draw_exercise_and_rest(ctx, card, entry->exercise, "rest", seconds_rested);
  } else {
    prv_draw_exercise_and_note(ctx, card, entry->exercise, "");
  }
  GRect reps_line = timeline_line(card, REPS_CAP_TOP);
  if (entry->kind == EntrySitOut) {
    prv_draw_lifter_and_set(ctx, card, entry->lifter, "", PastStop);
    text_line_draw(
      ctx,
      "sat out",
      FONT_KEY_GOTHIC_24_BOLD,
      reps_line,
      GTextAlignmentLeft,
      GColorBlack
    );
    return;
  }
  char set[WORKOUTS_TEXT_SET_SIZE];
  workouts_text_format_set(set, entry->set);
  prv_draw_lifter_and_set(ctx, card, entry->lifter, set, PastStop);

  uint8_t reps_asked_for = prv_planned(entry->exercise, entry->lifter)->reps;
  char reps[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE];
  workouts_text_format_reps_of_asked_for(reps, entry->reps, reps_asked_for);
  text_line_draw(
    ctx,
    reps,
    FONT_KEY_GOTHIC_24_BOLD,
    reps_line,
    GTextAlignmentLeft,
    entry->reps < reps_asked_for ? SHORT_SET_COLOR : GColorBlack
  );
  char took[WORKOUTS_TEXT_TOOK_SIZE];
  workouts_text_format_took(took, entry->took_seconds);
  text_line_draw(
    ctx,
    took,
    FONT_KEY_GOTHIC_18,
    timeline_line(card, BOTTOM_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
}

// The name of the exercise or of the card's own, clear of the notch.
static void prv_draw_title(GContext *ctx, GRect card, const char *title) {
  const SetText titles[] = {
    { title, FONT_KEY_GOTHIC_28_BOLD },
    { title, FONT_KEY_GOTHIC_24_BOLD },
    { title, FONT_KEY_GOTHIC_18_BOLD },
  };
  GRect line = timeline_line(card, TITLE_CAP_TOP);
  line.size.w -= NOTCH_WIDTH;
  text_line_draw_first_fitting(
    ctx,
    titles,
    ARRAY_LENGTH(titles),
    line,
    GTextAlignmentLeft,
    GColorBlack
  );
}

static void prv_draw_words_at_bottom(
  GContext *ctx,
  GRect card,
  const char *words,
  const char *font_key,
  GColor color
) {
  text_line_draw(
    ctx,
    words,
    font_key,
    timeline_line(card, BOTTOM_CAP_TOP),
    GTextAlignmentLeft,
    color
  );
}

// An exercise already begun, or under way: under each lifter's name, the reps
// of their sets.
static void prv_draw_sets_entered(GContext *ctx, GRect card, uint8_t exercise) {
  int cap_top = 37;
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    text_line_draw(
      ctx,
      s_session.lifter_names[lifter],
      FONT_KEY_GOTHIC_18,
      timeline_line(card, cap_top),
      GTextAlignmentLeft,
      QUIET_TEXT_COLOR
    );
    char entered_reps[WORKOUTS_TEXT_ENTERED_REPS_SIZE];
    workouts_text_format_entered_reps(entered_reps, &s_session, &s_workouts, exercise, lifter);
    const SetText reps[] = {
      { entered_reps, FONT_KEY_GOTHIC_24_BOLD },
      { entered_reps, FONT_KEY_GOTHIC_18_BOLD },
      { entered_reps, FONT_KEY_GOTHIC_14_BOLD },
    };
    text_line_draw_first_fitting(
      ctx,
      reps,
      ARRAY_LENGTH(reps),
      timeline_line(card, cap_top + 18),
      GTextAlignmentLeft,
      GColorBlack
    );
    cap_top += 44;
  }
}

// The type each lifter's name and what they have left are set in, side by side.
typedef struct {
  const char *name_font_key;
  const char *left_font_key;
} SetsLeftFonts;

static bool prv_sets_left_fit(uint8_t exercise, int width, const SetsLeftFonts *fonts) {
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    char left[WORKOUTS_TEXT_LEFT_AT_EXERCISE_SIZE];
    workouts_text_format_left_at_exercise(left, &s_session, &s_workouts, exercise, lifter);
    int name_width = text_line_width(s_session.lifter_names[lifter], fonts->name_font_key);
    if (name_width + GAP_BETWEEN + text_line_width(left, fonts->left_font_key) > width) {
      return false;
    }
  }
  return true;
}

// An exercise to come: each lifter's name, and at the right what they have
// left there, or under it where the names are too long.
static void prv_draw_sets_left(GContext *ctx, GRect card, uint8_t exercise) {
  static const SetsLeftFonts large = { FONT_KEY_GOTHIC_24, FONT_KEY_GOTHIC_24_BOLD };
  static const SetsLeftFonts small = { FONT_KEY_GOTHIC_18, FONT_KEY_GOTHIC_18_BOLD };
  int width = timeline_line(card, 0).size.w;
  const SetsLeftFonts *fonts = prv_sets_left_fit(exercise, width, &large) ? &large : &small;
  bool is_stacked = !prv_sets_left_fit(exercise, width, fonts);
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    GRect name_line = timeline_line(card, is_stacked ? 36 + lifter * 34 : 44 + lifter * 28);
    GRect left_line = name_line;
    left_line.origin.y += is_stacked ? 15 : 0;
    char left[WORKOUTS_TEXT_LEFT_AT_EXERCISE_SIZE];
    workouts_text_format_left_at_exercise(left, &s_session, &s_workouts, exercise, lifter);
    text_line_draw(
      ctx,
      s_session.lifter_names[lifter],
      fonts->name_font_key,
      name_line,
      GTextAlignmentLeft,
      QUIET_TEXT_COLOR
    );
    text_line_draw(
      ctx,
      left,
      fonts->left_font_key,
      left_line,
      is_stacked ? GTextAlignmentLeft : GTextAlignmentRight,
      GColorBlack
    );
  }
  prv_draw_words_at_bottom(
    ctx,
    card,
    prv_words_on_choosing(),
    FONT_KEY_GOTHIC_18_BOLD,
    timeline_name_color(StopToCome)
  );
}

static void prv_draw_start(GContext *ctx, GRect card) {
  prv_draw_title(ctx, card, "Start");
  GRect first_line = timeline_line(card, 43);
  GRect second_line = timeline_line(card, 69);
  char bottom[SESSION_TEXT_UNIT_AND_BAR_SIZE];
  if (s_workouts.phase == WorkoutsNotStarted) {
    for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
      text_line_draw(
        ctx,
        s_session.lifter_names[lifter],
        FONT_KEY_GOTHIC_24_BOLD,
        lifter == 0 ? first_line : second_line,
        GTextAlignmentLeft,
        GColorBlack
      );
    }
    session_text_format_unit_and_bar(bottom, &s_session);
  } else {
    uint8_t wearer;
    bool has_wearer = workouts_wearer(&s_session, &s_workouts, &wearer);
    text_line_draw(
      ctx,
      "The watch is on",
      FONT_KEY_GOTHIC_18,
      first_line,
      GTextAlignmentLeft,
      QUIET_TEXT_COLOR
    );
    text_line_draw(
      ctx,
      has_wearer ? s_session.lifter_names[wearer] : "nobody has said",
      FONT_KEY_GOTHIC_24_BOLD,
      second_line,
      GTextAlignmentLeft,
      GColorBlack
    );
    char started_at[TIME_OF_DAY_SIZE];
    time_of_day_format(started_at, s_workouts.started_at);
    snprintf(bottom, sizeof(bottom), "started %s", started_at);
  }
  prv_draw_words_at_bottom(ctx, card, bottom, FONT_KEY_GOTHIC_18, GColorBlack);
}

static void prv_draw_finish(GContext *ctx, GRect card) {
  prv_draw_title(ctx, card, "Finish");
  char sets[WORKOUTS_TEXT_SETS_OF_SESSION_SIZE];
  workouts_text_format_sets_of_session(sets, &s_session, &s_workouts);
  text_line_draw(
    ctx,
    sets,
    FONT_KEY_GOTHIC_24,
    timeline_line(card, 45),
    GTextAlignmentLeft,
    GColorBlack
  );
  Turn turn;
  if (workouts_turn(&s_session, &s_workouts, &turn)) {
    prv_draw_words_at_bottom(
      ctx,
      card,
      "ends the workout here",
      FONT_KEY_GOTHIC_18,
      QUIET_TEXT_COLOR
    );
  }
}

void timeline_card_draw(
  GContext *ctx,
  const Timeline *timeline,
  const TimelineView *view,
  GRect card,
  uint32_t now
) {
  const Stop *stop = &timeline->stops[view->cursor];
  StopPlace place = timeline_stop_place(timeline, view->cursor);
  switch (stop->kind) {
    case StopStart:
      prv_draw_start(ctx, card);
      break;
    case StopExercise:
      prv_draw_title(ctx, card, s_session.exercises[stop->exercise].name);
      if (place == PastStop) {
        prv_draw_sets_entered(ctx, card, stop->exercise);
      } else {
        prv_draw_sets_left(ctx, card, stop->exercise);
      }
      break;
    case StopEntry:
      prv_draw_entry(ctx, card, &stop->entry);
      break;
    case StopTurn:
      prv_draw_turn(ctx, card, &stop->turn, place, now);
      break;
    case StopFinish:
      prv_draw_finish(ctx, card);
      break;
  }
}
