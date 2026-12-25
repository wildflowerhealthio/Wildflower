#include <stdio.h>

#include "session-text.h"

void session_text_format_load(char text[SESSION_TEXT_LOAD_SIZE], Load load) {
  snprintf(text, SESSION_TEXT_LOAD_SIZE, "%u%s", load.halves / 2u, load.halves % 2 ? ".5" : "");
}

void session_text_format_quarters(char text[SESSION_TEXT_QUARTERS_SIZE], uint16_t quarters) {
  static const char *const fractions[] = { "", ".25", ".5", ".75" };
  snprintf(text, SESSION_TEXT_QUARTERS_SIZE, "%u%s", quarters / 4u, fractions[quarters % 4]);
}

void session_text_format_unit_and_bar(
  char text[SESSION_TEXT_UNIT_AND_BAR_SIZE],
  const Session *session
) {
  char bar[SESSION_TEXT_LOAD_SIZE];
  session_text_format_load(bar, session->bar);
  snprintf(
    text,
    SESSION_TEXT_UNIT_AND_BAR_SIZE,
    "%s, %s bar",
    session->unit == LoadUnitKilogram ? "kg" : "lb",
    bar
  );
}

void session_text_format_per_side(
  char text[SESSION_TEXT_PER_SIDE_SIZE],
  const Session *session,
  Load load
) {
  LoadPerSide per_side = session_load_per_side(session, load);
  if (per_side.below_bar) {
    snprintf(text, SESSION_TEXT_PER_SIDE_SIZE, "less than the bar");
    return;
  }
  char quarters[SESSION_TEXT_QUARTERS_SIZE];
  session_text_format_quarters(quarters, per_side.quarters);
  snprintf(text, SESSION_TEXT_PER_SIDE_SIZE, "%s/side", quarters);
}
