#include <pebble.h>

#include "time-of-day.h"

void time_of_day_format(char text[TIME_OF_DAY_SIZE], uint32_t at) {
  time_t time_at = (time_t)at;
  char padded[TIME_OF_DAY_SIZE];
  strftime(padded, sizeof(padded), clock_is_24h_style() ? "%H:%M" : "%I:%M", localtime(&time_at));
  // A 12-hour clock's hour has no leading zero.
  bool has_leading_zero = !clock_is_24h_style() && padded[0] == '0';
  snprintf(text, TIME_OF_DAY_SIZE, "%s", has_leading_zero ? &padded[1] : padded);
}
