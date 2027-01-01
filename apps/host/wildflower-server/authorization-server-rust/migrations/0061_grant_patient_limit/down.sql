-- One nullable patient can say a limit of one patient and no other: a grant
-- for anyone, for several patients or for nobody names none.
ALTER TABLE authorization_code_grants ADD COLUMN patient TEXT;
ALTER TABLE device_grants ADD COLUMN patient TEXT;

UPDATE authorization_code_grants
   SET patient = json_extract(patient_limit, '$.ids[0]')
 WHERE json_array_length(patient_limit, '$.ids') = 1;
UPDATE device_grants
   SET patient = json_extract(patient_limit, '$.ids[0]')
 WHERE json_array_length(patient_limit, '$.ids') = 1;

DROP VIEW grants;
ALTER TABLE authorization_code_grants DROP COLUMN patient_limit;
ALTER TABLE device_grants DROP COLUMN patient_limit;
CREATE VIEW grants AS
    SELECT id, client_id, scopes, granted_at, last_used_at, patient,
           'authorization_code' AS grant_type,
           redirect_uri,
           NULL AS device_name
    FROM authorization_code_grants
    UNION ALL
    SELECT id, client_id, scopes, granted_at, last_used_at, patient,
           'device_code' AS grant_type,
           NULL AS redirect_uri,
           device_name
    FROM device_grants;
