#pragma once

#include "session.h"

// The session as the watch words it, kept free of pebble.h so
// test/session-text.test.ts builds and runs it on the host. Every size fits
// the longest text its function writes, NUL included, for any load a Load
// holds, not only those within the session's cap.

// A load in the session's unit, without the unit: "60", "102.5".
#define SESSION_TEXT_LOAD_SIZE sizeof("32767.5")
void session_text_format_load(char text[SESSION_TEXT_LOAD_SIZE], Load load);

// A weight in quarters of the session's unit, without the unit: "45", "1.25".
#define SESSION_TEXT_QUARTERS_SIZE sizeof("16383.75")
void session_text_format_quarters(char text[SESSION_TEXT_QUARTERS_SIZE], uint16_t quarters);

// The session's unit and bar: "lb, 45 bar", "kg, 20 bar".
#define SESSION_TEXT_UNIT_AND_BAR_SIZE (sizeof("kg,  bar") + SESSION_TEXT_LOAD_SIZE)
void session_text_format_unit_and_bar(
  char text[SESSION_TEXT_UNIT_AND_BAR_SIZE],
  const Session *session
);

// What goes on each end of the bar for load: "7.5/side", "0/side" for the
// bar alone, and "less than the bar" for a load lighter than the bar.
#define SESSION_TEXT_PER_SIDE_SIZE sizeof("less than the bar")
void session_text_format_per_side(
  char text[SESSION_TEXT_PER_SIDE_SIZE],
  const Session *session,
  Load load
);
