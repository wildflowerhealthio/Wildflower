#include <pebble.h>

#include "discard-confirmation.h"

void discard_confirmation_start(DiscardConfirmation *discard_confirmation) {
  discard_confirmation->asks_to_confirm = false;
  appear_guard_start(&discard_confirmation->appear_guard);
}

DiscardHold discard_confirmation_on_select_held(DiscardConfirmation *discard_confirmation) {
  if (appear_guard_ignores_press(&discard_confirmation->appear_guard)) {
    return DiscardHoldIgnored;
  }
  if (discard_confirmation->asks_to_confirm) {
    return DiscardHoldDiscards;
  }
  discard_confirmation->asks_to_confirm = true;
  appear_guard_start(&discard_confirmation->appear_guard);
  return DiscardHoldAsksToConfirm;
}

bool discard_confirmation_ignores_press(const DiscardConfirmation *discard_confirmation) {
  return appear_guard_ignores_press(&discard_confirmation->appear_guard);
}

void discard_confirmation_keep(DiscardConfirmation *discard_confirmation) {
  discard_confirmation->asks_to_confirm = false;
}

void discard_confirmation_stop(DiscardConfirmation *discard_confirmation) {
  appear_guard_stop(&discard_confirmation->appear_guard);
}
