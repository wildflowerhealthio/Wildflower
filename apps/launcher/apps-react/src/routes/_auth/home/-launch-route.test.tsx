import { cleanup, render, waitFor } from '@testing-library/react'
import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  APP_CATALOG,
  SERVER_DOCS,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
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
  const clinic: HomeScreen.Bookmark = {
    type: 'bookmark',
    id: 'clinic-bookmark',
    name: 'My clinic',
    subtitle: Option.none(),
    url: 'https://clinic.example/book',
  }
  const serverDocs = HomeScreen.makeApp(SERVER_DOCS.softwareId)
  const homeScreen = Option.some(HomeScreen.make([clinic, serverDocs]))
  const setUpApps = [APP_CATALOG, SERVER_DOCS]

  /** Opens `entryId` against a server minting `minted-launch`, giving the result, where it went and what was sent. */
  const open = async (
    entryId: string
  ): Promise<{
    readonly result: Either.Either<void, LaunchProblem>
    readonly navigatedTo: readonly string[]
    readonly sent: readonly string[]
  }> => {
    const requests = stubServer(() =>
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
      { homeScreen, setUpApps },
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

  it('launches an app through $set-context, at the launch page its client registered', async () => {
    expect(await open(HomeScreen.entryKeyOf(serverDocs))).toEqual({
      result: Either.void,
      navigatedTo: [
        'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
      ],
      sent: ['POST /$set-context'],
    })
  })

  it('launches an app set up on the server that the home screen doesn’t show', async () => {
    expect(await open(HomeScreen.appKeyOf(APP_CATALOG.softwareId))).toEqual({
      result: Either.void,
      navigatedTo: [
        'https://app-catalog.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
      ],
      sent: ['POST /$set-context'],
    })
  })

  it('goes home saying so for an app that isn’t set up on the server', async () => {
    expect(await open(HomeScreen.appKeyOf('gone'))).toEqual({
      result: Either.left(NOT_ON_HOME_SCREEN),
      navigatedTo: [],
      sent: [],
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
