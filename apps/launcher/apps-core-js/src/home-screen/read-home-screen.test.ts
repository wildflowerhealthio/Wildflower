import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HomeScreen, HomeScreenText, makeHomeScreenResource, readHomeScreen } from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const medications = HomeScreen.make([
  HomeScreen.makeCatalogApp(
    {
      catalog: 'https://app-catalog.wildflowerhealth.io/',
      id: '51a557fd-12cb-427b-8136-5150f6ae5628',
    },
    Option.none()
  ),
])

/** A searchset holding `resources`, as the server answers a search. */
const searchsetOf = (resources: readonly object[]): object => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource, search: { mode: 'match' } })),
})

/** A stored home-screen resource holding `homeScreen`, as resource `id` at `versionId`. */
const storedResource = (id: string, versionId: string, homeScreen = medications): object => ({
  ...makeHomeScreenResource(SERVER_ORIGIN, homeScreen),
  id,
  meta: { versionId },
})

/** What `readHomeScreen` answered, by id, version and what its text holds. */
const shownOf = (
  outcome: Either.Either<
    Option.Option<{ id: string; versionId: string; text: HomeScreenText }>,
    unknown
  >
): unknown =>
  Either.map(
    outcome,
    Option.map(({ id, versionId, text }) => ({ id, versionId, text }))
  )

describe('readHomeScreen', () => {
  it('searches by the launcher’s code and the Owner as an absolute reference', async () => {
    const { requests } = await runAgainstServer(readHomeScreen, () => ({
      status: 200,
      body: searchsetOf([]),
    }))
    expect(
      requests.map(({ method, url }) => {
        const { origin, pathname, searchParams } = new URL(url)
        return { method, origin, pathname, search: Object.fromEntries(searchParams) }
      })
    ).toEqual([
      {
        method: 'GET',
        origin: SERVER_ORIGIN,
        pathname: '/Basic',
        search: {
          code: 'https://launcher.wildflowerhealth.io|home-screen',
          subject: 'https://ruth.wildflower.example/Person/owner',
        },
      },
    ])
  })

  it('answers none before the first write', async () => {
    const { outcome } = await runAgainstServer(readHomeScreen, () => ({
      status: 200,
      body: searchsetOf([]),
    }))
    expect(outcome).toEqual(Either.right(Option.none()))
  })

  it('answers the stored home screen with its id and version', async () => {
    const { outcome } = await runAgainstServer(readHomeScreen, () => ({
      status: 200,
      body: searchsetOf([storedResource('home', '4')]),
    }))
    expect(shownOf(outcome)).toEqual(
      Either.right(
        Option.some({
          id: 'home',
          versionId: '4',
          text: HomeScreenText.Readable({ homeScreen: medications }),
        })
      )
    )
  })

  it('uses the same one of several every time: the lowest id', async () => {
    const [first, second] = await Promise.all(
      [
        [storedResource('b-home', '2'), storedResource('a-home', '5')],
        [storedResource('a-home', '5'), storedResource('b-home', '2')],
      ].map((resources) =>
        runAgainstServer(readHomeScreen, () => ({ status: 200, body: searchsetOf(resources) }))
      )
    )
    expect([first?.outcome, second?.outcome].map(Either.map(Option.map(({ id }) => id)))).toEqual([
      Either.right(Option.some('a-home')),
      Either.right(Option.some('a-home')),
    ])
  })

  it('answers a home screen a newer launcher wrote, or a damaged one, as such', async () => {
    const withText = (valueString: string): object => ({
      ...storedResource('home', '3'),
      extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString }],
    })
    const outcomes = await Promise.all(
      [withText('{"version":2}'), withText('{')].map((resource) =>
        runAgainstServer(readHomeScreen, () => ({ status: 200, body: searchsetOf([resource]) }))
      )
    )
    expect(
      outcomes.map(({ outcome }) =>
        Either.map(
          outcome,
          Option.map(({ text }) => text._tag)
        )
      )
    ).toEqual([
      Either.right(Option.some('FromNewerLauncher')),
      Either.right(Option.some('Damaged')),
    ])
  })

  it('reads past a searchset entry that is not a match', async () => {
    const { outcome } = await runAgainstServer(readHomeScreen, () => ({
      status: 200,
      body: {
        resourceType: 'Bundle',
        type: 'searchset',
        entry: [
          {
            resource: { resourceType: 'OperationOutcome', issue: [] },
            search: { mode: 'outcome' },
          },
        ],
      },
    }))
    expect(outcome).toEqual(Either.right(Option.none()))
  })
})
