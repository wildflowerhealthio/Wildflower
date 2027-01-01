# Access Reset

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs}}

**The Owner can start the server's access over**, from the Wildflower Authorization app's "Start over" section, when the approvals given so far are no longer wanted: a device gone missing, a browser left signed in, or apps tried and set aside. There are two resets. The first forgets every approval and signs everything out, keeping every app set up; the second also removes every app the server doesn't keep, leaving the clients a new server has.

**Neither touches the Owner's records or the Owner's way in.** The FHIR records, the signing keys and the host's record of the server stay. The host signs the Owner in with codes it mints in process, which no reset reaches, and the browser that asked keeps its session, so it is the one that approves the sign-in that follows. The [`AccessResetter`](<../Capabilities/Access/Resets Explanation.md>) carries a reset out.

## `domain::access_reset`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs self}}

### `AccessReset`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs AccessReset}}

#### `removes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs AccessReset::removes tests="tests::only_resetting_the_apps_removes_a_client_and_only_one_the_server_doesn_t_keep"}}
