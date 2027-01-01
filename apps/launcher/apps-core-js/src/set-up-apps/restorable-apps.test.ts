import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { makeRestorableApps, SERVER_CATALOG_SOFTWARE_IDS } from '../index.ts'
import { serverCatalogJson, serverCatalogSetUpApps } from './set-up-apps.test-helpers.ts'

const serverCatalog = Schema.decodeUnknownSync(AppCatalog.Catalog)(serverCatalogJson)

describe('makeRestorableApps', () => {
  it('offers the server’s own apps that aren’t set up, each with the registration its entry asks for', () => {
    const withoutAppCatalog = serverCatalogSetUpApps.filter(
      ({ softwareId }) => softwareId !== SERVER_CATALOG_SOFTWARE_IDS.appCatalog
    )
    expect(
      makeRestorableApps(serverCatalog, withoutAppCatalog).map(({ app, clientMetadata }) => [
        app.id,
        clientMetadata.software_id,
        clientMetadata.client_id,
      ])
    ).toEqual([
      [
        SERVER_CATALOG_SOFTWARE_IDS.appCatalog,
        SERVER_CATALOG_SOFTWARE_IDS.appCatalog,
        serverCatalogJson[0]?.preassignedCredentials.clientId,
      ],
    ])
  })

  it('offers none while every app the server came with is set up', () => {
    expect(makeRestorableApps(serverCatalog, serverCatalogSetUpApps)).toEqual([])
  })

  it('leaves out an entry that asks for no registration the server can take', () => {
    const [appCatalog] = serverCatalog
    if (appCatalog === undefined) throw new Error('the server’s catalog lists the App Catalog')
    const { preassignedCredentials: _credentials, ...withoutCredentials } = appCatalog
    expect(makeRestorableApps([withoutCredentials], [])).toEqual([])
  })
})
