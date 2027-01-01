DELETE FROM clients WHERE client_id = 'bd9c825b55b0b3e30e798f0831c8596b';
UPDATE clients
   SET name = 'Wildflower Server API Console',
       software_id = NULL, initiate_login_uri = NULL, logo_uri = NULL
 WHERE client_id = '664a01e8614050cd82ffe90350b81413';
