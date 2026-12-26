#pragma once

#include <pebble.h>

// The plan: what each lifter is asked for at each exercise of the session held.

// Draws what each lifter loads at exercise within line, "Ruth 95" at its left
// and "Chloe 105 lb" at its right; for a lifter alone, "95 lb". Where they don't
// both fit the unit goes, then the ends of the names.
void plan_draw_loads(GContext *ctx, GRect line, uint8_t exercise);

// Draws every exercise from the top of area down, LOG_PLAN_EXERCISE_HEIGHT each:
// its name with its sets and reps, and the loads under it.
void plan_draw(GContext *ctx, GRect area);
