#pragma once

#include <pebble.h>

#include "../session.h"

// Shows the question a session arriving while workouts are under way waits
// on, over whatever window is up: "New session from the phone. Keep entering
// this one?" Select, or Back, keeps the session held and its workouts; Select
// held discards them and takes session. While the question is already up,
// another session arriving becomes the one it would take.
void new_session_window_show(const Session *session);
