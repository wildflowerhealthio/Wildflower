#include <pebble.h>

#include "log-line.h"
#include "plan.h"
#include "text-line.h"
#include "time-of-day.h"
#include "../rest.h"
#include "../state.h"
#include "../ui-constants.h"
#include "../workouts-text.h"

// Where the capitals of a line start, from its top, and of the one under it
// where the line is open.
#define LINE_CAP_TOP 6
#define SECOND_CAP_TOP 30
// Of a lifter's name on a row of its own.
#define WEARER_CAP_TOP 9
// And of a set's times, by whether its reps are being changed.
#define TIMES_CAP_TOP 57
#define TIMES_UNDER_CHANGED_CAP_TOP 69

static void prv_draw_quiet(GContext *ctx, GRect area, const char *text, GTextAlignment alignment) {
  text_line_draw(
    ctx,
    text,
    FONT_KEY_GOTHIC_18,
    text_line_in(area, LINE_CAP_TOP),
    alignment,
    QUIET_TEXT_COLOR
  );
}

// What the lifters are changing the line to, in large type under what it is.
static void prv_draw_answer(GContext *ctx, GRect area, const char *answer) {
  const SetText settings[] = {
    { answer, FONT_KEY_GOTHIC_28_BOLD },
    { answer, FONT_KEY_GOTHIC_24_BOLD },
  };
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    text_line_in(area, SECOND_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
}

static void prv_draw_plan(GContext *ctx, GRect area) {
  prv_draw_quiet(ctx, area, "Plan from phone", GTextAlignmentLeft);
  if (s_session_arrived_at > 0) {
    char arrived_at[TIME_OF_DAY_SIZE];
    time_of_day_format(arrived_at, s_session_arrived_at);
    prv_draw_quiet(ctx, area, arrived_at, GTextAlignmentRight);
  }
  if (area.size.h > LOG_LINE_HEIGHT) {
    plan_draw(
      ctx,
      GRect(
        area.origin.x,
        area.origin.y + LOG_LINE_HEIGHT,
        area.size.w,
        area.size.h - LOG_LINE_HEIGHT
      )
    );
  }
}

// Both lifters under what is asked, the one chosen so far on a paler band.
static void prv_draw_wearer_asked(GContext *ctx, GRect area, const WearerAnswer *wearer) {
  text_line_draw(
    ctx,
    "Who has the watch on?",
    FONT_KEY_GOTHIC_18_BOLD,
    text_line_in(area, LINE_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
  GRect row = GRect(area.origin.x, area.origin.y + LOG_LINE_HEIGHT, area.size.w, LOG_CHOICE_HEIGHT);
  for (uint8_t lifter = 0; lifter < s_session.lifter_count; lifter++) {
    if (wearer->has_lifter && wearer->lifter == lifter) {
      graphics_context_set_fill_color(ctx, PAST_COLOR);
      graphics_fill_rect(ctx, row, 0, GCornerNone);
    }
    text_line_draw(
      ctx,
      s_session.lifter_names[lifter],
      FONT_KEY_GOTHIC_24_BOLD,
      text_line_in(row, WEARER_CAP_TOP),
      GTextAlignmentLeft,
      GColorBlack
    );
    row.origin.y += row.size.h;
  }
}

static void prv_draw_wearer(GContext *ctx, GRect area, const LogView *changed_in) {
  if (changed_in != NULL) {
    prv_draw_wearer_asked(ctx, area, &changed_in->wearer);
    return;
  }
  uint8_t wearer;
  if (!workouts_wearer(&s_session, &s_workouts, &wearer)) {
    prv_draw_quiet(ctx, area, "Who has the watch on?", GTextAlignmentLeft);
    return;
  }
  const char *name = s_session.lifter_names[wearer];
  char in_full[SESSION_LIFTER_NAME_SIZE + sizeof(" wears the watch")];
  snprintf(in_full, sizeof(in_full), "%s wears the watch", name);
  char in_short[SESSION_LIFTER_NAME_SIZE + sizeof(" wears it")];
  snprintf(in_short, sizeof(in_short), "%s wears it", name);
  const SetText settings[] = {
    { in_full, FONT_KEY_GOTHIC_18 },
    { in_short, FONT_KEY_GOTHIC_18 },
  };
  text_line_draw_first_fitting(
    ctx,
    settings,
    ARRAY_LENGTH(settings),
    text_line_in(area, LINE_CAP_TOP),
    GTextAlignmentLeft,
    QUIET_TEXT_COLOR
  );
}

static void prv_draw_sit_out(GContext *ctx, GRect area, const Entry *entry, bool is_changed) {
  char text[SESSION_LIFTER_NAME_SIZE + sizeof(" sat out")];
  snprintf(text, sizeof(text), "%s sat out", s_session.lifter_names[entry->lifter]);
  prv_draw_quiet(ctx, area, text, GTextAlignmentLeft);
  if (is_changed) {
    prv_draw_answer(ctx, area, "undo sit-out?");
  }
}

// SKETCH (#1936). "took 4:09" for a warm-up, which can be longer than a set.
static void prv_format_warm_up_took(char text[sizeof("took 999:59")], uint16_t took_seconds) {
  if (took_seconds == 0) {
    snprintf(text, sizeof("took 999:59"), "not timed");
    return;
  }
  snprintf(text, sizeof("took 999:59"), "took %u:%02u", took_seconds / 60u, took_seconds % 60u);
}

// SKETCH (#1936). A warm-up entered: a line like a set's, with "warm-up" where
// the reps are; open under the cursor with how long it took and the rest before
// it; and asked about, only whether to take it back.
static void prv_draw_warm_up(
  GContext *ctx,
  GRect area,
  const Entry *entry,
  bool has_cursor,
  bool is_changed
) {
  const char *name = s_session.lifter_names[entry->lifter];
  if (!has_cursor) {
    const SetPair pair = {
      { name, FONT_KEY_GOTHIC_18_BOLD },
      { "warm-up", FONT_KEY_GOTHIC_18 },
    };
    text_line_draw_first_fitting_pair(
      ctx,
      &pair,
      1,
      text_line_in(area, LINE_CAP_TOP),
      QUIET_TEXT_COLOR,
      QUIET_TEXT_COLOR
    );
    return;
  }
  const char *beside_name = is_changed ? "" : "warm-up";
  const SetPair pairs[] = {
    { { name, FONT_KEY_GOTHIC_24_BOLD }, { beside_name, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { beside_name, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { beside_name, FONT_KEY_GOTHIC_18 } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    text_line_in(area, LINE_CAP_TOP),
    GColorBlack,
    GColorBlack
  );
  if (is_changed) {
    prv_draw_answer(ctx, area, "undo warm-up?");
    // It is offered again only before the lifter's first set there.
    const WorkoutExercise *at_exercise =
      &s_workouts.workouts[entry->lifter].exercises[entry->exercise];
    if (!at_exercise->sat_out && at_exercise->entered_set_count == 0) {
      text_line_draw(
        ctx,
        "to do it again",
        FONT_KEY_GOTHIC_18,
        text_line_in(area, TIMES_UNDER_CHANGED_CAP_TOP),
        GTextAlignmentLeft,
        GColorBlack
      );
    }
    return;
  }
  GRect line = text_line_in(area, SECOND_CAP_TOP + 4);
  char took[sizeof("took 999:59")];
  prv_format_warm_up_took(took, entry->warm_up_took_seconds);
  text_line_draw(ctx, took, FONT_KEY_GOTHIC_18, line, GTextAlignmentLeft, GColorBlack);
  uint32_t seconds_rested;
  if (!rest_before_entered_set(&s_session, &s_workouts, entry, &seconds_rested)) {
    return;
  }
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, seconds_rested);
  char rest[sizeof("rest ") + WORKOUTS_TEXT_DURATION_SIZE];
  snprintf(rest, sizeof(rest), "rest %s", duration);
  text_line_draw(ctx, rest, FONT_KEY_GOTHIC_18, line, GTextAlignmentRight, GColorBlack);
}

static uint8_t prv_reps_asked_for(const Entry *entry) {
  return s_session.exercises[entry->exercise].planned[entry->lifter].reps;
}

static void prv_draw_set(GContext *ctx, GRect area, const Entry *entry) {
  uint8_t reps_asked_for = prv_reps_asked_for(entry);
  bool fell_short = entry->reps < reps_asked_for;
  char reps[WORKOUTS_TEXT_REPS_OF_SIZE];
  workouts_text_format_reps_of(reps, entry->reps, reps_asked_for);
  const SetPair pair = {
    { s_session.lifter_names[entry->lifter], FONT_KEY_GOTHIC_18_BOLD },
    { reps, fell_short ? FONT_KEY_GOTHIC_18_BOLD : FONT_KEY_GOTHIC_18 },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    &pair,
    1,
    text_line_in(area, LINE_CAP_TOP),
    QUIET_TEXT_COLOR,
    fell_short ? SHORT_SET_COLOR : QUIET_TEXT_COLOR
  );
}

// How long the set took, and the rest before it where that is known.
static void prv_draw_times(GContext *ctx, GRect line, const Entry *entry) {
  char took[WORKOUTS_TEXT_TOOK_SIZE];
  workouts_text_format_took(took, entry->took_seconds);
  text_line_draw(ctx, took, FONT_KEY_GOTHIC_18, line, GTextAlignmentLeft, GColorBlack);
  uint32_t seconds_rested;
  if (!rest_before_entered_set(&s_session, &s_workouts, entry, &seconds_rested)) {
    return;
  }
  char duration[WORKOUTS_TEXT_DURATION_SIZE];
  workouts_text_format_duration(duration, seconds_rested);
  char rest[sizeof("rest ") + WORKOUTS_TEXT_DURATION_SIZE];
  snprintf(rest, sizeof(rest), "rest %s", duration);
  text_line_draw(ctx, rest, FONT_KEY_GOTHIC_18, line, GTextAlignmentRight, GColorBlack);
}

// A set with the cursor on it. changed_in is NULL unless its reps are being
// changed.
static void prv_draw_open_set(
  GContext *ctx,
  GRect area,
  const Entry *entry,
  const LogView *changed_in
) {
  const char *name = s_session.lifter_names[entry->lifter];
  bool offers_undo = changed_in != NULL && changed_in->answers_other_than_reps;
  char set_number[WORKOUTS_TEXT_SET_SIZE];
  workouts_text_format_set(set_number, entry->set);
  // While Up and Down count, the line says what they change in place of which
  // set it is: the reps, with the set's time kept, or nothing beside the undo.
  const char *beside_name = set_number;
  if (offers_undo) {
    beside_name = "";
  } else if (changed_in != NULL) {
    beside_name = "change reps";
  }
  const SetPair pairs[] = {
    { { name, FONT_KEY_GOTHIC_24_BOLD }, { beside_name, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { beside_name, FONT_KEY_GOTHIC_24 } },
    { { name, FONT_KEY_GOTHIC_18_BOLD }, { beside_name, FONT_KEY_GOTHIC_18 } },
  };
  text_line_draw_first_fitting_pair(
    ctx,
    pairs,
    ARRAY_LENGTH(pairs),
    text_line_in(area, LINE_CAP_TOP),
    GColorBlack,
    GColorBlack
  );
  if (offers_undo) {
    prv_draw_answer(ctx, area, "undo this set?");
    // A lifter who has since sat the exercise out is offered no set there.
    if (!s_workouts.workouts[entry->lifter].exercises[entry->exercise].sat_out) {
      text_line_draw(
        ctx,
        "to do it again",
        FONT_KEY_GOTHIC_18,
        text_line_in(area, TIMES_UNDER_CHANGED_CAP_TOP),
        GTextAlignmentLeft,
        GColorBlack
      );
    }
    return;
  }
  uint8_t reps_asked_for = prv_reps_asked_for(entry);
  char reps[WORKOUTS_TEXT_REPS_OF_ASKED_FOR_SIZE];
  workouts_text_format_reps_of_asked_for(
    reps,
    changed_in != NULL ? changed_in->reps : entry->reps,
    reps_asked_for
  );
  if (changed_in != NULL) {
    prv_draw_answer(ctx, area, reps);
    prv_draw_times(ctx, text_line_in(area, TIMES_UNDER_CHANGED_CAP_TOP), entry);
    return;
  }
  text_line_draw(
    ctx,
    reps,
    FONT_KEY_GOTHIC_24_BOLD,
    text_line_in(area, SECOND_CAP_TOP),
    GTextAlignmentLeft,
    entry->reps < reps_asked_for ? SHORT_SET_COLOR : GColorBlack
  );
  prv_draw_times(ctx, text_line_in(area, TIMES_CAP_TOP), entry);
}

static void prv_draw_heading_name(GContext *ctx, GRect area, uint8_t exercise) {
  text_line_draw(
    ctx,
    s_session.exercises[exercise].name,
    FONT_KEY_GOTHIC_18_BOLD,
    text_line_in(area, LINE_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
}

void log_line_draw_heading(GContext *ctx, GRect area, uint8_t exercise) {
  graphics_context_set_fill_color(ctx, GColorLightGray);
  graphics_fill_rect(ctx, area, 0, GCornerNone);
  prv_draw_heading_name(ctx, area, exercise);
}

static void prv_draw_finished(GContext *ctx, GRect area) {
  text_line_draw(
    ctx,
    "Finished",
    FONT_KEY_GOTHIC_18_BOLD,
    text_line_in(area, LINE_CAP_TOP),
    GTextAlignmentLeft,
    GColorBlack
  );
  char ended_at[TIME_OF_DAY_SIZE];
  time_of_day_format(ended_at, workouts_ended_at(&s_workouts));
  prv_draw_quiet(ctx, area, ended_at, GTextAlignmentRight);
}

void log_line_draw(GContext *ctx, const LogView *view, uint16_t index, GRect area) {
  const LogLine *line = &view->log.lines[index];
  LogStop stop = log_view_stop(view);
  bool has_cursor = stop.kind == StopLine && stop.index == index;
  const LogView *changed_in = has_cursor && view->edit != EditNothing ? view : NULL;
  switch (line->kind) {
    case LinePlan:
      prv_draw_plan(ctx, area);
      break;
    case LineWearer:
      prv_draw_wearer(ctx, area, changed_in);
      break;
    case LineExercise:
      if (has_cursor) {
        prv_draw_heading_name(ctx, area, line->exercise);
      } else {
        log_line_draw_heading(ctx, area, line->exercise);
      }
      break;
    case LineEntry:
      if (line->entry.kind == EntryWarmUp) {
        prv_draw_warm_up(ctx, area, &line->entry, has_cursor, changed_in != NULL);
      } else if (line->entry.kind == EntrySitOut) {
        prv_draw_sit_out(ctx, area, &line->entry, changed_in != NULL);
      } else if (has_cursor) {
        prv_draw_open_set(ctx, area, &line->entry, changed_in);
      } else {
        prv_draw_set(ctx, area, &line->entry);
      }
      break;
    case LineFinished:
      prv_draw_finished(ctx, area);
      break;
  }
}
