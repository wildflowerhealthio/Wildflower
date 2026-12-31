import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  HomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Match, Option, Schema } from 'effect'
import type { JSX } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
  }
})

import {
  holdingNoClient,
  type HomeScreenStore,
  homeScreenStore,
  renderWithQueryClient,
  requestedUrlOf,
  type ServerAnswer,
  type ServerRequest,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { CatalogBrowser } from './-catalog-browser.tsx'
import styles from './-catalog-browser.module.css'

routeContext.runAuthed = testRunAuthed

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

const appNamed = (name: string): AppCatalog.App => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return app
}

/** The client id `app`'s entry registers under. */
const clientIdOf = (app: AppCatalog.App): string => {
  if (app.preassignedCredentials === undefined)
    throw new Error(`${app.name} carries no credentials`)
  return app.preassignedCredentials.clientId
}

const medications = appNamed('Wildflower Medications')
const plots = appNamed('Wildflower Plots')
const assistant = appNamed('Wildflower Assistant')
const derivation = appNamed('Wildflower Derivation')
const strength = appNamed('Wildflower Strength')
const pebble = appNamed('FHIR Sync for Pebble')
const medicationViewer = appNamed('Medication Viewer')
const { preassignedCredentials: _medicationsCredentials, ...medicationsFields } = medications
const withoutCredentials: AppCatalog.App = {
  ...medicationsFields,
  id: '7f1b5c2e-0d4a-4e8b-9c3f-2a6d8e0b1c45',
  name: 'An app with no credentials',
  registrationModes: [],
}

/** The client the server holds for `app`, registered for `softwareId`, if any. */
const storedClientOf = (app: AppCatalog.App, softwareId: string | undefined): object => ({
  client_id: clientIdOf(app),
  client_id_issued_at: 1_798_400_000,
  redirect_uris: [],
  grant_types: ['authorization_code'],
  token_endpoint_auth_method: 'none',
  client_name: app.name,
  scope: '',
  ...(softwareId === undefined ? {} : { software_id: softwareId }),
  registration_client_uri: `https://server.example/authorization/register/${clientIdOf(app)}`,
})

const pathOf = (app: AppCatalog.App): string => `/authorization/register/${clientIdOf(app)}`

/** A server answering each read of a path in `stored` with its response, and holding no other client. */
const holding =
  (stored: ReadonlyMap<string, Response>): ServerAnswer =>
  (request) => {
    const answer = stored.get(request.path)
    return request.method === 'GET' && answer !== undefined
      ? answer.clone()
      : holdingNoClient(request)
  }

/** A catalog app whose credentials list no redirect URI. */
const withoutRedirectUris: AppCatalog.App = {
  ...medications,
  id: '5d0c6b8e-2f4a-4b1c-9e7d-3a5b6c7d8e9f',
  name: 'An app with no return address',
  preassignedCredentials: {
    clientId: 'no-return-address',
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  },
}

/** A catalog app whose sign-ins return to a host other than the one it starts from. */
const returnsElsewhere: AppCatalog.App = {
  ...medications,
  id: '3c9e1f0a-7b2d-4c5e-8f61-0a2b3c4d5e6f',
  name: 'An app that returns elsewhere',
  scopes: ['launch', 'openid', 'system/Observation.rs'],
  preassignedCredentials: {
    clientId: 'returns-elsewhere',
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
    redirectUris: ['https://elsewhere.example/callback', 'https://elsewhere.example/again'],
  },
}

const renderBrowserOf = (apps: AppCatalog.Catalog): void => {
  renderWithQueryClient(
    <CatalogBrowser
      catalogReadings={[CatalogReading.Live({ baseUrl: CATALOG_BASE_URL, apps })]}
      isReading={false}
      readAgain={() => undefined}
    />
  )
}

/** The row of the app named `name`. */
const rowOf = (name: string): HTMLElement => {
  const row = screen.getByText(name).closest('li')
  if (row === null) throw new Error(`no row for ${name}`)
  return row
}

