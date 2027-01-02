# Resets

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs}}

The Owner can start the server's access over, at one of the two depths an [access reset](<../../Domain/Access Reset Explanation.md>) names. **A reset is every revoke this surface offers, done at once for everything**: every grant revoked, every token and refresh family issued to a client ended, every browser but the caller's signed out, and, at the deeper one, every app the server doesn't keep deleted. So it is gated by every scope those revokes are gated by one at a time: `wildflower/Grant.d`, `wildflower/Token.d`, `wildflower/BrowserSession.d` and `wildflower/Client.d`. The Owner's token covers them, and so do the Authorization app's scopes, which is where the Owner starts one.

**It is ordered as deleting one client is**, for every client at once. The revocation epochs move before the write, so a write that fails leaves over-revoked tokens rather than a committed write with live tokens. The first move has already ended the caller's own bearer, so a retry comes after the caller signs in again. The epochs move again after the write, the deleted clients' included, for a token minted between the two; every client's move is attempted, and a failed one makes the reset answer an error with the write already committed. A retry moves the epochs of the clients the server still holds, so it finishes a reset whose write failed, and one whose second round failed for a client that is still there. What a retry cannot finish, accepted: after the deeper reset, a second-round move that failed for an app the write removed. No row names that app any more, so no later reset moves its epoch, and an access token issued to it between the first round and the write keeps working until it expires, at most 15 minutes, unless it was minted under a browser session the reset revoked. The browser-session client's epoch never moves: its tokens are the browsers' session cookies, and the caller's browser has to stay signed in to approve the sign-in that comes next. The other browsers end by their sessions' rows, revoked in the write.

**Nothing pending survives.** A code request can name a client no row holds (one trusted on first use is only registered once the Owner approves it), and a launch from the server's launcher is bound to no client, so the reset clears the request, code and launch tables whole rather than client by client.

## `domain::capabilities::access::resets`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs self}}

### `access_resetter_scopes`

The Authorization app's client has to hold all four, and a test holds its scope list to them.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs access_resetter_scopes tests="tests::the_authorization_app_s_scopes_cover_a_reset"}}

### `AccessResetter`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs AccessResetter}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs AccessResetter::new}}

#### `reset`

The tests reset one server, holding something of every kind a reset deletes or ends, a request from a client no row holds and a launch bound to none among them. A port records what the reset calls out to, in order: the epochs it moves and the republish of the Owner prompt. Wrapped stores and ports fail the write's commit or one move of the second round, for both resets, and a retry after each shows which epochs it moves. The last test resets a new server, migrated and seeded as boot leaves it, and names each client the deeper reset keeps and removes.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/resets.rs AccessResetter::reset tests="tests::resetting_the_approvals_ends_every_approval_and_keeps_every_client tests::resetting_the_approvals_and_apps_keeps_only_the_clients_the_server_keeps tests::a_caller_under_no_browser_session_leaves_none_live tests::a_failed_epoch_move_changes_nothing tests::a_failed_write_leaves_the_rows_and_a_retry_finishes_the_reset tests::a_failed_second_epoch_move_is_an_error_and_every_other_epoch_still_moves tests::a_retry_after_a_failed_second_round_moves_only_the_clients_still_held tests::resetting_the_apps_of_a_new_server_keeps_and_removes_these_clients"}}
