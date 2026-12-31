#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "session.h"
#include "workouts.h"

// The rest rule: a lifter rests from the end of their last set, or of a
// warm-up since, to the start of their next set or warm-up, and how long is
// enough. Read from the sets every time, as the
// turn is, so nothing stores a rest or starts one. No pebble.h and no clock of
// its own: the caller passes now, and the host tests drive it
// (test/rest.test.ts).

// StrongLifts' rests after a hard set and after a failed one. The watch can't
// tell an easy set, StrongLifts' 90 seconds, from a hard one.
#define REST_SECONDS_AFTER_MET_SET 180
#define REST_SECONDS_AFTER_SHORT_SET 300

// A lifter's rest, still running.
typedef struct {
  uint8_t lifter;
  // When the lifter's own latest set or warm-up was entered, at whichever
  // exercise, in seconds since the epoch. The screen counts up from it.
  uint32_t since;
  // Whether it is from a warm-up: it is then never long enough, and nothing
  // vibrates for it.
  bool is_after_warm_up;
  // How long is enough, after a set: REST_SECONDS_AFTER_MET_SET when it
  // reached the reps asked for, REST_SECONDS_AFTER_SHORT_SET when it fell
  // short. 0 after a warm-up.
  uint16_t length_seconds;
} Rest;

// Returns false unless workouts are under way, when lifter has entered neither
// a set nor a warm-up yet, and while a set or warm-up of theirs is.
bool rest_of_lifter(const Session *session, const Workouts *workouts, uint8_t lifter, Rest *rest);

// The rest of the lifter whose turn it is. Returns false where rest_of_lifter
// does, and when no turn is left.
bool rest_before_turn(const Session *session, const Workouts *workouts, Rest *rest);

// How long rest has run at now. 0 while the watch's clock, set back, is
// before since.
uint32_t rest_seconds_rested(const Rest *rest, uint32_t now);

// Whether rest has run its length at now.
bool rest_rested_enough(const Rest *rest, uint32_t now);

// How long the lifter of entry, a set or a warm-up, had rested when they
// started it, since their set or warm-up before. Returns false when that is
// not known: for their first, for one whose took_seconds, and so its start, is
// not known, and for a sit-out.
bool rest_before_entered_set(
  const Session *session,
  const Workouts *workouts,
  const Entry *entry,
  uint32_t *seconds
);

// When the watch vibrates: once, at since + length_seconds. Returns false
// when there is no rest, which there is not while a set is under way, for a
// rest after a warm-up, and when
// the rest was already over at the last entry (workouts_last_entered_at is at
// or after it): that press is signal enough. The turn can also come later than
// the last entry, by an exercise chosen, an entry taken back or a start
// cancelled, so the moment may already have passed: the caller checks it
// against now. Read afresh after every change to the workouts.
bool rest_vibration_at(const Session *session, const Workouts *workouts, uint32_t *at);