/** What a row shows of where its app stands: its note, and the buttons it offers. */
interface ShownRow {
  readonly note: string | null
  readonly buttons: readonly string[]
}

const shownRowOf = (name: string): ShownRow => {
  const row = rowOf(name)
  return {
    note: row.querySelector(`.${styles['catalog-browser__note']}`)?.textContent ?? null,
    buttons: within(row)
      .queryAllByRole('button')
      .map(({ textContent }) => textContent),
  }
}

/** Waits until the row of the app named `name` is no longer being checked. */
const checkedRowOf = async (name: string): Promise<ShownRow> => {
  await waitFor(() => {
    expect(within(rowOf(name)).queryByText('Checking…')).toBeNull()
  })
  return shownRowOf(name)
}

const ADDED_NOTE = 'Added.'

/** The requests sent to the client registration endpoint, by method, path and body. */
const registrationRequestsOf = (
  serverRequests: readonly ServerRequest[]
): readonly { readonly method: string; readonly path: string; readonly body: unknown }[] =>
  serverRequests
    .filter(({ path }) => path.startsWith('/authorization/'))
    .map(({ method, path, body }) => ({ method, path, body }))

/** The catalog the rows are read from, and their home-screen entries name. */
const CATALOG_BASE_URL = new URL('https://catalog.example/')

/** The home screen's entry for `app` of the rows' catalog, with its name. */
const entryOf = (app: AppCatalog.App): HomeScreen.CatalogApp =>
  HomeScreen.makeCatalogApp({ catalog: CATALOG_BASE_URL.href, id: app.id }, Option.some(app.name))

/** `answer`, with the server's `Basic` endpoints answered by `store`. */
const keepingHomeScreen =
  (store: HomeScreenStore, answer: ServerAnswer): ServerAnswer =>
  (request) =>
    Option.getOrElse(store.answer(request), () => answer(request))

/** The button named `name` in the row of the app named `appName`. */
const buttonOf = (appName: string, name: string): HTMLElement =>
  within(rowOf(appName)).getByRole('button', { name })

/** Presses Add on the row of `app`, then Add in the confirmation it opens. */
const addConfirmed = (app: AppCatalog.App): void => {
  fireEvent.click(buttonOf(app.name, `Add ${app.name}`))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))
}

/** Presses Remove on the row of `app`, then Remove in the confirmation it opens. */
const removeConfirmed = (app: AppCatalog.App): void => {
  fireEvent.click(buttonOf(app.name, `Remove ${app.name}`))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
}

// jsdom does not implement the native <dialog>; stub the two methods `Dialog`
// drives, and put the originals back after each test.
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

