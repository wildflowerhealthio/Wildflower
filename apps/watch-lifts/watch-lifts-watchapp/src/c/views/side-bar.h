#pragma once

#include <pebble.h>

#include "../log-layout.h"
#include "../log-view.h"

// Draws the bar beside the log: yellow back in it, green at its end, and grey
// there while the lifters only wait for the phone. Level with what the cursor is on is an
// icon of what Select does, or none where it does nothing: an arrow starts
// something, a tick takes a choice or gives an answer, three dots change
// something. An arrow head by Up and by Down says each does something.
void side_bar_draw(GContext *ctx, const LogView *view, const LogLayout *layout, GRect bar);
