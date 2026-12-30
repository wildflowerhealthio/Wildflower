-- The HALO catalog entry a client was registered for (RFC 7591
-- `software_id`), set by `POST /authorization/register`. NULL for every client
-- registered any other way: seeded, or trusted on first use.
ALTER TABLE clients ADD COLUMN software_id TEXT;