describe('Browse apps rows', () => {
  test('show where each app stands with the server, and offer what fits', async () => {
    const serverRequests = stubCatalogAndServer(
      [],
      holding(
        new Map([
          [pathOf(plots), Response.json(storedClientOf(plots, plots.id))],
          [pathOf(assistant), Response.json(storedClientOf(assistant, undefined))],
          [pathOf(derivation), Response.json(storedClientOf(derivation, medications.id))],
          [pathOf(strength), Response.json({}, { status: 500 })],
        ])
      )
    )
    const shownApps = [
      medications,
      plots,
      assistant,
      derivation,
      strength,
      pebble,
      withoutCredentials,
      withoutRedirectUris,
    ]
    renderBrowserOf(shownApps)

    expect(
      await Promise.all(
        shownApps.map(async ({ name }) => [name, await checkedRowOf(name)] as const)
      )
    ).toEqual([
      [medications.name, { note: null, buttons: ['Add'] }],
      [plots.name, { note: ADDED_NOTE, buttons: ['Remove'] }],
      [
        assistant.name,
        {
          note: 'On your server already, added outside this catalog.',
          buttons: ['Add', 'Remove'],
        },
      ],
      [
        derivation.name,
        {
          note: 'Can’t be added: another app on your server already uses this app’s ID.',
          buttons: [],
        },
      ],
      [strength.name, { note: 'Couldn’t check whether it’s added.', buttons: ['Try again'] }],
      [pebble.name, { note: 'Can’t be added here: it connects from its own app.', buttons: [] }],
      [
        withoutCredentials.name,
        {
          note: 'Nothing to add in advance: the first time it signs in, your server will ask you to confirm it.',
          buttons: [],
        },
      ],
      [
        withoutRedirectUris.name,
        {
          note: 'Can’t be added: its catalog entry isn’t one your server accepts. Its publisher can fix it.',
          buttons: [],
        },
      ],
    ])
    expect(
      registrationRequestsOf(serverRequests)
        .map(({ method, path }) => `${method} ${path}`)
        .toSorted()
    ).toEqual(
      [medications, plots, assistant, derivation, strength]
        .map((app) => `GET ${pathOf(app)}`)
        .toSorted()
    )
    // Every request went to the server: none of the rows' reads reaches a catalog.
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([input]) => requestedUrlOf(input).origin)
        .every((origin) => origin === 'https://server.example')
    ).toBe(true)
  })

  test('name the app in each button, for a reader who hears only the button', async () => {
    stubCatalogAndServer(
      [],
      holding(
        new Map([
          [pathOf(assistant), Response.json(storedClientOf(assistant, undefined))],
          [pathOf(strength), Response.json({}, { status: 500 })],
        ])
      )
    )
    renderBrowserOf([assistant, strength])
    await checkedRowOf(assistant.name)
    await checkedRowOf(strength.name)

    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
    ).toEqual([
      `Add ${assistant.name}`,
      `Remove ${assistant.name}`,
      `Try again for ${strength.name}`,
    ])
  })

  test('say a read refused for permission is not allowed here, with no Try again', async () => {
    stubCatalogAndServer([], () =>
      Response.json(
        { error: 'InsufficientScope', missingScopes: ['wildflower/Client.r'] },
        { status: 403 }
      )
    )
    renderBrowserOf([medications])

    expect(await checkedRowOf(medications.name)).toEqual({
      note: 'Your sign-in here isn’t allowed to see which apps are added.',
      buttons: [],
    })
  })

  test('Add asks first, showing where the app returns you and what it may ask for, and sends exactly that once confirmed', async () => {
    const serverRequests = stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json({ software_id: returnsElsewhere.id }, { status: 201 })
        : holdingNoClient(request)
    )
    renderBrowserOf([returnsElsewhere])
    await checkedRowOf(returnsElsewhere.name)

    fireEvent.click(buttonOf(returnsElsewhere.name, `Add ${returnsElsewhere.name}`))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe(`Add ${returnsElsewhere.name}?`)
    expect(Array.from(dialog.querySelectorAll('p, li'), ({ textContent }) => textContent)).toEqual([
      'After you sign in to it, it will send you back to:',
      'elsewhere.example',
      'It starts from medications.wildflowerhealth.io, which isn’t one of these.',
      'It will be able to ask for:',
      'know how the app was launched',
      'confirm who you are',
      'read and search Observations, for everyone on your server',
      'Your server won’t ask you again whether this is a new app.',
    ])
    expect(
      registrationRequestsOf(serverRequests).filter(({ method }) => method === 'POST')
    ).toEqual([])

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(shownRowOf(returnsElsewhere.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    const [sent] = registrationRequestsOf(serverRequests).filter(({ method }) => method === 'POST')
    expect(sent?.body).toEqual({
      client_id: 'returns-elsewhere',
      redirect_uris: ['https://elsewhere.example/callback', 'https://elsewhere.example/again'],
      grant_types: ['authorization_code'],
      token_endpoint_auth_method: 'none',
      client_name: returnsElsewhere.name,
      scope: 'launch openid system/Observation.rs',
      software_id: returnsElsewhere.id,
      initiate_login_uri: returnsElsewhere.launchUrl,
      logo_uri: returnsElsewhere.iconUrl,
    })
  })

  test('Cancel in the Add confirmation sends nothing and puts focus back on Add', async () => {
    const serverRequests = stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    const addButton = buttonOf(medications.name, `Add ${medications.name}`)
    addButton.focus()
    fireEvent.click(addButton)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(addButton)
    expect(registrationRequestsOf(serverRequests).filter(({ method }) => method !== 'GET')).toEqual(
      []
    )
  })

  test('the Add confirmation for Medication Viewer names its return host and its scopes', async () => {
    stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([medicationViewer])
    await checkedRowOf(medicationViewer.name)

    fireEvent.click(buttonOf(medicationViewer.name, `Add ${medicationViewer.name}`))

    expect(
      Array.from(
        screen.getByRole('dialog').querySelectorAll('p, li'),
        ({ textContent }) => textContent
      )
    ).toEqual([
      'After you sign in to it, it will send you back to:',
      'mitre.github.io',
      'It will be able to ask for:',
      'know how the app was launched',
      'confirm who you are',
      'link to your patient record',
      'read all medical record types, for one person',
      'Your server won’t ask you again whether this is a new app.',
    ])
  })

  test.each([201, 200])('Add registers the app and shows it added on a %i', async (status) => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    const serverRequests = stubCatalogAndServer(
      [],
      keepingHomeScreen(store, (request) =>
        request.method === 'POST'
          ? Response.json({ software_id: medications.id }, { status })
          : holdingNoClient(request)
      )
    )
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    addConfirmed(medications)

    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    expect(
      registrationRequestsOf(serverRequests).filter(({ method }) => method === 'POST')
    ).toEqual([
      {
        method: 'POST',
        path: '/authorization/register',
        body: {
          client_id: clientIdOf(medications),
          redirect_uris: ['https://medications.wildflowerhealth.io/'],
          grant_types: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_method: 'none',
          client_name: 'Wildflower Medications',
          scope:
            'launch openid fhirUser system/MedicationRequest.rs system/Medication.rs system/Patient.rs',
          software_id: medications.id,
          initiate_login_uri: medications.launchUrl,
          logo_uri: medications.iconUrl,
        },
      },
    ])
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(medications)])))
    })
  })

  test('an added app the home screen doesn’t show offers to put it there, one write', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    stubCatalogAndServer(
      [],
      keepingHomeScreen(
        store,
        holding(
          new Map([
            [pathOf(medications), Response.json(storedClientOf(medications, medications.id))],
          ])
        )
      )
    )
    renderBrowserOf([medications])
    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({
        note: 'Added, but not on your home screen.',
        buttons: ['Add to home screen', 'Remove'],
      })
    })

    fireEvent.click(buttonOf(medications.name, `Add ${medications.name} to home screen`))

    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    expect(store.storedHomeScreen()).toEqual(
      Option.some(HomeScreen.make([entryOf(plots), entryOf(medications)]))
    )
  })

  test('Add on an app added outside the catalog fills in its entry', async () => {
    stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json(storedClientOf(assistant, assistant.id), { status: 200 })
        : Response.json(storedClientOf(assistant, undefined))
    )
    renderBrowserOf([assistant])
    await checkedRowOf(assistant.name)

    addConfirmed(assistant)

    await waitFor(() => {
      expect(shownRowOf(assistant.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
  })

  test.each<[string, number, object, string]>([
    [
      'an address the server won’t return to',
      400,
      { error: 'invalid_redirect_uri', error_description: 'each redirect_uri must be https' },
      'Your server wouldn’t add it: its catalog entry doesn’t give a safe address to return you to after signing in. The app’s publisher can correct the entry. Your server said: each redirect_uri must be https',
    ],
    [
      'metadata the server won’t take',
      400,
      { error: 'invalid_client_metadata', error_description: 'software_id differs' },
      'Your server wouldn’t add it: it didn’t accept this app’s catalog entry. Your server said: software_id differs',
    ],
    [
      'a client the server defines',
      403,
      { error: 'ServerDefinedClient', clientId: 'any' },
      'This app can’t be added here: your server sets it up itself.',
    ],
    [
      'a client the host ensures',
      403,
      { error: 'HostEnsuredClient', clientId: 'any' },
      'This app can’t be added here: your server sets it up itself each time it starts.',
    ],
    [
      'a token without the scope',
      403,
      { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
      'Your sign-in here isn’t allowed to add apps to your server.',
    ],
    ['a server error', 500, {}, 'Couldn’t add it. Try again in a moment.'],
  ])(
    'Add refused for %s says so, once, with the server’s words as detail',
    async (_case, status, body, note) => {
      const serverRequests = stubCatalogAndServer([], (request) =>
        request.method === 'POST' ? Response.json(body, { status }) : holdingNoClient(request)
      )
      renderBrowserOf([medications])
      await checkedRowOf(medications.name)

      addConfirmed(medications)

      const refusal = await within(rowOf(medications.name)).findByRole('alert')
      expect(refusal.textContent).toBe(note)
      expect(
        registrationRequestsOf(serverRequests).filter(({ method }) => method === 'POST')
      ).toHaveLength(1)
      // On the row, outside its link, and read before its buttons.
      expect(refusal.closest('a')).toBeNull()
      const [firstButton] = within(rowOf(medications.name)).getAllByRole('button')
      expect(
        firstButton !== undefined &&
          (refusal.compareDocumentPosition(firstButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      ).toBe(true)
      // The alert is the refusal alone: the app's description is not part of it.
      expect(within(rowOf(medications.name)).getAllByRole('alert')).toEqual([refusal])
      expect(
        refusal.contains(within(rowOf(medications.name)).getByText(medications.descriptionShort))
      ).toBe(false)
      // Focus comes back to the action refused, rather than dropping to the page.
      await waitFor(() => {
        expect(document.activeElement).toBe(buttonOf(medications.name, `Add ${medications.name}`))
      })
    }
  )

  test.each([
    // The home screen is changed only after a registration answers, so an
    // add whose answer is lost leaves the app added but off the home screen.
    [
      'Add',
      [],
      false,
      { note: 'Added, but not on your home screen.', buttons: ['Add to home screen', 'Remove'] },
    ],
    ['Remove', [medications], true, { note: null, buttons: ['Add'] }],
  ])(
    '%s whose answer is lost shows what the server then holds, not a failure',
    async (action, onHomeScreenBefore, isHeldBefore, shownAfter) => {
      let isHeld = isHeldBefore
      const store = homeScreenStore(Option.some(HomeScreen.make(onHomeScreenBefore.map(entryOf))))
      stubCatalogAndServer(
        [],
        keepingHomeScreen(store, (request) => {
          if (request.method !== 'GET') {
            isHeld = !isHeldBefore
            return Response.json({}, { status: 502 })
          }
          return isHeld
            ? Response.json(storedClientOf(medications, medications.id))
            : holdingNoClient(request)
        })
      )
      renderBrowserOf([medications])
      await checkedRowOf(medications.name)

      if (action === 'Add') addConfirmed(medications)
      else removeConfirmed(medications)

      await waitFor(() => {
        expect(shownRowOf(medications.name)).toEqual(shownAfter)
      })
      expect(within(rowOf(medications.name)).queryByRole('alert')).toBeNull()
    }
  )

  test('an entry the catalog has changed is added with what it now asks for', async () => {
    const serverRequests = stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json({ software_id: returnsElsewhere.id }, { status: 201 })
        : holdingNoClient(request)
    )
    const changedEntry: AppCatalog.App = {
      ...returnsElsewhere,
      scopes: ['launch', 'system/Patient.rs'],
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const browserOf = (app: AppCatalog.App): JSX.Element => (
      <QueryClientProvider client={queryClient}>
        <CatalogBrowser
          catalogReadings={[
            CatalogReading.Live({ baseUrl: new URL('https://catalog.example/'), apps: [app] }),
          ]}
          isReading={false}
          readAgain={() => undefined}
        />
      </QueryClientProvider>
    )
    const { rerender } = render(browserOf(returnsElsewhere))
    await checkedRowOf(returnsElsewhere.name)

    rerender(browserOf(changedEntry))
    await checkedRowOf(changedEntry.name)
    addConfirmed(changedEntry)

    await waitFor(() => {
      expect(shownRowOf(changedEntry.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    expect(serverRequests.find(({ method }) => method === 'POST')?.body).toMatchObject({
      scope: 'launch system/Patient.rs',
    })
  })

  test('a read started while an app is added can’t overwrite what Add answers', async () => {
    const answerAdd = Promise.withResolvers<Response>()
    const answerSecondRead = Promise.withResolvers<Response>()
    let reads = 0
    stubCatalogAndServer([], (request) => {
      if (request.method === 'POST') return answerAdd.promise
      reads += 1
      return reads === 1 ? holdingNoClient(request) : answerSecondRead.promise
    })
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    addConfirmed(medications)
    await waitFor(() => {
      expect(buttonOf(medications.name, `Adding ${medications.name}…`)).toBeDefined()
    })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect(reads).toBe(2)
    })
    answerAdd.resolve(Response.json({ software_id: medications.id }, { status: 201 }))
    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    answerSecondRead.resolve(
      holdingNoClient({
        method: 'GET',
        path: pathOf(medications),
        search: new URLSearchParams(),
        headers: new Headers(),
        body: undefined,
      })
    )
    await new Promise((settle) => setTimeout(settle, 50))

    expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    focusManager.setFocused(undefined)
  })

  test('while an app is added, every other Add and Remove waits', async () => {
    const answerAdd = Promise.withResolvers<Response>()
    const holdingPlots = holding(
      new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]])
    )
    stubCatalogAndServer([], (request: ServerRequest) =>
      request.method === 'POST' ? answerAdd.promise : holdingPlots(request)
    )
    renderBrowserOf([medications, plots])
    await checkedRowOf(plots.name)
    await checkedRowOf(medications.name)

    addConfirmed(medications)

    await waitFor(() => {
      expect(
        screen
          .getAllByRole('button')
          .map((button) => [button.getAttribute('aria-label'), button.hasAttribute('disabled')])
      ).toEqual([
        [`Adding ${medications.name}…`, true],
        [`Remove ${plots.name}`, true],
      ])
    })
    answerAdd.resolve(Response.json({ software_id: medications.id }, { status: 201 }))
    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
  })

  test('a read in flight when Add is pressed can’t overwrite what Add answers', async () => {
    const answerSecondRead = Promise.withResolvers<Response>()
    let reads = 0
    stubCatalogAndServer([], (request) => {
      if (request.method === 'POST') {
        return Response.json({ software_id: medications.id }, { status: 201 })
      }
      reads += 1
      return reads === 1 ? holdingNoClient(request) : answerSecondRead.promise
    })
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect(reads).toBe(2)
    })

    addConfirmed(medications)
    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    answerSecondRead.resolve(
      holdingNoClient({
        method: 'GET',
        path: pathOf(medications),
        search: new URLSearchParams(),
        headers: new Headers(),
        body: undefined,
      })
    )
    await new Promise((settle) => setTimeout(settle, 50))

    expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    focusManager.setFocused(undefined)
  })

  test('Remove asks first, and deletes the app only once confirmed', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), entryOf(plots)]))
    )
    const serverRequests = stubCatalogAndServer(
      [],
      keepingHomeScreen(store, (request) =>
        request.method === 'DELETE'
          ? new Response(null, { status: 204 })
          : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
              request
            )
      )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    fireEvent.click(buttonOf(plots.name, `Remove ${plots.name}`))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe('Remove Wildflower Plots?')
    expect(within(dialog).getByText(/signed out everywhere/).textContent).toBe(
      'Wildflower Plots will be signed out everywhere and its access removed; it can’t sign in until you add it again. Health records it saved stay on your server.'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(
      registrationRequestsOf(serverRequests).filter(({ method }) => method === 'DELETE')
    ).toEqual([])

    removeConfirmed(plots)

    await waitFor(() => {
      expect(shownRowOf(plots.name)).toEqual({ note: null, buttons: ['Add'] })
    })
    expect(
      registrationRequestsOf(serverRequests).filter(({ method }) => method === 'DELETE')
    ).toEqual([{ method: 'DELETE', path: pathOf(plots), body: undefined }])
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(medications)])))
    })
  })

  test.each([
    ['ServerDefinedClient', 'This app can’t be removed here: your server sets it up itself.'],
    [
      'HostEnsuredClient',
      'This app can’t be removed here: your server sets it up itself each time it starts.',
    ],
    ['OwnClient', 'This app can’t be removed here: it’s the app you’re using now.'],
    ['InsufficientScope', 'Your sign-in here isn’t allowed to remove apps from your server.'],
  ])('Remove refused as %s says the app can’t be removed here, and why', async (error, note) => {
    stubCatalogAndServer(
      [],
      keepingHomeScreen(
        homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)]))),
        (request) =>
          request.method === 'DELETE'
            ? Response.json(
                error === 'InsufficientScope'
                  ? { error, missingScopes: ['wildflower/Client.d'] }
                  : { error, clientId: clientIdOf(plots) },
                { status: 403 }
              )
            : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
                request
              )
      )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    removeConfirmed(plots)

    expect((await within(rowOf(plots.name)).findByRole('alert')).textContent).toBe(note)
    // Off the home screen first, then refused by the server: the app stays added, and can go back.
    expect(shownRowOf(plots.name).buttons).toEqual(['Add to home screen', 'Remove'])
  })

  test('after Add, focus moves to the row’s Remove; after a confirmed Remove, to its Add', async () => {
    stubCatalogAndServer([], (request) =>
      Match.value(request.method).pipe(
        Match.when('POST', () => Response.json({ software_id: medications.id }, { status: 201 })),
        Match.when('DELETE', () => new Response(null, { status: 204 })),
        Match.orElse(() => holdingNoClient(request))
      )
    )
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    addConfirmed(medications)
    await waitFor(() => {
      expect(document.activeElement).toBe(buttonOf(medications.name, `Remove ${medications.name}`))
    })

    removeConfirmed(medications)
    await waitFor(() => {
      expect(document.activeElement).toBe(buttonOf(medications.name, `Add ${medications.name}`))
    })
  })

  test('after a refused Add leaves a row with no button, focus moves to the app’s name', async () => {
    const withHelpPage = { ...derivation, helpUrl: 'https://help.example/' }
    let refused = false
    stubCatalogAndServer([], (request) => {
      if (request.method === 'POST') {
        refused = true
        return Response.json(
          { error: 'invalid_client_metadata', error_description: 'software_id differs' },
          { status: 400 }
        )
      }
      // Read again after the refusal, the client turns out to be another app's.
      return refused ? Response.json({ software_id: medications.id }) : holdingNoClient(request)
    })
    renderBrowserOf([withHelpPage])
    await checkedRowOf(withHelpPage.name)

    addConfirmed(withHelpPage)

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(rowOf(withHelpPage.name)).getByRole('link', { name: withHelpPage.name })
      )
    })
    expect(shownRowOf(withHelpPage.name).buttons).toEqual([])
  })

  test('a search that hides the row while its change is in flight drops the focus it asked for', async () => {
    const answerAdd = Promise.withResolvers<Response>()
    stubCatalogAndServer([], (request) =>
      request.method === 'POST' ? answerAdd.promise : holdingNoClient(request)
    )
    renderBrowserOf([medications, plots])
    await checkedRowOf(medications.name)

    addConfirmed(medications)
    const searchField = screen.getByLabelText('Search apps')
    searchField.focus()
    fireEvent.change(searchField, { target: { value: 'plots' } })
    answerAdd.resolve(Response.json({ software_id: medications.id }, { status: 201 }))
    fireEvent.change(searchField, { target: { value: '' } })
    await checkedRowOf(medications.name)
    await new Promise((settle) => setTimeout(settle, 50))

    expect(document.activeElement).toBe(searchField)
  })

  test('reads a row again when the window regains focus, once its read is ten seconds old', async () => {
    const serverRequests = stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)
    const reads = (): number =>
      registrationRequestsOf(serverRequests).filter(({ method }) => method === 'GET').length
    const refocusWindow = (): void => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    }

    refocusWindow()
    expect(reads()).toBe(1)

    const readAt = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(readAt + 11_000)
    refocusWindow()
    await waitFor(() => {
      expect(reads()).toBe(2)
    })
    focusManager.setFocused(undefined)
  })
})

