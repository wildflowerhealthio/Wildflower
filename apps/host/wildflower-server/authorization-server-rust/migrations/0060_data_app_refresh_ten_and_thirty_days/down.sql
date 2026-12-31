-- Which earlier default a client held isn't recorded, so each gets the
-- stricter one, a day and a week.
UPDATE clients
   SET refresh_idle_ttl_seconds = 86400,
       refresh_max_ttl_seconds = 604800
 WHERE refresh_ends_with_browser_session = 0
   AND refresh_idle_ttl_seconds = 864000
   AND refresh_max_ttl_seconds = 2592000;
