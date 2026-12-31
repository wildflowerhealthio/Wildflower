-- Drop the app registry's one table. The launcher reads its apps from HALO
-- catalogs and keeps its home screen on the FHIR server, so nothing reads it.
-- `0001` to `0027` of this namespace belonged to the registry's crate, which
-- is gone; a database created without them has no table to drop.
DROP TABLE IF EXISTS app_registrations;
