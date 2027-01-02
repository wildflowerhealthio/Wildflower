# Access Reset

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs}}

**The Owner can start the server's access over**, from the Wildflower Authorization app's "Start over" section, when the approvals given so far are no longer wanted: a device gone missing, a browser left signed in, or apps tried and set aside. There are two resets. The first forgets every approval and signs everything out, keeping every app set up; the second also removes every app set up on the server that the server doesn't keep, whether the Owner added it or it came with the server. The App Catalog and Server Docs come back from the launcher's Restore; any other app is added again from the App Catalog. One that signs in through the authorization-code flow can instead ask the Owner as a new app the next time it signs in; one that signs in by device code is refused (`401 invalid_client`) until it is registered again. A test pins which of a new server's clients the deeper reset keeps and removes, so a client a new migration seeds is a decision.

**Neither touches the Owner's records or the Owner's way in.** The FHIR records, the signing keys and the host's record of the server stay. The host signs the Owner in with codes it mints in process, which no reset reaches: one minted in the last minute still signs a browser on the server's device in, and one redeemed just before the reset leaves its browser signed in. The browser that asked keeps its session with everything it holds, so a caller presenting that session's cookie as its bearer keeps working, and it is the browser that approves the app's sign-in that follows. A bearer issued to a client, the caller's included, does not survive, with one accepted exception after the deeper reset: if the second round of epoch moves fails for an app the reset removed, no retry moves that epoch again, and an access token issued to the app between the first round and the write keeps working until it expires, at most 15 minutes, unless it was minted under a browser session the reset revoked. That covers every bearer whose client the server holds, which is every one: a token is only ever minted to a stored client or to the browser-session client, whose tokens are the session cookies. The [`AccessResetter`](<../Capabilities/Access/Resets Explanation.md>) carries a reset out.

## `domain::access_reset`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs self}}

### `AccessReset`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs AccessReset}}

#### `removes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/access_reset.rs AccessReset::removes tests="tests::only_resetting_the_apps_removes_a_client_and_only_one_the_server_doesn_t_keep"}}
