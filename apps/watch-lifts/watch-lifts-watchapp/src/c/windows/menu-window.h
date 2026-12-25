#pragma once

#include <pebble.h>

// Pushes the menu Select held opens over the exercise window, its rows only
// those that can be done: "Take back", naming the latest entry, a set or a
// sit-out; a row for each lifter with sets left at the exercise under way to
// sit it out; and "Finish workout", which opens the finish window. Up and
// Down move, Select does the row and closes the menu, Back closes it.
Window *menu_window_push(void);
