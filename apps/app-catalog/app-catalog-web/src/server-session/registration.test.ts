import { describe, expect, it } from 'vite-plus/test'

// The server's own catalog, whose entries its migrations register clients from.
import serverCatalogJson from '../../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }
import {
  APP_CATALOG_CLIENT_ID,
  APP_CATALOG_SCOPE,
  REGISTERED_REDIRECT_URI,
} from './registration.ts'

describe('the App Catalog’s registration', () => {
  it('should be the one a server sets up, so signing in warns of nothing new', () => {
    const entry = serverCatalogJson.find(({ name }) => name === 'Wildflower App Catalog')
    expect(entry?.preassignedCredentials.clientId).toBe(APP_CATALOG_CLIENT_ID)
    expect(entry?.preassignedCredentials.redirectUris).toEqual([REGISTERED_REDIRECT_URI])
    expect(entry?.scopes).toEqual(APP_CATALOG_SCOPE.split(' '))
  })
})
