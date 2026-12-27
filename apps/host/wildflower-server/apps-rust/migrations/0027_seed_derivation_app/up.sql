-- Seed Derivation's homescreen tile: the app for checking and generating the
-- values worked out of a person's record (`apps/derivation/derivation-web`),
-- published at the root of its own origin,
-- <https://derivation.wildflowerhealth.io/>, as every first-party app is since
-- `0024`. The debug-only `derivation-dev` tile (`apps-rust/src/dev_seed.rs`)
-- points at the local vite dev server instead.
--
-- `client_id` is the app's OAuth client, under a random id
-- (`openssl rand -hex 16`), seeded by authorization-server-rust migration
-- `0054_seed_derivation_client`; the TS side is the app's `src/config.ts`. A
-- launch checks the caller's grant against that client's scopes.
--
-- `url` is the SMART EHR-launch template the other first-party tiles carry:
-- the app root, which reads `launch` and `iss` off its URL. Every launch
-- substitutes the server's public HTTPS origin for `{origin}`.
--
-- `INSERT OR IGNORE` and a tail `position`, as in `0019`, so an install that
-- already holds the id or uploaded an app keeps both: `position` is UNIQUE and
-- uploads allocate `MAX(position) + 1`, so a literal could collide.
INSERT OR IGNORE INTO app_registrations (id, client_id, name, subtitle, on_homescreen, position, url)
   VALUES ('derivation',
           'e21bfc2b2c812bad0a38c900e676f75f',
           'Wildflower Derivation',
           'Check the values worked out of your health record',
           1,
           (SELECT COALESCE(MAX(position), -1) + 1 FROM app_registrations),
           'https://derivation.wildflowerhealth.io/?launch={launch}&iss={origin}');
