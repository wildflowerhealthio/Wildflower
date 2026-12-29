-- Reverse of up.sql, under the same guard.
UPDATE clients
   SET allowed_scopes = '["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.rs","system/Procedure.rs","system/Observation.rs"]'
 WHERE client_id = '41525769337d543d1206bfcca47f2e99'
   AND allowed_scopes = '["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]';
