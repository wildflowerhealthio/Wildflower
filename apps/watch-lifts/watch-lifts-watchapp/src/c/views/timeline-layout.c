#include <pebble.h>

#include "timeline-layout.h"

GColor timeline_place_color(StopPlace place) {
  switch (place) {
    case PastStop:
      return GColorChromeYellow;
    case CurrentStop:
      return GColorIslamicGreen;
    case StopToCome:
      return GColorVividCerulean;
  }
  return GColorWhite;
}

GColor timeline_color_on_place(StopPlace place) {
  return place == CurrentStop ? GColorWhite : GColorBlack;
}

GColor timeline_name_color(StopPlace place) {
  switch (place) {
    case PastStop:
      return GColorBlack;
    case CurrentStop:
      return GColorIslamicGreen;
    case StopToCome:
      return GColorCobaltBlue;
  }
  return GColorBlack;
}

GRect timeline_line(GRect area, int cap_top) {
  return GRect(
    area.origin.x + SIDE_MARGIN,
    area.origin.y + cap_top,
    area.size.w - 2 * SIDE_MARGIN + 1,
    0
  );
}
