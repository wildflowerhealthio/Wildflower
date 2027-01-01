# Grant

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs}}

A grant is the Owner's standing yes. When the Owner approves an app's request, the server records a grant alongside the one-off approval: "this app may have these scopes, here". **The grant lasts until the Owner revokes it.** Nothing about it expires.

There are two kinds, one per flow that has an Owner to ask. An **authorization-code grant** is keyed on the app and the exact redirect URI it asked from. A **device grant** is keyed on the app and the device's name. It is the Owner's record of which devices they have paired, and it never skips a prompt.

## When a grant skips the Owner

A later request from the same app, at the same redirect, may get its code at `/oauth/authorize` without asking the Owner. That takes all of these at once:

- **The request changes nothing in the app's registration**: its [presented client change](<Client Explanation.md#item-PresentedClientChange>) is `NoChange`. A new app, a new redirect or a new scope always goes back to the Owner, however much an old grant covers.
- **The standing grant [covers](<Scopes Explanation.md#item-allowed_scope_covers>) every requested scope.** A grant that covers only some of them pre-ticks those on the consent card, and the Owner decides the rest.
- **The request's [browser session](<Browser Session Explanation.md>) holds what the request needs**, or has gone on past its limited page for this app before, so the request isn't waiting there. The code then carries only what the session also covers.
- **A request for a `patient/` scope names, through its launch, a patient in the grant's [limit](#one-set-of-scopes-one-patient-limit).** When the launch names nobody, the Owner is asked whom it is for: the token would otherwise reach no one. No launch the server mints names a patient, so for now every such request goes to the Owner. A request with no `patient/` scope isn't held to the limit, and `launch/patient` alone doesn't bring up the card.

The proof that the first two hold is {{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/authority/standing_grant.rs GrantCoverage::resolve}}; the request's limited page is on the [Code Request](<Authorization Request/Code Request Explanation.md>) page. A code issued this way stamps the grant's `last_used_at`. A device grant's is stamped instead when a refresh family it earned rotates.

## One set of scopes, one patient limit

**A grant holds one set of scopes and one [limit](#item-PatientLimit): who its `patient/` scopes may reach, anyone or a set of patients.** The scopes apply to everyone in the limit alike; there are no scopes per patient. The limit bounds only `patient/` scopes. A `system/` or `user/` scope reaches every patient, whatever the limit says.

**An approval only adds**, to the scopes and to the limit. So it can give somebody more than it names, in two ways: a patient it adds receives every `patient/` scope the grant already holds, and a `patient/` scope it adds reaches everyone already in the limit. In the code flow, either one is shown on the consent card and acknowledged, or the approval is [refused](<../Capabilities/Access/OAuth Consents Explanation.md#item-ConsentDecider--approve_oauth_in>). The consent read carries what the card shows, as [`standingPatientAccess`](<../HTTP/Routes/Consent Routes Explanation.md#item-StandingPatientAccessBody>). A device approval takes no such acknowledgement: nothing is ever issued on a device grant without another approval, so what it records gives nobody access.

**The grant never says whom a token is for.** A token carries its launch's patient or, when the launch binds none, the one its approval names, who must be in the limit that approval sets. The tokens and refresh families an earlier approval earned keep the patient and scopes they were issued with.

Revoking a grant ends what it earned. {{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/grants.rs GrantsRevoker::revoke}} revokes every access token the app holds, deletes the row, and expires every refresh family issued to the app.

## `domain::grant`

### `PatientLimit`

The property tests draw limits that often overlap, from [`arb_patient_limit`](<Test Fixtures Explanation.md#grant>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit tests="tests::a_patient_limit_round_trips_through_json"}}

#### `nobody`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit::nobody}}

#### `admits` and `admits_someone_outside`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit::admits}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit::admits_someone_outside tests="tests::a_limit_admits_someone_outside_exactly_when_it_would_widen"}}

#### `widen`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit::widen tests="tests::a_widened_limit_admits_who_either_admitted"}}

#### `check_token_patient`

Both flows' approvals ask this of the limit they approve, before anything is written.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs PatientLimit::check_token_patient tests="tests::a_token_patient_is_inside_the_limit_and_named_for_a_patient_scope"}}

### `patient_context_scopes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs patient_context_scopes tests="tests::patient_context_scopes_are_the_patient_ones_alone"}}

### `AuthorizationCodeGrant`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs AuthorizationCodeGrant}}

#### `would_widen_patient_access`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs AuthorizationCodeGrant::would_widen_patient_access tests="tests::the_shared_widening_cases_hold tests::an_approval_for_several_or_anyone_widens_by_whoever_it_leaves_out"}}

### `DeviceGrant`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs DeviceGrant}}

### `CumulativeConsent`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs CumulativeConsent}}

#### For an authorization-code grant

The writer reads the standing grant and writes the widened one in a single write scope ({{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/writers/grant_recorder.rs GrantRecorder::record_code_grant}}), so two approvals at once can't both widen the old row and lose one's scopes. The tests start from the [grant fixtures](<Test Fixtures Explanation.md#grant>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs AuthorizationCodeGrant::absorb_reapproval tests="tests::absorb_reapproval_adds_scopes_and_patients_and_refreshes_consent tests::absorb_reapproval_records_one_scope_per_resource_not_two_spellings tests::absorb_reapproval_of_covered_scopes_leaves_the_list_untouched"}}

#### For a device grant

The same rule, the same way.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs DeviceGrant::absorb_reapproval}}

### `union_scopes_into`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs union_scopes_into}}

### `Grant`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs Grant tests="tests::authorization_code_grant_serializes_exactly tests::device_grant_serializes_exactly"}}

#### `id` and `client_id`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs Grant::id}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant.rs Grant::client_id}}
