import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Either, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  HomeScreen,
  homeScreenResourceOf,
  homeScreenSearchOf,
  storedHomeScreenOf,
  versionTagOf,
} from '../index.ts'
import { homeScreen as anyHomeScreen } from './home-screen.test-helpers.ts'

const FHIR_BASE = 'https://ruth.wildflower.example'

/** The extension that holds a home screen showing only Medications. */
const medicationsExtension = {
  url: 'https://launcher.wildflowerhealth.io/home-screen',
  valueString: JSON.stringify({
    version: 1,
    entries: [
      {
        type: 'catalog-app',
        catalog: 'https://app-catalog.wildflowerhealth.io/',
        id: '51a557fd-12cb-427b-8136-5150f6ae5628',
      },
    ],
  }),
}

const medications: HomeScreen.CatalogApp = {
  type: 'catalog-app',
  catalog: 'https://app-catalog.wildflowerhealth.io/',
  id: '51a557fd-12cb-427b-8136-5150f6ae5628',
}

/** `resource` as the server stores it: with an id and a version. */
const storedAs = (
  resource: object,
  { id, versionId }: { readonly id: string; readonly versionId: string }
): object => ({ ...resource, id, meta: { versionId, lastUpdated: '2026-12-28T10:00:00Z' } })

describe('homeScreenResourceOf', () => {
  it('keeps the home screen under the launcher’s code, the Owner as an absolute subject', () => {
    expect(homeScreenResourceOf(FHIR_BASE, HomeScreen.make([medications]))).toEqual({
      resourceType: 'Basic',
      code: {
        coding: [{ system: 'https://launcher.wildflowerhealth.io', code: 'home-screen' }],
      },
      subject: { reference: 'https://ruth.wildflower.example/Person/owner' },
      extension: [medicationsExtension],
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
        const stored = storedAs(homeScreenResourceOf(FHIR_BASE, homeScreen), {
          id: 'home',
          versionId: '7',
        })
        expect(storedHomeScreenOf(stored)).toEqual(
          Either.right({ id: 'home', versionId: '7', homeScreen: Either.right(homeScreen) })
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('names the stored version by the tag If-Match takes, from meta.versionId', () => {
    expect(versionTagOf({ versionId: '3' })).toBe('W/"3"')
  })

  it('keeps the id and version of a resource whose home screen does not decode', () => {
    const resource = homeScreenResourceOf(FHIR_BASE, HomeScreen.make([medications]))
    const withText = (valueString: string): object =>
      storedAs(
        {
          ...resource,
          extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString }],
        },
        { id: 'home', versionId: '2' }
      )
    const unreadable = [
      withText(JSON.stringify({ version: 9, entries: [] })),
      withText('{'),
      storedAs({ ...resource, extension: [] }, { id: 'home', versionId: '2' }),
      storedAs(
        { ...resource, extension: [medicationsExtension, medicationsExtension] },
        { id: 'home', versionId: '2' }
      ),
    ]
    expect(
      unreadable.map((stored) =>
        Either.map(storedHomeScreenOf(stored), ({ id, versionId, homeScreen }) => ({
          id,
          versionId,
          decodes: Either.isRight(homeScreen),
        }))
      )
    ).toEqual(unreadable.map(() => Either.right({ id: 'home', versionId: '2', decodes: false })))
  })

  it('reads past extensions that are not the home screen’s', () => {
    const resource = homeScreenResourceOf(FHIR_BASE, HomeScreen.make([medications]))
    const stored = storedAs(
      {
        ...resource,
        extension: [{ url: 'https://other.example/note', valueString: 'x' }, medicationsExtension],
      },
      { id: 'home', versionId: '4' }
    )
    expect(Either.map(storedHomeScreenOf(stored), ({ homeScreen }) => homeScreen)).toEqual(
      Either.right(Either.right(HomeScreen.make([medications])))
    )
  })

  it('reads nothing that is not a stored Basic', () => {
    const resource = homeScreenResourceOf(FHIR_BASE, HomeScreen.make([]))
    expect(
      [
        resource,
        { ...storedAs(resource, { id: 'home', versionId: '1' }), resourceType: 'Patient' },
        { ...storedAs(resource, { id: 'home', versionId: '1' }), meta: {} },
      ].map((notStored) => Either.isLeft(storedHomeScreenOf(notStored)))
    ).toEqual([true, true, true])
  })
})
