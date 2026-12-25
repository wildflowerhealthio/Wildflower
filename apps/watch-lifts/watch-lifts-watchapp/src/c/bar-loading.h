#pragma once

#include <stddef.h>
#include <stdint.h>

#include "session.h"

// Which plates to put on each side of the bar for a load: strength-core's
// BarLoading, with its common plates and its greedy rule, written again
// because the watch can't run it. test/bar-loading.test.ts holds the two
// together, over every load a session may carry; change the plates or the
// rule in both. Kept free of pebble.h so that test builds it on the host.

// How many weights of plate there are in the unit with the most, kilograms.
#define BAR_LOADING_MAX_PLATE_WEIGHTS 7
// How many pairs of each weight there are.
#define BAR_LOADING_PAIRS_OF_EACH 10

typedef enum {
  // The load is lighter than the empty bar.
  LoadBelowBar,
  // The load is the empty bar.
  BarOnly,
  PlatesPerSide,
} BarLoadingKind;

// The plates of one weight on one side.
typedef struct {
  // One plate's weight, in quarters of the session's unit: 2.5 lb is 10.
  uint8_t weight_quarters;
  // 1 to BAR_LOADING_PAIRS_OF_EACH.
  uint8_t count;
} PlatesOfWeight;

typedef struct {
  BarLoadingKind kind;
  // For PlatesPerSide: the plates for one side, heaviest first. None when the
  // load is above the bar by less than the lightest pair.
  PlatesOfWeight plates[BAR_LOADING_MAX_PLATE_WEIGHTS];
  size_t plate_weight_count;
  // For PlatesPerSide: what one side still lacks once the plates are on, in
  // quarters of the unit; 0 when they make the load exactly.
  uint16_t remainder_quarters;
} BarLoading;

// How to load the session's bar for load, the total with the bar.
BarLoading bar_loading_make(const Session *session, Load load);
