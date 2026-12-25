-- Seed the OAuth client of WatchLifts' settings page
-- (`apps/watch-lifts/watch-lifts-web`), which signs in to the FHIR server the
-- lifters' Strength records are on and reads the workout each is due, for the
-- watch. Published at <https://watch-lifts.wildflowerhealth.io/>.
--
-- STANDALONE ONLY, as FHIR Sync for Pebble's client (`0017`): the page is
-- opened by the Pebble phone app and signs in through its own `ConnectMenu`.
-- It is never launched from the homescreen, so there is no app row and no
-- apps migration beside this one.
--
-- A public PKCE client: a static browser page keeps no secret, so
-- `secret_hash` stays NULL. `disabled_at` NULL: the client ships enabled. Same
-- column formats as `0051_seed_assistant_client` (see `db/clients.rs`). Its id
-- is random (`openssl rand -hex 16`), and its name is the one the consent
-- prompt shows.
--
-- REDIRECT URI is the page's root on its own origin,
-- `https://watch-lifts.wildflowerhealth.io/`, where a sign-in returns. A copy
-- served anywhere else (a PR preview, the dev server) presents an unregistered
-- redirect; the debug-only dev client (`seeding.rs`) covers the dev server.
--
-- `allowed_scopes` is exactly what the page asks for (`WATCH_LIFTS_SCOPE` in
-- the app's `src/config.ts`; `seeding.rs`'s
-- `seeds_the_watch_lifts_dev_client_with_the_apps_own_scopes` reads that file
-- and pins this row to it): the read half of Strength's scopes
-- (`0019_seed_lifting_app_client` as `0020` left them).
--
--   * `openid`, `fhirUser` — the identity pair every first-party app asks for.
--   * `system/Patient.rs` — the page lists the server's patients for the user
--     to choose who is lifting.
--   * `system/PlanDefinition.rs`, `system/ServiceRequest.rs`,
--     `system/Procedure.rs`, `system/Observation.rs` — a lifter's program, the
--     load they are at on each exercise, their workouts and their sets.
--
-- `system/` rather than `patient/`: the lifters are chosen on the page after
-- the grant, and one sign-in reads both lifters' records. No `launch/patient`
-- for the same reason, and no bare `launch`: that is EHR-launch-only.
--
-- The refresh policy is the data apps' (`0050`), as Strength's: a week idle,
-- 30 days at most, outliving the browser session. Named here, as a row that
-- names none of the three columns gets the strictest policy.
--
-- `INSERT OR IGNORE`, as in `0051`, so an install that already has a client
-- under this id is a no-op rather than a PK conflict that aborts the run.
INSERT OR IGNORE INTO clients
    (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, secret_hash,
     registered_at, disabled_at, refresh_idle_ttl_seconds, refresh_max_ttl_seconds,
     refresh_ends_with_browser_session)
VALUES
    (
        '41525769337d543d1206bfcca47f2e99',
        'WatchLifts',
        'public',
        '["https://watch-lifts.wildflowerhealth.io/"]',
        '["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.rs","system/Procedure.rs","system/Observation.rs"]',
        '["authorization_code","refresh_token"]',
        NULL,
        '2024-01-01 00:00:00+00:00',
        NULL,
        604800,
        2592000,
        0
    );