describe('Browse apps over a home screen this launcher can’t change', () => {
  /** A home screen whose text is damaged. */
  const damaged = homeScreenStore(
    Option.some({
      resourceType: 'Basic',
      code: { coding: [{ system: 'https://launcher.wildflowerhealth.io', code: 'home-screen' }] },
      subject: { reference: 'https://server.example/Person/owner' },
      extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString: '{' }],
      id: 'home',
      meta: { versionId: '1' },
    })
  )

  test('adds the app, offers nothing for the home screen, and says the home screen wasn’t changed', async () => {
    const serverRequests = stubCatalogAndServer(
      [],
      keepingHomeScreen(damaged, (request) =>
        request.method === 'POST'
          ? Response.json({ software_id: medications.id }, { status: 201 })
          : holdingNoClient(request)
      )
    )
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    addConfirmed(medications)

    expect((await screen.findByRole('status')).textContent).toBe(
      'Wildflower Medications was added to your server. Your home screen wasn’t changed because it can’t be read right now.'
    )
    expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    expect(
      serverRequests.filter(({ path }) => path.startsWith('/Basic') && path !== '/Basic')
    ).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('removes the app and says the home screen wasn’t changed', async () => {
    stubCatalogAndServer(
      [],
      keepingHomeScreen(damaged, (request) =>
        request.method === 'DELETE'
          ? new Response(null, { status: 204 })
          : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
              request
            )
      )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    removeConfirmed(plots)

    expect((await screen.findByRole('status')).textContent).toBe(
      'Wildflower Plots was removed from your server. Your home screen wasn’t changed because it can’t be read right now.'
    )
    expect(shownRowOf(plots.name)).toEqual({ note: null, buttons: ['Add'] })
  })
})

