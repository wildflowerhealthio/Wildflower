#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// The session: the planned workouts of the one or two lifters sharing a bar,
// as the phone's settings page sends them before they lift. The lifters are
// on the same workout, so the session has one list of exercises, in the order
// performed, and at each exercise what each lifter is asked for. Kept free of
// pebble.h so the host tests build it.

// The caps. watch-lifts-core-js's Session carries the same numbers, and
// test/session-wire.test.ts holds the two together.
#define SESSION_MAX_LIFTERS 2
#define SESSION_MAX_EXERCISES 6
#define SESSION_MAX_SETS 8
// Of a set, asked for or entered: a lifter can do more than asked for.
#define SESSION_MAX_REPS 99
// Names are UTF-8, NUL included; the phone cuts a longer one at a character.
#define SESSION_LIFTER_NAME_SIZE 12
#define SESSION_EXERCISE_NAME_SIZE 20
// The id the settings page mints for each session it sends. The watch only
// compares it and sends it back with the finished workouts.
#define SESSION_ID_SIZE 8

// The unit of every load in a session, and of its bar: one bar, one unit.
// Strength's Load units, UCUM [lb_av] and kg.
typedef enum {
  LoadUnitPound = 0,
  LoadUnitKilogram = 1,
} LoadUnit;

// A load in halves of the session's unit: 60 lb is 120, 42.5 kg is 85.
typedef struct {
  uint16_t halves;
} Load;

// The heaviest load a session may carry, 999.5.
#define SESSION_MAX_LOAD_HALVES 1999

// What one lifter is asked for at one exercise: sets x reps at a load.
// sets is 0 when the lifter's planned workout lacks the exercise; otherwise
// reps is at least 1.
typedef struct {
  Load load;
  uint8_t sets;
  uint8_t reps;
} PlannedExercise;

// One exercise of the session. The phone keeps its exercise id; the watch
// names it by its index in the session.
typedef struct {
  char name[SESSION_EXERCISE_NAME_SIZE];
  // What each lifter is asked for, by lifter index.
  PlannedExercise planned[SESSION_MAX_LIFTERS];
} SessionExercise;

typedef struct {
  uint8_t id[SESSION_ID_SIZE];
  LoadUnit unit;
  // The weight of the empty bar.
  Load bar;
  // 1 or 2. The first lifter goes first at every exercise.
  uint8_t lifter_count;
  char lifter_names[SESSION_MAX_LIFTERS][SESSION_LIFTER_NAME_SIZE];
  // 1 to SESSION_MAX_EXERCISES, in the order performed.
  uint8_t exercise_count;
  SessionExercise exercises[SESSION_MAX_EXERCISES];
} Session;

// What goes on each end of the bar for a load, in quarters of the session's
// unit: 7.5 lb a side is 30.
typedef struct {
  // The load is lighter than the bar; quarters is then 0 and the screen says
  // so in words.
  bool below_bar;
  uint16_t quarters;
} LoadPerSide;

LoadPerSide session_load_per_side(const Session *session, Load load);

// How many sets the session asks its lifters for, all together.
uint8_t session_set_count(const Session *session);

// The first lifter whose name is name. Returns false for a name no lifter
// has.
bool session_lifter_named(
  const Session *session,
  const char name[SESSION_LIFTER_NAME_SIZE],
  uint8_t *lifter
);

// Whether session is the one the page minted id for: the same session, sent
// again.
bool session_has_id(const Session *session, const uint8_t id[SESSION_ID_SIZE]);
