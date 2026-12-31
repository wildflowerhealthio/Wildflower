import {
  redirectUriForPage,
  STANDALONE_LAUNCH_SCOPES,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { describe, expect, it } from 'vite-plus/test'

// The catalog a Wildflower server answers, which the server embeds.
import serverCatalog from '../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }

import { CLIENT_ID, RETAINED_SIGN_IN_REQUEST_KEY, REGISTERED_REDIRECT_URI } from './smart-client.ts'

describe('the client registration', () => {
  it('is what the server’s own app catalog registers the console with', () => {
    // The server defines the console's client from this entry and holds each
    // request to it, so drift between these constants and the entry fails the
    // flow at `/oauth/authorize`.
    expect(serverCatalog).toMatchObject([
      {
        name: 'Wildflower Server Docs',
        launchUrl: REGISTERED_REDIRECT_URI,
        preassignedCredentials: {
          clientId: CLIENT_ID,
          redirectUris: [REGISTERED_REDIRECT_URI],
        },
        scopes: [...STANDALONE_LAUNCH_SCOPES],
      },
    ])
  })

  it('is what the published console derives for itself, byte for byte', () => {
    // The console no longer picks its redirect from a list — it derives one from
    // where it is served. For the published copy that derivation MUST land back
    // on the registered entry, or the production console would present an
    // unregistered redirect, which the server refuses.
    expect(redirectUriForPage(REGISTERED_REDIRECT_URI)).toBe(REGISTERED_REDIRECT_URI)
  })
})

describe('RETAINED_SIGN_IN_REQUEST_KEY', () => {
  it('is namespaced to this console, not to the shared flow', () => {
    // `authorization-core/smart-client` takes the key as a parameter precisely so
    // two Wildflower pages on `wildflowerhealth.io` cannot read each other's
    // retained sign-in request. A key that dropped the app prefix would undo that. The
    // prefix is the package's name, as the launcher's is: the client id is
    // random, so it names no app.
    expect(RETAINED_SIGN_IN_REQUEST_KEY).toBe('server-docs-web.pending-authorization')
  })
})
