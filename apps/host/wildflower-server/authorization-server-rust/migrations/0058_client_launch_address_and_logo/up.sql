-- Where a client is launched, and the logo it is shown with, both as it said
-- when it was registered at `POST /authorization/register`:
--
--   initiate_login_uri  the page that starts its sign-in when opened with
--                       `iss` and `launch` (OpenID Connect Dynamic Client
--                       Registration's name; a SMART app's launch URL)
--   logo_uri            its logo (RFC 7591)
--
-- With `software_id`, they are all a launcher needs to list and launch an app
-- without reading the catalog it was added from. NULL for a client registered
-- any other way: seeded, or trusted on first use.
ALTER TABLE clients ADD COLUMN initiate_login_uri TEXT;
ALTER TABLE clients ADD COLUMN logo_uri TEXT;
