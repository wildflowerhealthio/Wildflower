import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Either, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  HomeScreen,
  homeScreenSearchOf,
  HomeScreenText,
  makeHomeScreenResource,
  rewriteHomeScreenResource,
  type StoredHomeScreen,
  storedHomeScreenOf,
  versionTagOf,
} from '../index.ts'
import { homeScreen as anyHomeScreen } from './home-screen.test-helpers.ts'

const FHIR_BASE = 'https://ruth.wildflower.example'
const EXTENSION_URL = 'https://launcher.wildflowerhealth.io/home-screen'

const appCatalog = HomeScreen.makeApp('06aca74c-62ff-491a-a66f-400c23e5e945')

/** The extension that holds a home screen showing only the App Catalog. */
const appCatalogExtension = {
  url: EXTENSION_URL,
  valueString: JSON.stringify({
    version: 2,
    entries: [{ type: 'app', softwareId: appCatalog.softwareId }],
  }),
}

/** `resource` as the server stores it: with an id and a version. */
const storedAs = (
  resource: object,
  { id, versionId }: { readonly id: string; readonly versionId: string }
): Record<string, unknown> => ({
  ...resource,
  id,
  meta: { versionId, lastUpdated: '2026-12-28T10:00:00Z' },
})

/** What a stored resource's home screen text holds, with its id and version. */
const textOf = (
  resource: unknown
): Either.Either<
  { readonly id: string; readonly versionId: string; readonly text: HomeScreenText },
  unknown
> =>
  Either.map(storedHomeScreenOf(resource), ({ id, versionId, text }) => ({ id, versionId, text }))

describe('makeHomeScreenResource', () => {
  it('keeps the home screen under the launcher’s code, the Owner as an absolute subject', () => {
    expect(makeHomeScreenResource(FHIR_BASE, HomeScreen.make([appCatalog]))).toEqual({
      resourceType: 'Basic',
      code: { coding: [{ system: 'https://launcher.wildflowerhealth.io', code: 'home-screen' }] },
      subject: { reference: 'https://ruth.wildflower.example/Person/owner' },
      extension: [appCatalogExtension],
    })
  })
})

describe('homeScreenSearchOf', () => {
  it('searches by the launcher’s code and the absolute Owner', () => {
    expect(homeScreenSearchOf(FHIR_BASE)).toEqual({
      code: 'https://launcher.wildflowerhealth.io|home-screen',
      subject: 'https://ruth.wildflower.example/Person/owner',
    })
  })
})

describe('storedHomeScreenOf', () => {
  it('reads back every home screen the launcher stores, with its id and version', () => {
    fc.assert(
      fc.property(anyHomeScreen, (homeScreen) => {
        const stored = storedAs(makeHomeScreenResource(FHIR_BASE, homeScreen), {
          id: 'home',
          versionId: '7',
        })
        expect(textOf(stored)).toEqual(
          Either.right({
            id: 'home',
            versionId: '7',
            text: HomeScreenText.Readable({ homeScreen }),
          })
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('names the stored version by the tag If-Match takes, from meta.versionId', () => {
    expect(versionTagOf({ versionId: '3' })).toBe('W/"3"')
  })

  it('keeps the id and version of a resource whose text a newer launcher wrote, or that is damaged', () => {
    const resource = makeHomeScreenResource(FHIR_BASE, HomeScreen.make([appCatalog]))
    const withExtensions = (extension: readonly object[]): Record<string, unknown> =>
      storedAs({ ...resource, extension }, { id: 'home', versionId: '2' })
    expect(
      [
        withExtensions([{ url: EXTENSION_URL, valueString: JSON.stringify({ version: 9 }) }]),
        withExtensions([{ url: EXTENSION_URL, valueString: '{' }]),
        withExtensions([]),
        withExtensions([appCatalogExtension, appCatalogExtension]),
      ].map((stored) =>
        Either.map(textOf(stored), ({ id, versionId, text }) => [id, versionId, text._tag])
      )
    ).toEqual([
      Either.right(['home', '2', 'FromNewerLauncher']),
      Either.right(['home', '2', 'Damaged']),
      Either.right(['home', '2', 'Damaged']),
      Either.right(['home', '2', 'Damaged']),
    ])
  })

  it('reads nothing that is not a stored Basic', () => {
    const resource = makeHomeScreenResource(FHIR_BASE, HomeScreen.make([]))
    expect(
      [
        resource,
        { ...storedAs(resource, { id: 'home', versionId: '1' }), resourceType: 'Patient' },
        { ...storedAs(resource, { id: 'home', versionId: '1' }), meta: {} },
      ].map((notStored) => Either.isLeft(storedHomeScreenOf(notStored)))
    ).toEqual([true, true, true])
  })
})

describe('rewriteHomeScreenResource', () => {
  it('changes only the home screen’s text, leaving every other field and extension as read', () => {
    const otherExtension = { url: 'https://other.example/note', valueString: 'kept' }
    const stored = storedAs(
      {
        ...makeHomeScreenResource(FHIR_BASE, HomeScreen.make([])),
        text: { status: 'generated', div: '<div>x</div>' },
        extension: [otherExtension, { ...appCatalogExtension, id: 'kept-id' }, otherExtension],
        subject: { reference: 'https://old.example/Person/owner' },
      },
      { id: 'home', versionId: '4' }
    )
    const storedHomeScreen = Either.getOrThrow(storedHomeScreenOf(stored))
    const changed = HomeScreen.make([])
    expect(rewriteHomeScreenResource(storedHomeScreen, changed)).toEqual({
      ...stored,
      extension: [
        otherExtension,
        {
          url: EXTENSION_URL,
          id: 'kept-id',
          valueString: JSON.stringify({ version: 2, entries: [] }),
        },
        otherExtension,
      ],
    })
  })

  it('puts the home screen’s text last when the resource held none, and keeps only the first of several', () => {
    const otherExtension = { url: 'https://other.example/note', valueString: 'kept' }
    const resourceWith = (extension: readonly object[]): StoredHomeScreen =>
      Either.getOrThrow(
        storedHomeScreenOf(
          storedAs(
            { ...makeHomeScreenResource(FHIR_BASE, HomeScreen.make([])), extension },
            { id: 'home', versionId: '1' }
          )
        )
      )
    const written = { url: EXTENSION_URL, valueString: JSON.stringify({ version: 2, entries: [] }) }
    expect([
      rewriteHomeScreenResource(resourceWith([otherExtension]), HomeScreen.make([]))['extension'],
      rewriteHomeScreenResource(
        resourceWith([appCatalogExtension, otherExtension, appCatalogExtension]),
        HomeScreen.make([])
      )['extension'],
    ]).toEqual([
      [otherExtension, written],
      [written, otherExtension],
    ])
  })
})
