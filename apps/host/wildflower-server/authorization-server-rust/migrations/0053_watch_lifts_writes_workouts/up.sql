-- WatchLifts' settings page writes the workouts finished on the watch to the
-- lifters' records, so its client (`0052`) may write what a workout is:
--
--   * `system/Procedure.crus`, `system/Observation.crus`: the workout and its
--     sets.
--   * `system/ServiceRequest.crus`: the load at each exercise, closed and
--     issued again when the workout moves it.
--
-- `system/Patient.rs` and `system/PlanDefinition.rs` stay read-only: the page
-- changes no program. No delete on anything, as for Strength's client.
--
-- The array MUST equal the page's `WATCH_LIFTS_SCOPE`
-- (`apps/watch-lifts/watch-lifts-web/src/config.ts`), element for element and
-- in the same order; `seeding.rs`'s
-- `seeds_the_watch_lifts_dev_client_with_the_apps_own_scopes` pins the two.
--
-- IDEMPOTENT. The `UPDATE` only fires while the row still holds the exact set
-- `0052` wrote, so scopes deliberately changed since are left alone.
UPDATE clients
   SET allowed_scopes = '["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]'
 WHERE client_id = '41525769337d543d1206bfcca47f2e99'
   AND allowed_scopes = '["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.rs","system/Procedure.rs","system/Observation.rs"]';