describe('Remove’s two writes', () => {
  test('take the app off the home screen first, then remove it from the server', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    const serverRequests = stubCatalogAndServer(
      [],
      keepingHomeScreen(store, (request) =>
        request.method === 'DELETE'
          ? new Response(null, { status: 204 })
          : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
              request
            )
      )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    removeConfirmed(plots)

    await waitFor(() => {
      expect(shownRowOf(plots.name)).toEqual({ note: null, buttons: ['Add'] })
    })
    expect(
      serverRequests
        .filter(({ method }) => method === 'PUT' || method === 'DELETE')
        .map(({ method }) => method)
    ).toEqual(['PUT', 'DELETE'])
  })

  test('remove nothing when the home screen was changed elsewhere first', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    const serverRequests = stubCatalogAndServer(
      [],
      keepingHomeScreen(store, (request) =>
        request.method === 'DELETE'
          ? new Response(null, { status: 204 })
          : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
              request
            )
      )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)
    await waitFor(() => {
      expect(serverRequests.some(({ path }) => path === '/Basic')).toBe(true)
    })
    store.changeElsewhere(HomeScreen.make([entryOf(plots), entryOf(medications)]))

    removeConfirmed(plots)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Couldn’t remove it: your home screen was changed in another tab or on another device. Try again.'
    )
    expect(serverRequests.filter(({ method }) => method === 'DELETE')).toEqual([])
  })
})
