-- An app that only works with data stays signed in for ten days unused and
-- thirty at most, so one opened weekly never has to sign in again for being
-- idle. New clients start with that (`RefreshPolicy::trusted_on_first_use`);
-- this gives it to the clients holding an earlier default: a day and a week
-- (trusted on first use), or a week and thirty days (the apps `0050` and `0052`
-- gave it to). A row doesn't say who set its policy, so one the Owner set to
-- exactly either pair moves too. Any other policy stays: another the Owner
-- chose, a session-bound one, and FHIR Sync for Pebble's longer one where its
-- row is still there.
UPDATE clients
   SET refresh_idle_ttl_seconds = 864000,
       refresh_max_ttl_seconds = 2592000
 WHERE refresh_ends_with_browser_session = 0
   AND ((refresh_idle_ttl_seconds = 86400 AND refresh_max_ttl_seconds = 604800)
     OR (refresh_idle_ttl_seconds = 604800 AND refresh_max_ttl_seconds = 2592000));
