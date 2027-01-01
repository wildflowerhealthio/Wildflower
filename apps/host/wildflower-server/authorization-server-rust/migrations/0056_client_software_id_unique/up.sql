-- A `software_id` (the HALO catalog entry) is held by one client at most:
-- `$set-context` launches the client registered under it. Registration
-- refuses a second holder in the write scope it inserts in; this index is
-- the backstop.
--
-- A store registered into before that check could hold a `software_id`
-- twice. The first holder by `client_id` keeps it and the others lose it, so
-- the index can be built; their registrations are otherwise unchanged.
UPDATE clients
SET software_id = NULL
WHERE software_id IS NOT NULL
  AND client_id NOT IN (
    SELECT MIN(client_id) FROM clients
    WHERE software_id IS NOT NULL
    GROUP BY software_id
  );

CREATE UNIQUE INDEX clients_software_id_uidx
    ON clients(software_id)
    WHERE software_id IS NOT NULL;
