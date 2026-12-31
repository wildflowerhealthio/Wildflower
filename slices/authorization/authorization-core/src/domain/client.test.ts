import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Client } from './index.ts'

describe('Client.Schema', () => {
  it("decodes a client's catalog entry and why the server keeps it", () => {
    // Arrange
    const encoded = {
      ...Schema.encodeSync(Client.Schema)(medicationViewer),
      softwareId: 'medications',
      kept: 'host_ensured',
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Client.Schema)(encoded)

    // Assert
    expect(decoded).toEqual({
      ...medicationViewer,
      softwareId: 'medications',
      kept: 'host_ensured',
    })
  })

  it('decodes a client with neither as null', () => {
    // Arrange
    const encoded = Schema.encodeSync(Client.Schema)(medicationViewer)

    // Act
    const decoded = Schema.decodeUnknownSync(Client.Schema)(encoded)

    // Assert
    expect(decoded).toEqual({ ...medicationViewer, softwareId: null, kept: null })
  })

  it('keeps a reason it does not know apart from no reason, and sends it back as it came', () => {
    // Arrange
    const encoded = {
      ...Schema.encodeSync(Client.Schema)(medicationViewer),
      kept: 'pinned_by_admin',
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Client.Schema)(encoded)

    // Assert
    expect(decoded.kept).toEqual({ _tag: 'UnrecognisedKeptReason', reason: 'pinned_by_admin' })
    expect(Schema.encodeSync(Client.Schema)(decoded)).toEqual(encoded)
  })

  it('refuses a body without either key, as the server always sends both', () => {
    // Arrange
    const {
      softwareId: _softwareId,
      kept: _kept,
      ...withNeither
    } = Schema.encodeSync(Client.Schema)(medicationViewer)

    // Act / Assert
    expect(() => Schema.decodeUnknownSync(Client.Schema)(withNeither)).toThrow()
  })
})

describe('Client.Schema’s launch page and logo', () => {
  it('are read from the row, and are null when it has none', () => {
    // Arrange
    const encoded = Schema.encodeSync(Client.Schema)(medicationViewer)
    const { initiateLoginUri: _launch, logoUri: _logo, ...withNeither } = encoded
    const launchable = {
      ...encoded,
      initiateLoginUri: 'https://medications.wildflowerhealth.io/',
      logoUri: 'https://medications.wildflowerhealth.io/logo.png',
    }

    // Act
    const read = [launchable, withNeither].map((row) =>
      Schema.decodeUnknownSync(Client.Schema)(row)
    )

    // Assert
    expect(read.map(({ initiateLoginUri, logoUri }) => [initiateLoginUri, logoUri])).toEqual([
      [launchable.initiateLoginUri, launchable.logoUri],
      [null, null],
    ])
  })
})

describe('Client.displayName', () => {
  it('names a client by the name it registered under', () => {
    // Arrange
    const clients = [medicationViewer]

    // Act
    const name = Client.displayName(clients, medicationViewer.clientId)

    // Assert
    expect(name).toBe('Medication Viewer')
  })

  it('falls back to the id while the clients load, for an unknown client, and for an unnamed one', () => {
    // Arrange
    const unnamed = { ...medicationViewer, clientId: 'unnamed', name: '' }

    // Act / Assert
    expect(Client.displayName(undefined, medicationViewer.clientId)).toBe(medicationViewer.clientId)
    expect(Client.displayName([medicationViewer], 'someone-else')).toBe('someone-else')
    expect(Client.displayName([unnamed], 'unnamed')).toBe('unnamed')
  })
})

describe('Client.mayRefresh', () => {
  it('holds for a client allowed the refresh_token grant, and not for one without it', () => {
    // Arrange
    const browsers = { ...medicationViewer, allowedGrantTypes: [] }
    const codeOnly = { ...medicationViewer, allowedGrantTypes: ['authorization_code'] }

    // Act / Assert
    expect(Client.mayRefresh(medicationViewer)).toBe(true)
    expect(Client.mayRefresh(browsers)).toBe(false)
    expect(Client.mayRefresh(codeOnly)).toBe(false)
  })
})

// Helpers

const medicationViewer = Schema.decodeUnknownSync(Client.Schema)({
  clientId: '9769f8b274370708d0d3ebb2e3e59b7c',
  name: 'Medication Viewer',
  kind: 'public',
  redirectUris: ['https://medications.wildflowerhealth.io/'],
  allowedScopes: ['system/MedicationRequest.rs'],
  allowedGrantTypes: ['authorization_code', 'refresh_token'],
  registeredAt: '2026-01-15T09:30:00.000Z',
  disabledAt: null,
  softwareId: null,
  essential: false,
  kept: null,
  refreshPolicy: { idleTtlSeconds: 604800, maxTtlSeconds: 2592000, endsWithBrowserSession: false },
})
