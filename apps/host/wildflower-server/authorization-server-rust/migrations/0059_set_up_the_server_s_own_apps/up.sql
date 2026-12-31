-- Set up the two apps that come with a server and that its Owner may remove:
-- the App Catalog, where other apps are added from, and Server Docs. Each is
-- what its entry in the server's own catalog
-- (`wildflower-server-rust/catalog/apps.json`, served at `GET /apps`) lists,
-- and a test in `wildflower-server-rust` holds the rows to those entries.
--
-- A MIGRATION, NOT BOOT-TIME SEEDING, because it runs once: a removed app
-- stays removed, and is put back by registering its entry again. The clients
-- the Owner needs to get in are ensured at every boot instead (`seeding.rs`).
--
-- Both are trusted on first use, so the registration endpoint can delete
-- them, and a copy served elsewhere reaches the Owner with a warning.

-- The two catalog entries are the server's to give: any other client holding
-- one loses it, since a `software_id` is held by one client at most and the
-- statements below would fail.
UPDATE clients
   SET software_id = NULL
 WHERE software_id IN ('36a8d5fb-cb9e-4353-b0b8-42d98632216a',
                       '06aca74c-62ff-491a-a66f-400c23e5e945');

-- Server Docs' row was seeded by `0007`. It takes its entry's name and gains
-- what launching it takes; its redirects, scopes, refresh policy and any
-- disable stay as they are, and a server whose Owner removed it doesn't get it
-- back.
UPDATE clients
   SET name = 'Wildflower Server Docs',
       software_id = '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
       initiate_login_uri = 'https://server-docs.wildflowerhealth.io/',
       logo_uri = 'https://app-catalog.wildflowerhealth.io/images/icons/server-docs.png'
 WHERE client_id = '664a01e8614050cd82ffe90350b81413';

-- The App Catalog reads which apps are set up, and adds and removes them
-- (`wildflower/Client.crd`). That is a `wildflower/` scope, so its sign-in ends
-- with the browser session and lasts two hours unused, as
-- `RefreshPolicy::trusted_on_first_use` gives any such client. A row its first
-- sign-in already created is given this registration, keeping when it was
-- registered and any disable.
INSERT INTO clients
    (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types,
     secret_hash, registered_at, disabled_at, registration_source,
     refresh_idle_ttl_seconds, refresh_max_ttl_seconds, refresh_ends_with_browser_session,
     software_id, initiate_login_uri, logo_uri)
VALUES (
    'bd9c825b55b0b3e30e798f0831c8596b',
    'Wildflower App Catalog',
    'public',
    '["https://app-catalog.wildflowerhealth.io/"]',
    '["openid","launch","wildflower/Client.crd"]',
    '["authorization_code","refresh_token"]',
    NULL,
    strftime('%Y-%m-%d %H:%M:%S+00:00', 'now'),
    NULL,
    'trusted_on_first_use',
    7200, NULL, 1,
    '06aca74c-62ff-491a-a66f-400c23e5e945',
    'https://app-catalog.wildflowerhealth.io/',
    'https://app-catalog.wildflowerhealth.io/images/icons/app-catalog.png'
)
ON CONFLICT (client_id) DO UPDATE
   SET name = excluded.name,
       kind = excluded.kind,
       redirect_uris = excluded.redirect_uris,
       allowed_scopes = excluded.allowed_scopes,
       allowed_grant_types = excluded.allowed_grant_types,
       secret_hash = excluded.secret_hash,
       registration_source = excluded.registration_source,
       refresh_idle_ttl_seconds = excluded.refresh_idle_ttl_seconds,
       refresh_max_ttl_seconds = excluded.refresh_max_ttl_seconds,
       refresh_ends_with_browser_session = excluded.refresh_ends_with_browser_session,
       software_id = excluded.software_id,
       initiate_login_uri = excluded.initiate_login_uri,
       logo_uri = excluded.logo_uri;
