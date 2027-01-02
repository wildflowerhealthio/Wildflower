import { cleanup, render, waitFor } from '@testing-library/react'
import { HomeScreen, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  type PickableLaunchPatient,
  pickableLaunchPatientOf,
} from '../../../launch-patient/picked-launch-patient.ts'
import {
  APP_CATALOG,
  SERVER_DOCS,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import {
  APP_NOT_SET_UP,
  type LaunchProblem,
  NOT_ON_HOME_SCREEN,
  SERVER_NEEDS_UPDATE,
  SET_UP_APPS_UNREAD,
} from './-launch-error.ts'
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
  /** An app on the home screen that is set up on the server no longer. */
  const gone = HomeScreen.makeApp('3c9e3d4a-0b1f-4c2d-8e5f-6a7b8c9d0e1f')
  /** An app set up on the server that the home screen doesn't show. */
  const lister = {
    softwareId: '7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    clientId: 'lister',
    name: 'Lister’s Lab Results',
    launchPage: 'https://lab-results.example/launch',
    logo: Option.none(),
  }
  const homeScreen = Option.some(HomeScreen.make([clinic, serverDocs, gone]))
  const setUpApps = Option.some([APP_CATALOG, SERVER_DOCS, lister])

  /**
   * Opens `entryId` for `launchPatient` against a server minting
   * `minted-launch`, giving the result, where it went and what was sent.
   */
  const open = async (
    entryId: string,
    readSetUpApps: Option.Option<readonly SetUpApp[]> = setUpApps,
    serverNeedsUpdate = false,
    launchPatient: Option.Option<PickableLaunchPatient> = Option.none()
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
        launchPatient,
        navigate: (url) => {
          navigatedTo.push(url)
        },
      },
      { homeScreen, setUpApps: readSetUpApps, serverNeedsUpdate },
      entryId
    )
    return { result, navigatedTo, sent: requests.map(({ method, path }) => `${method} ${path}`) }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens a bookmark’s page as it is, with no server call, whoever is picked', async () => {
    expect(
      await open(
        HomeScreen.entryKeyOf(clinic),
        setUpApps,
        false,
        pickableLaunchPatientOf({ id: 'lovelace', displayName: 'Ada Lovelace' })
      )
    ).toEqual({
      result: Either.void,
      navigatedTo: ['https://clinic.example/book'],
      sent: [],
    })
  })

  it('launches an app for the patient picked', async () => {
    const requests = stubServer(() =>
      Response.json({
        resourceType: 'Parameters',
        parameter: [{ name: 'launchID', valueString: 'minted-launch' }],
      })
    )

    await openEntry(
      {
        runAuthed: testRunAuthed,
        launchPatient: pickableLaunchPatientOf({ id: 'lovelace', displayName: 'Ada Lovelace' }),
        navigate: () => undefined,
      },
      { homeScreen, setUpApps, serverNeedsUpdate: false },
      HomeScreen.entryKeyOf(serverDocs)
    )

    expect(requests.map(({ body }) => body)).toEqual([
      {
        resourceType: 'Parameters',
        parameter: [
          { name: 'appID', valueString: SERVER_DOCS.softwareId },
          { name: 'patient', valueReference: { reference: 'Patient/lovelace' } },
        ],
      },
    ])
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

  it('launches the App Catalog, which Settings links, though the home screen doesn’t show it', async () => {
    expect(await open(HomeScreen.appKeyOf(APP_CATALOG.softwareId))).toEqual({
      result: Either.void,
      navigatedTo: [
        'https://app-catalog.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
      ],
      sent: ['POST /$set-context'],
    })
  })

  it('goes home saying so for an app on the home screen that isn’t set up on the server', async () => {
    expect(await open(HomeScreen.entryKeyOf(gone))).toEqual({
      result: Either.left(APP_NOT_SET_UP),
      navigatedTo: [],
      sent: [],
    })
  })

  it('goes home saying so for any other app set up on the server that the home screen doesn’t show', async () => {
    expect(await open(HomeScreen.appKeyOf(lister.softwareId))).toEqual({
      result: Either.left(NOT_ON_HOME_SCREEN),
      navigatedTo: [],
      sent: [],
    })
  })

  it('while the apps set up are unread, opens a bookmark, and says so of an app', async () => {
    expect([
      await open(HomeScreen.entryKeyOf(clinic), Option.none()),
      await open(HomeScreen.entryKeyOf(serverDocs), Option.none()),
    ]).toEqual([
      { result: Either.void, navigatedTo: ['https://clinic.example/book'], sent: [] },
      { result: Either.left(SET_UP_APPS_UNREAD), navigatedTo: [], sent: [] },
    ])
  })

  it('on a server that needs an update, opens a bookmark, and says so of an app', async () => {
    expect([
      await open(HomeScreen.entryKeyOf(clinic), Option.some([]), true),
      await open(HomeScreen.entryKeyOf(serverDocs), Option.some([]), true),
    ]).toEqual([
      { result: Either.void, navigatedTo: ['https://clinic.example/book'], sent: [] },
      { result: Either.left(SERVER_NEEDS_UPDATE), navigatedTo: [], sent: [] },
    ])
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
