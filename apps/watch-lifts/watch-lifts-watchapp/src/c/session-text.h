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
