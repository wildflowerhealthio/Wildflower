-- The apps the App Catalog lists are no longer seeded as clients: one exists
-- because the Owner added the app from the launcher (`software_id`) or
-- approved it at its first sign-in. This removes the rows the earlier
-- migrations seeded for them, for Growth Chart, which the catalog doesn't
-- list, and for the dev servers a debug build seeded clients for:
--
--   growth_chart                          Growth Chart
--   my_web_app                            Medication Viewer
--   cc344727-6f90-496c-94fd-c7829aa9a51d  PreciseHBR
--   9769f8b274370708d0d3ebb2e3e59b7c      Medications            (dev 4be2ee91…)
--   474e103de61f9141c4b640d59bfa130e      Plots                  (dev e7efc7c8…)
--   9883d102933b1561e343cae5fd9f26eb      Assistant              (dev 17613ed0…)
--   e21bfc2b2c812bad0a38c900e676f75f      Derivation             (dev c6b6223e…)
--   6847df97d54c31936d54ca1b36b3bb09      FHIR Sync for Pebble   (dev 61e195d6…)
--   bdf9fc5cb5a28c6683b49896b0ef8a75      Strength               (dev 8467e680…)
--   165cd26573e5ac72378e6ad2d2198330      Importer               (dev 57268ff8…)
--   225ba6af034a3acec6be7ff8010df67f      Synthetic Data Loader  (dev 07a31e58…)
--   941de68e6b59eb9dcc32df8ede89e636      Imaging (OHIF)         (dev f9866f7b…)
--   (no catalog entry)                    WatchLifts' dev server (36d72f27…)
--
-- WatchLifts' own client, the Launcher's, Wildflower Authorization's and
-- Server Docs' stay: no public catalog entry registers them.
--
-- A ROW THE OWNER HAS ACTED ON STAYS: one registered for a catalog entry, one
-- with a standing grant (removing it would sign the app out, a watch's
-- background sync included), and one the Owner disabled (removing it would
-- let the app ask again).
CREATE TEMP TABLE retired_clients AS
SELECT client_id
  FROM clients
 WHERE client_id IN (
         'growth_chart',
         'my_web_app',
         'cc344727-6f90-496c-94fd-c7829aa9a51d',
         '9769f8b274370708d0d3ebb2e3e59b7c', '4be2ee91360733fdcb99b43a3822de5f',
         '474e103de61f9141c4b640d59bfa130e', 'e7efc7c805f5f8f640bb3b3d48a2d7aa',
         '9883d102933b1561e343cae5fd9f26eb', '17613ed083c9fded0178ed0c5ebf7cfe',
         'e21bfc2b2c812bad0a38c900e676f75f', 'c6b6223e362a805ae64852c76db544b9',
         '6847df97d54c31936d54ca1b36b3bb09', '61e195d6b08bab6bf2cedb1ef3831fa7',
         'bdf9fc5cb5a28c6683b49896b0ef8a75', '8467e680a05f1e92e22864e923144e5a',
         '165cd26573e5ac72378e6ad2d2198330', '57268ff88aea38d6a22de56ae53e2c28',
         '225ba6af034a3acec6be7ff8010df67f', '07a31e58db3367afda5c6480e03ed993',
         '941de68e6b59eb9dcc32df8ede89e636', 'f9866f7b1d0d8505dc65ef4f749664b5',
         '36d72f27a60c98d9fbda9f8f7f1476dc'
       )
   AND software_id IS NULL
   AND disabled_at IS NULL
   AND client_id NOT IN (SELECT client_id FROM authorization_code_grants)
   AND client_id NOT IN (SELECT client_id FROM device_grants);

-- What a removed client was still named by, from every other table that names
-- one, as deleting a client at the registration endpoint does.
DELETE FROM code_authorization_requests WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM user_code_requests WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM session_widening_requests WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM session_shortfall_acknowledgements WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM authorization_codes WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM refresh_tokens
 WHERE family_id IN (SELECT family_id FROM refresh_token_families
                      WHERE client_id IN (SELECT client_id FROM retired_clients));
DELETE FROM refresh_token_families WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM launch_contexts WHERE client_id IN (SELECT client_id FROM retired_clients);
DELETE FROM clients WHERE client_id IN (SELECT client_id FROM retired_clients);

DROP TABLE retired_clients;
