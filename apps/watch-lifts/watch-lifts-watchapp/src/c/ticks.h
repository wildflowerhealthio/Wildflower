#pragma once

// The app's one subscription to the tick service, which holds one handler
// for an app: every minute for the clock in the top line, and every second
// only while the window watches the seconds, so the watch is not woken each
// second for a screen that shows none.

typedef void (*TicksSecondHandler)(void *context);

// Starts the ticks, a minute apart. Main does, before the event loop.
void ticks_subscribe(void);

void ticks_unsubscribe(void);

// Calls handler with context every second from now on, in place of any
// handler watching before.
void ticks_watch_seconds(TicksSecondHandler handler, void *context);

// Back to a tick a minute. Does nothing when no handler is watching.
void ticks_stop_watching_seconds(void);
