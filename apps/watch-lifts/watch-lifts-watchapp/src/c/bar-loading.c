#include "bar-loading.h"

// The plates of a unit, in quarters of it, heaviest first.
static const uint8_t s_pound_plates[] = { 45 * 4, 35 * 4, 25 * 4, 10 * 4, 5 * 4, 10 };
static const uint8_t s_kilogram_plates[] = { 25 * 4, 20 * 4, 15 * 4, 10 * 4, 5 * 4, 10, 5 };

BarLoading bar_loading_make(const Session *session, Load load) {
  LoadPerSide per_side = session_load_per_side(session, load);
  if (per_side.below_bar) {
    return (BarLoading){ .kind = LoadBelowBar };
  }
  if (per_side.quarters == 0) {
    return (BarLoading){ .kind = BarOnly };
  }
  bool in_kilograms = session->unit == LoadUnitKilogram;
  const uint8_t *weights = in_kilograms ? s_kilogram_plates : s_pound_plates;
  size_t weight_count = in_kilograms ? sizeof(s_kilogram_plates) : sizeof(s_pound_plates);

  // Greedy: as many of each weight as fit and there are, the heaviest first.
  BarLoading loading = { .kind = PlatesPerSide, .remainder_quarters = per_side.quarters };
  for (size_t i = 0; i < weight_count; i++) {
    uint16_t fitting = loading.remainder_quarters / weights[i];
    uint8_t count =
      fitting < BAR_LOADING_PAIRS_OF_EACH ? (uint8_t)fitting : BAR_LOADING_PAIRS_OF_EACH;
    if (count > 0) {
      loading.plates[loading.plate_weight_count++] =
        (PlatesOfWeight){ .weight_quarters = weights[i], .count = count };
      loading.remainder_quarters -= (uint16_t)(count * weights[i]);
    }
  }
  return loading;
}
