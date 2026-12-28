import { cleanup, render, waitFor } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  HomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Either, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubCatalogAndServer, testRunAuthed } from '../../../stub-server.test-helpers.tsx'
import { type LaunchProblem, NOT_ON_HOME_SCREEN } from './-launch-error.ts'
import { LaunchScreen, openEntry } from './launch.$id.tsx'

describe('LaunchScreen', () => {
  afterEach(() => {
    cleanup()
  })

  it('should launch the app named in the route once, and stay while the tab moves to it', async () => {
    // Arrange — `launch` has already sent the tab on.
    const run = recordingRun(Either.void)

    // Act
    const { rerender } = render(<LaunchScreen id="medications" {...run.props} />)
    rerender(<LaunchScreen id="medications" {...run.props} />)

    // Assert — one launch despite the re-render, and no bounce home.
    await waitFor(() => {
      expect(run.launched).toEqual(['medications'])
    })
    expect(run.wentHome).toEqual([])
  })

  it('should go home carrying the failure for the banner', async () => {
    const run = recordingRun(Either.left(NOT_ON_HOME_SCREEN))

    render(<LaunchScreen id="medications" {...run.props} />)

    await waitFor(() => {
      expect(run.wentHome).toEqual([NOT_ON_HOME_SCREEN])
    })
  })
})

describe('openEntry', () => {
  const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
    Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
  )
  const catalogReadings = [
    CatalogReading.Live({ baseUrl: WILDFLOWER_CATALOG_SOURCE.baseUrl, apps: bundledApps }),
  ]
  const clinic: HomeScreen.Bookmark = {
    type: 'bookmark',
    id: 'clinic-bookmark',
    name: 'My clinic',
    subtitle: Option.none(),
    url: 'https://clinic.example/book',
  }
  const plots = HomeScreen.makeCatalogApp(
    { catalog: WILDFLOWER_CATALOG_SOURCE.baseUrl.href, id: 'a5ad037f-9814-4ffc-b8d3-9ef3ca0d0e0a' },
    Option.none()
  )
  const homeScreen = Option.some(HomeScreen.make([clinic, plots]))

  /** Opens `entryId` against a server minting `minted-launch`, giving the result, where it went and what was sent. */
  const open = async (
    entryId: string
  ): Promise<{
    readonly result: Either.Either<void, LaunchProblem>
    readonly navigatedTo: readonly string[]
    readonly sent: readonly string[]
  }> => {
    const requests = stubCatalogAndServer([], () =>
      Response.json({
        resourceType: 'Parameters',
        parameter: [{ name: 'launchID', valueString: 'minted-launch' }],
      })
    )
    const navigatedTo: string[] = []
    const result = await openEntry(
      {
        runAuthed: testRunAuthed,
        navigate: (url) => {
          navigatedTo.push(url)
        },
      },
      { homeScreen, catalogReadings },
      entryId
    )
    return { result, navigatedTo, sent: requests.map(({ method, path }) => `${method} ${path}`) }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens a bookmark’s page with no server call', async () => {
    expect(await open(HomeScreen.entryKeyOf(clinic))).toEqual({
      result: Either.void,
      navigatedTo: ['https://clinic.example/book'],
      sent: [],
    })
  })

  it('launches a catalog app through $set-context', async () => {
    expect(await open(HomeScreen.entryKeyOf(plots))).toEqual({
      result: Either.void,
      navigatedTo: [
        'https://plots.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
      ],
      sent: ['POST /$set-context'],
    })
  })

  it('goes home saying so for an entry that isn’t on the home screen', async () => {
    expect(await open('not-on-it')).toEqual({
      result: Either.left(NOT_ON_HOME_SCREEN),
      navigatedTo: [],
      sent: [],
    })
  })
})

// Helpers

/** `LaunchScreen`'s `launch` and `goHome`, answering `result` and recording each call. */
const recordingRun = (
  result: Either.Either<void, LaunchProblem>
): {
  readonly props: {
    readonly launch: (id: string) => Promise<Either.Either<void, LaunchProblem>>
    readonly goHome: (problem: LaunchProblem) => void
  }
  readonly launched: string[]
  readonly wentHome: LaunchProblem[]
} => {
  const launched: string[] = []
  const wentHome: LaunchProblem[] = []
  return {
    launched,
    wentHome,
    props: {
      launch: (id) => {
        launched.push(id)
        return Promise.resolve(result)
      },
      goHome: (problem) => {
        wentHome.push(problem)
      },
    },
  }
}
