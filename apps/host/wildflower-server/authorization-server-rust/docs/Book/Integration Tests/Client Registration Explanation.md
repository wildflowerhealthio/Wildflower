# Client Registration

{{#covers apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs}}

The standard way in for a [client](<../Domain/Client Explanation.md>): the launcher adds an app from the catalog by registering its client at `POST /authorization/register` (RFC 7591), and removes it with `DELETE /authorization/register/{clientId}` (RFC 7592). **A registered client is an ordinary client trusted on first use**: signing in inside its registration shows the Owner no change, and stepping outside it still reaches the Owner with a warning. **A registration is never widened or narrowed here**: presenting other metadata for a stored `client_id` is refused and changes nothing, and presenting the same metadata only fills in the name and `software_id`. **Deleting a client ends everything it holds.** The server-defined clients are read here, never registered over or deleted.

The writes go through [`ClientsRegistrar::register`](<../Capabilities/Access/Clients Explanation.md#item-ClientsRegistrar--register>) and [`ClientsDeleter::delete`](<../Capabilities/Access/Clients Explanation.md#item-ClientsDeleter--delete>); the read through [`ClientsReader::get`](<../Capabilities/Access/Clients Explanation.md#item-ClientsReader--get>). The file's own helpers post the [catalog-style metadata](#item-catalog_metadata) and call the three routes.

## `integration::client_registration`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs catalog_metadata}}

### `a_preassigned_client_id_is_registered_and_reads_back`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_preassigned_client_id_is_registered_and_reads_back}}

### `a_client_id_is_percent_encoded_in_its_configuration_endpoint`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_client_id_is_percent_encoded_in_its_configuration_endpoint}}

### `a_registered_client_signs_in_with_no_registration_change`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_registered_client_signs_in_with_no_registration_change}}

Relies on [`PresentedClientChange::from_presented_registration`](<../Domain/Client Explanation.md#item-PresentedClientChange--from_presented_registration>), which reads the stored row like any other.

### `a_registration_without_a_client_id_is_given_one`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_registration_without_a_client_id_is_given_one}}

### `re_registering_a_seeded_client_s_metadata_fills_in_its_software_id`

The migrations still seed the catalog apps' clients under the ids the catalog lists, so adding one of those apps registers a `client_id` that is already stored.

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs re_registering_a_seeded_client_s_metadata_fills_in_its_software_id}}

### `re_registering_other_metadata_is_refused_and_changes_nothing`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs re_registering_other_metadata_is_refused_and_changes_nothing}}

### `metadata_the_server_cannot_register_is_refused_with_the_rfc_codes`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs metadata_the_server_cannot_register_is_refused_with_the_rfc_codes}}

### `deleting_a_client_ends_its_grants_and_tokens`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs deleting_a_client_ends_its_grants_and_tokens}}

Relies on [`AuthenticatedClient::authenticate`](<../Authority/Authenticated Client Explanation.md#item-AuthenticatedClient--authenticate>), which turns down a client with no row.

### `a_server_defined_client_is_read_but_never_registered_over_or_deleted`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs a_server_defined_client_is_read_but_never_registered_over_or_deleted}}

### `each_registration_route_takes_its_own_client_scope`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/client_registration.rs each_registration_route_takes_its_own_client_scope}}
