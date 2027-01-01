-- A grant holds one set of scopes and one limit saying who its `patient/`
-- scopes may reach: `{"kind":"anyone"}` or `{"kind":"patients","ids":[…]}`
-- (`PatientLimit`). Each grant's one patient becomes a limit of that patient,
-- and a grant naming nobody gets a limit admitting nobody; scopes are kept.
-- The default admits nobody too, so a row inserted without the column never
-- reaches a patient nobody approved.
ALTER TABLE authorization_code_grants
  ADD COLUMN patient_limit TEXT NOT NULL DEFAULT '{"kind":"patients","ids":[]}';
ALTER TABLE device_grants
  ADD COLUMN patient_limit TEXT NOT NULL DEFAULT '{"kind":"patients","ids":[]}';

UPDATE authorization_code_grants
   SET patient_limit = json_object('kind', 'patients', 'ids', json_array(patient))
 WHERE patient IS NOT NULL;
UPDATE device_grants
   SET patient_limit = json_object('kind', 'patients', 'ids', json_array(patient))
 WHERE patient IS NOT NULL;

-- The cross-kind view reads `patient`, so it goes before the column does.
DROP VIEW grants;
ALTER TABLE authorization_code_grants DROP COLUMN patient;
ALTER TABLE device_grants DROP COLUMN patient;
CREATE VIEW grants AS
    SELECT id, client_id, scopes, granted_at, last_used_at, patient_limit,
           'authorization_code' AS grant_type,
           redirect_uri,
           NULL AS device_name
    FROM authorization_code_grants
    UNION ALL
    SELECT id, client_id, scopes, granted_at, last_used_at, patient_limit,
           'device_code' AS grant_type,
           NULL AS redirect_uri,
           device_name
    FROM device_grants;
