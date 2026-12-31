/**
 * This console's OAuth client registration, and the one place the published
 * page's identity is written down.
 *
 * The console signs in as the **public PKCE client
 * `664a01e8614050cd82ffe90350b81413`**, which every Wildflower server defines
 * from the console's entry in its own app catalog
 * (`apps/host/wildflower-server/wildflower-server-rust/catalog/apps.json`).
 * The registration is the server's, so a request outside it (another scope,
 * another redirect) is refused at `/oauth/authorize` rather than put to the
 * Owner: a test holds this module to the entry, and a copy of the console
 * served anywhere else, a PR preview included, can't sign in.
 *
 * The **redirect URI is not written down here** — it is derived from where the
 * page is served, by `authorization-core/smart-client`'s `redirectUriForPage`.
 *
 * Neither are the **requested scopes**: they are the standalone-launch
 * vocabulary `STANDALONE_LAUNCH_SCOPES` in `authorization-core/smart-client`.
 */

/** The `client_id` the server defines the console's client under. */
const CLIENT_ID = '664a01e8614050cd82ffe90350b81413'

/**
 * The redirect URI of the **published** console, on its own origin, and the
 * one the server registers. Every other copy derives its own.
 */
const REGISTERED_REDIRECT_URI = 'https://server-docs.wildflowerhealth.io/'

/**
 * The `sessionStorage` key this console's retained sign-in request lives at,
 * namespaced because the console shares the flow in
 * `authorization-core/smart-client` with the hosted launcher and Wildflower
 * Authorization, so no two of them could share a key wherever they are served.
 * The stored key keeps its `pending-authorization` spelling, so a sign-in that
 * is away across a deploy still finds its request when it comes back.
 */
const RETAINED_SIGN_IN_REQUEST_KEY = 'server-docs-web.pending-authorization'

export { CLIENT_ID, RETAINED_SIGN_IN_REQUEST_KEY, REGISTERED_REDIRECT_URI }
