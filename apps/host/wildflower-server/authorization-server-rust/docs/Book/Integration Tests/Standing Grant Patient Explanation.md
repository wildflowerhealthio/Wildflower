# Standing Grant Patient

{{#covers apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs}}

**A standing grant holds one set of scopes and one limit on who its `patient/` scopes reach; the launch or the approval says whom a token is for.** These tests hold the server to what follows from that ([One set of scopes, one patient limit](<../Domain/Grant Explanation.md#one-set-of-scopes-one-patient-limit>)): a launch `$set-context` mints binds the patient it names, a launch for somebody in the limit skips the Owner and one for anybody else doesn't, the card is told whom the launch names and an approval must name them, an approval adds to the limit, one that gives somebody more than it names says it was shown that or is refused, and what an earlier approval earned keeps its own patient.

This file's own helpers are on the [Test Fixtures](<Test Fixtures Explanation.md#integrationstanding_grant_patient>) page, with the shared ones.

## `integration::standing_grant_patient`

### `approving_again_for_the_same_patient_needs_no_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs approving_again_for_the_same_patient_needs_no_acknowledgement}}

### `approving_for_another_patient_unacknowledged_is_refused`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs approving_for_another_patient_unacknowledged_is_refused}}

### `an_acknowledged_approval_for_another_patient_adds_them_to_the_limit`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_acknowledged_approval_for_another_patient_adds_them_to_the_limit}}

### `a_limit_of_anyone_covers_a_launch_for_anybody`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs a_limit_of_anyone_covers_a_launch_for_anybody}}

### `adding_a_patient_scope_for_one_of_several_patients_takes_the_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs adding_a_patient_scope_for_one_of_several_patients_takes_the_acknowledgement}}

### `only_a_patient_scope_asks_who_an_unlaunched_sign_in_is_for`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs only_a_patient_scope_asks_who_an_unlaunched_sign_in_is_for}}

### `an_approval_whose_patients_do_not_hold_together_is_refused`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_approval_whose_patients_do_not_hold_together_is_refused}}

### `the_consent_read_names_the_launch_s_patient_whom_an_approval_must_name`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs the_consent_read_names_the_launch_s_patient_whom_an_approval_must_name}}

### `a_launch_minted_for_a_patient_is_approved_for_them_alone`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs a_launch_minted_for_a_patient_is_approved_for_them_alone}}

### `a_grant_holding_no_patient_scope_asks_for_no_acknowledgement`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs a_grant_holding_no_patient_scope_asks_for_no_acknowledgement}}

### `an_earlier_refresh_token_keeps_its_patient_after_another_is_approved`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/standing_grant_patient.rs an_earlier_refresh_token_keeps_its_patient_after_another_is_approved}}

Relies on [`AuthorizationCodeGrant::would_widen_patient_access`](<../Domain/Grant Explanation.md#item-AuthorizationCodeGrant--would_widen_patient_access>), [`PatientLimit::check_token_patient`](<../Domain/Grant Explanation.md#item-PatientLimit--check_token_patient>), [`fast_path_coverage`](<../Capabilities/OAuth/Code Authorization Starter Explanation.md#item-fast_path_coverage>), [`ConsentDecider::approve_oauth_in`](<../Capabilities/Access/OAuth Consents Explanation.md#item-ConsentDecider--approve_oauth_in>) and, for the refresh token, the [refresh family](<../Authority/Redemption Explanation.md>)'s own patient.
