-- Seed the OAuth client of Derivation (`apps/derivation/derivation-web`), the
-- app for checking and generating the values worked out of a person's record,
-- published at <https://derivation.wildflowerhealth.io/>. The apps half is apps
-- migration `0027_seed_derivation_app`, which seeds the `derivation` tile
-- launching as this client.
--
-- A public PKCE client: a static browser page keeps no secret, so
-- `secret_hash` stays NULL. `disabled_at` NULL: the client ships enabled. Same
-- column formats as `0051_seed_assistant_client` (see `db/clients.rs`). Its id
-- is random (`openssl rand -hex 16`), and its name is the one the consent
-- prompt shows.
--
-- REDIRECT URI is the app's root on its own origin,
-- `https://derivation.wildflowerhealth.io/`, where a sign-in returns. A copy
-- served anywhere else (a PR preview, the dev server) presents an unregistered
-- redirect; the debug-only `derivation-dev` client (`seeding.rs`) covers the
-- dev server.
--
-- `allowed_scopes` is exactly what the app asks for (`DERIVATION_SCOPE` in the
-- app's `src/config.ts`; `seeding.rs`'s
-- `seeds_the_derivation_dev_client_with_the_apps_own_scopes` reads that file
-- and pins this row to it):
--
--   * `launch`, `openid`, `fhirUser` — the EHR launch and the identity pair
--     every first-party app asks for.
--   * `system/MedicationAdministration.rs`, `system/MedicationRequest.rs`,
--     `system/Patient.rs` — records a rule reads, and the patients to choose
--     from.
--   * `system/Device.crus`, `system/Observation.crus`,
--     `system/Provenance.crus` — the sources a rule reads, and what it writes:
--     each value as an Observation, the rule as the Device that made it, and
--     the Provenance saying what it was worked out from.
--
-- `system/` rather than `patient/`: the patient is chosen in the app after the
-- grant. No delete on anything: a value nothing supports any more is written
-- again as `entered-in-error`.
--
-- The refresh policy is the data apps' (`0050`): a week idle, 30 days at most,
-- outliving the browser session. Named here, as a row that names none of the
-- three columns gets the strictest policy.
--
-- `INSERT OR IGNORE`, as in `0051`, so an install that already has a client
-- under this id is a no-op rather than a PK conflict that aborts the run.
INSERT OR IGNORE INTO clients
    (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, secret_hash,
     registered_at, disabled_at, refresh_idle_ttl_seconds, refresh_max_ttl_seconds,
     refresh_ends_with_browser_session)
VALUES
    (
        'e21bfc2b2c812bad0a38c900e676f75f',
        'Wildflower Derivation',
        'public',
        '["https://derivation.wildflowerhealth.io/"]',
        '["launch","openid","fhirUser","system/Device.crus","system/MedicationAdministration.rs","system/MedicationRequest.rs","system/Observation.crus","system/Patient.rs","system/Provenance.crus"]',
        '["authorization_code","refresh_token"]',
        NULL,
        '2024-01-01 00:00:00+00:00',
        NULL,
        604800,
        2592000,
        0
    );
