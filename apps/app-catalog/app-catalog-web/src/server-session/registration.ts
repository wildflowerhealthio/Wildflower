/**
 * What the App Catalog signs in to a server as. The server's migration
 * `0059_set_up_the_server_s_own_apps` registers the same client, and the
 * server's own catalog lists it; `registration.test.ts` holds these to that
 * entry.
 */

/** The App Catalog's OAuth client id. */
const APP_CATALOG_CLIENT_ID = 'bd9c825b55b0b3e30e798f0831c8596b'

/**
 * What the App Catalog asks for: to be launched, and to see
 * (`wildflower/Client.r`), add (`.c`) and remove (`.d`) the apps set up on the
 * server. No health data.
 */
const APP_CATALOG_SCOPE = 'openid launch wildflower/Client.crd'

/** Where the published App Catalog returns from a sign-in; any other copy derives its own. */
const REGISTERED_REDIRECT_URI = 'https://app-catalog.wildflowerhealth.io/'

/** The `sessionStorage` key a sign-in in progress is kept at across the redirect. */
const RETAINED_SIGN_IN_REQUEST_KEY = 'app-catalog-web.sign-in'

export {
  APP_CATALOG_CLIENT_ID,
  APP_CATALOG_SCOPE,
  REGISTERED_REDIRECT_URI,
  RETAINED_SIGN_IN_REQUEST_KEY,
}
