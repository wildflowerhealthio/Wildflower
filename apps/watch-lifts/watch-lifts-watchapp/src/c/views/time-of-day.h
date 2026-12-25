#pragma once

#include <pebble.h>

// The time of day at at, seconds since the epoch, as the watch's clock is set
// to show it: "17:02", "5:02".
#define TIME_OF_DAY_SIZE sizeof("12:34")
void time_of_day_format(char text[TIME_OF_DAY_SIZE], uint32_t at);
