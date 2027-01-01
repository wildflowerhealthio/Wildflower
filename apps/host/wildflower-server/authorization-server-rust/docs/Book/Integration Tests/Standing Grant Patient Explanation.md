# Standing Grant Patient

{{#covers apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs}}

**A standing grant holds one set of scopes, for whichever patient its latest approval named.** These tests hold the server to what follows from that when the Owner approves an app again: the consent read says what the app's [grant](<../Domain/Grant Explanation.md#one-set-of-scopes-whoever-the-patient>) already holds and who it reaches, an approval for anyone else says it was shown that or is refused, and what an earlier approval earned keeps its own patient.

This file's own helpers are on the [Test Fixtures](<Test Fixtures Explanation.md#integrationstanding_grant_patient>) page, with the shared ones.

## `integration::standing_grant_patient`

### `approving_again_for_the_same_patient_needs_no_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs approving_again_for_the_same_patient_needs_no_acknowledgement}}

### `approving_for_another_patient_unacknowledged_is_refused`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs approving_for_another_patient_unacknowledged_is_refused}}

### `an_acknowledged_approval_for_another_patient_brings_them_what_the_grant_holds`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_acknowledged_approval_for_another_patient_brings_them_what_the_grant_holds}}

### `an_approval_naming_no_patient_needs_no_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_approval_naming_no_patient_needs_no_acknowledgement}}

### `a_grant_holding_no_patient_scope_asks_for_no_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs a_grant_holding_no_patient_scope_asks_for_no_acknowledgement}}

### `an_earlier_refresh_token_keeps_its_patient_after_the_grant_moves`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_earlier_refresh_token_keeps_its_patient_after_the_grant_moves}}

Relies on [`AuthorizationCodeGrant::would_carry_patient_scopes_to`](<../Domain/Grant Explanation.md#item-AuthorizationCodeGrant--would_carry_patient_scopes_to>), [`ConsentDecider::approve_oauth_in`](<../Capabilities/Access/OAuth Consents Explanation.md#item-ConsentDecider--approve_oauth_in>) and, for the refresh token, the [refresh family](<../Authority/Redemption Explanation.md>)'s own patient.
