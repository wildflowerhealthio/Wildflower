// What the drivers of the persisted workouts share: the versions of the
// progress that earlier builds persisted.

#pragma once

#include <stdio.h>

#include "../src/c/workouts-persisted.h"

// Prints each earlier version and its size, space-separated, the first
// version first.
static inline void driver_print_earlier_progress_versions(void) {
  printf(
    "%d %d %d %d %d %d",
    WORKOUTS_PROGRESS_PERSISTED_VERSION_1,
    (int)WORKOUTS_PROGRESS_PERSISTED_VERSION_1_SIZE,
    WORKOUTS_PROGRESS_PERSISTED_VERSION_2,
    (int)WORKOUTS_PROGRESS_PERSISTED_VERSION_2_SIZE,
    WORKOUTS_PROGRESS_PERSISTED_VERSION_3,
    (int)WORKOUTS_PROGRESS_PERSISTED_VERSION_3_SIZE
  );
}
