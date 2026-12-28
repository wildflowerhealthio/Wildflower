# Client Registration

{{#covers apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs}}

The standard way in for a [client](<../Domain/Client Explanation.md>): the launcher adds an app from the catalog by registering its client at `POST /authorization/register` (RFC 7591), and removes it with `DELETE /authorization/register/{clientId}` (RFC 7592). **A registered client is an ordinary client trusted on first use**: signing in inside its registration shows the Owner no change, and stepping outside it still reaches the Owner with a warning. **A registration is never widened or narrowed here**: presenting metadata outside a stored `client_id`'s registration is refused and changes nothing, and presenting metadata within it only fills its blanks, an empty `software_id` and a placeholder name. **Deleting a client ends everything it holds**, so a code or an approved device request issued before the delete is refused even once the same id is registered again. The server-defined clients are read here, never registered over or deleted, and no caller deletes its own client. **The Launcher's and the Authorization app's clients, whose registrations the host defines at every boot, are never registered over or deleted here either**, nor disabled, yet stay trusted on first use between boots: a copy of the launcher served elsewhere still signs in under the same client, with the Owner's warning, until the next boot.

The writes go through [`ClientsRegistrar::register`](<../Capabilities/Access/Clients Explanation.md#item-ClientsRegistrar--register>) and [`ClientsDeleter::delete`](<../Capabilities/Access/Clients Explanation.md#item-ClientsDeleter--delete>); the read through [`ClientsReader::get`](<../Capabilities/Access/Clients Explanation.md#item-ClientsReader--get>). The file's own helpers post the [catalog-style metadata](#item-catalog_metadata) and call the three routes.

## `integration::client_registration`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs catalog_metadata}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs catalog_metadata_with}}

### `a_preassigned_client_id_is_registered_and_reads_back`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_preassigned_client_id_is_registered_and_reads_back}}

### `a_client_id_is_percent_encoded_in_its_configuration_endpoint`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_client_id_is_percent_encoded_in_its_configuration_endpoint}}

### `a_registered_client_signs_in_with_no_registration_change`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_registered_client_signs_in_with_no_registration_change}}

Relies on [`PresentedClientChange::from_presented_registration`](<../Domain/Client Explanation.md#item-PresentedClientChange--from_presented_registration>), which reads the stored row like any other.

### `a_registration_without_a_client_id_is_given_one`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_registration_without_a_client_id_is_given_one}}

### `re_registering_within_a_seeded_client_fills_only_its_software_id`

The migrations still seed the catalog apps' clients under the ids the catalog lists, so adding one of those apps registers a `client_id` that is already stored.

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs re_registering_within_a_seeded_client_fills_only_its_software_id}}

### `a_real_name_is_never_replaced_but_a_placeholder_is`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_real_name_is_never_replaced_but_a_placeholder_is}}

### `re_registering_other_metadata_is_refused_and_changes_nothing`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs re_registering_other_metadata_is_refused_and_changes_nothing}}

### `metadata_the_server_cannot_register_is_refused_with_the_rfc_codes`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs metadata_the_server_cannot_register_is_refused_with_the_rfc_codes}}

### `a_body_that_is_not_json_is_refused_with_the_rfc_code`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_body_that_is_not_json_is_refused_with_the_rfc_code}}

### `an_inconsistent_registration_is_refused`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs an_inconsistent_registration_is_refused}}

### `response_types_are_the_ones_the_grant_types_imply`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs response_types_are_the_ones_the_grant_types_imply}}

### `unknown_metadata_is_ignored`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs unknown_metadata_is_ignored}}

### `omitted_grant_types_are_authorization_code_alone`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs omitted_grant_types_are_authorization_code_alone}}

### `the_largest_metadata_within_the_limits_is_registered`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs the_largest_metadata_within_the_limits_is_registered}}

### `updating_a_registration_is_method_not_allowed`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs updating_a_registration_is_method_not_allowed}}

### `registration_responses_are_cache_suppressed`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs registration_responses_are_cache_suppressed}}

### `deleting_a_client_ends_its_grants_and_tokens`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs deleting_a_client_ends_its_grants_and_tokens}}

Relies on [`AuthenticatedClient::authenticate`](<../Authority/Authenticated Client Explanation.md#item-AuthenticatedClient--authenticate>), which turns down a client with no row.

### `a_deleted_clients_access_token_is_refused`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_deleted_clients_access_token_is_refused}}

### `a_deleted_client_reaches_the_owner_as_a_new_app`

Trust on first use decides this, not the delete: an id with no row is one the server has never seen.

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_deleted_client_reaches_the_owner_as_a_new_app}}

### `a_client_registered_again_is_not_disabled`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_client_registered_again_is_not_disabled}}

### `a_code_issued_before_a_delete_is_refused_after_re_registering`

Removing an app and adding it again is a delete and a registration under the same id, so what the first client was issued must not reach the second.

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_code_issued_before_a_delete_is_refused_after_re_registering}}

### `a_device_request_approved_before_a_delete_is_refused_after_re_registering`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_device_request_approved_before_a_delete_is_refused_after_re_registering}}

### `a_caller_cannot_delete_its_own_client`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_caller_cannot_delete_its_own_client}}

### `a_server_defined_client_is_read_but_never_registered_over_or_deleted`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_server_defined_client_is_read_but_never_registered_over_or_deleted}}

### `each_registration_route_refuses_a_request_without_a_token`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs each_registration_route_refuses_a_request_without_a_token}}

### `a_server_defines_its_launcher_s_and_authorization_app_s_clients`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs sign_in_query}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs LAUNCHER_SCOPE_QUERY}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs LAUNCHER_ROOT}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs AUTHORIZATION_APP_ROOT}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs registration_verdict}}

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_server_defines_its_launcher_s_and_authorization_app_s_clients}}

### `a_host_ensured_client_is_never_registered_over_deleted_or_disabled`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_host_ensured_client_is_never_registered_over_deleted_or_disabled}}

### `the_list_names_each_client_s_software_id_and_why_the_server_keeps_it`

The Owner's list is how the launcher tells, in one request, which catalog entries are added and which clients it can't add or remove. Relies on [`KeptClient::of`](<../Domain/Client Explanation.md#item-KeptClient--of>). Reads the list through [`listed_clients`](<Test Fixtures Explanation.md#item-listed_clients>) and [`find_client`](<Test Fixtures Explanation.md#item-find_client>).

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs the_list_names_each_client_s_software_id_and_why_the_server_keeps_it}}

### `a_disabled_host_ensured_client_is_enabled_at_boot`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_disabled_host_ensured_client_is_enabled_at_boot}}

### `a_launcher_preview_is_approved_with_a_warning_until_the_next_boot`

Restarts through [`restart_with_host_app_urls`](<Test Fixtures Explanation.md#item-restart_with_host_app_urls>) for the second launcher and Authorization app.

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_launcher_preview_is_approved_with_a_warning_until_the_next_boot}}

### `the_authorization_app_signs_in_from_a_sub_path_with_no_change`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs the_authorization_app_signs_in_from_a_sub_path_with_no_change}}

### `each_registration_route_takes_its_own_client_scope`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs each_registration_route_takes_its_own_client_scope}}

### `a_loopback_http_redirect_is_registered`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_loopback_http_redirect_is_registered}}
