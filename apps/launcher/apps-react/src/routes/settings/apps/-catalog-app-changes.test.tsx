import { focusManager } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CatalogReading, WILDFLOWER_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'
import { Match, Option, Schema } from 'effect'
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
  renderWithQueryClient,
  requestedUrlOf,
  type ServerAnswer,
  type ServerRequest,
  stubCatalogAndServer,
  testRunAuthed,
} from './-browse.test-helpers.tsx'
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

const renderBrowserOf = (apps: AppCatalog.Catalog): void => {
  renderWithQueryClient(
    <CatalogBrowser
      catalogReadings={[
        CatalogReading.Live({ baseUrl: new URL('https://catalog.example/'), apps }),
      ]}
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
    renderBrowserOf([
      medications,
      plots,
      assistant,
      derivation,
      strength,
      pebble,
      withoutCredentials,
    ])

    expect(
      await Promise.all(
        [medications, plots, assistant, derivation, strength, pebble, withoutCredentials].map(
          async ({ name }) => [name, await checkedRowOf(name)] as const
        )
      )
    ).toEqual([
      [medications.name, { note: null, buttons: ['Add'] }],
      [plots.name, { note: ADDED_NOTE, buttons: ['Remove'] }],
      [
        assistant.name,
        {
          note: 'Already on your server, but not added from this catalog.',
          buttons: ['Add', 'Remove'],
        },
      ],
      [
        derivation.name,
        {
          note: 'Can’t be added: another app on your server already uses its sign-in.',
          buttons: [],
        },
      ],
      [strength.name, { note: 'Couldn’t check whether it’s added.', buttons: ['Try again'] }],
      [pebble.name, { note: 'Starts from its own app, not from the launcher.', buttons: [] }],
      [withoutCredentials.name, { note: null, buttons: ['Add'] }],
    ])
    expect(serverRequests.map(({ method, path }) => `${method} ${path}`).toSorted()).toEqual(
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

  test.each([201, 200])('Add registers the app and shows it added on a %i', async (status) => {
    const serverRequests = stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json(storedClientOf(medications, medications.id), { status })
        : holdingNoClient(request)
    )
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    fireEvent.click(within(rowOf(medications.name)).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
    expect(serverRequests.filter(({ method }) => method === 'POST')).toEqual([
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
        },
      },
    ])
  })

  test('Add on an app added outside the catalog fills in its entry', async () => {
    stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json(storedClientOf(assistant, assistant.id), { status: 200 })
        : Response.json(storedClientOf(assistant, undefined))
    )
    renderBrowserOf([assistant])
    await checkedRowOf(assistant.name)

    fireEvent.click(within(rowOf(assistant.name)).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(shownRowOf(assistant.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
  })

  test('Add on an app carrying no credentials sends nothing, and says its first sign-in will ask', async () => {
    const serverRequests = stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([withoutCredentials])
    await checkedRowOf(withoutCredentials.name)

    fireEvent.click(within(rowOf(withoutCredentials.name)).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(shownRowOf(withoutCredentials.name)).toEqual({
        note: 'Added. The first time it signs in, your server will say it has never been seen before and ask you to confirm it.',
        buttons: [],
      })
    })
    expect(serverRequests).toEqual([])
  })

  test.each<[string, number, object, string]>([
    [
      'an address the server won’t return to',
      400,
      { error: 'invalid_redirect_uri', error_description: 'each redirect_uri must be https' },
      'Your server wouldn’t add it: its catalog entry gives an address your server won’t send a sign-in back to. The app’s publisher can correct the entry.Your server said: each redirect_uri must be https',
    ],
    [
      'metadata the server won’t take',
      400,
      { error: 'invalid_client_metadata', error_description: 'software_id differs' },
      'Your server wouldn’t add it: something already on your server conflicts with this app’s catalog entry.Your server said: software_id differs',
    ],
    [
      'a client the server defines',
      403,
      { error: 'ServerDefinedClient', clientId: 'any' },
      'This app can’t be added here: your server sets it up itself.',
    ],
    [
      'a token without the scope',
      403,
      { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
      'This browser isn’t allowed to add apps to your server.',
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

      fireEvent.click(within(rowOf(medications.name)).getByRole('button', { name: 'Add' }))

      const refusal = await within(rowOf(medications.name)).findByRole('alert')
      expect(refusal.textContent).toBe(note)
      // On the row, outside its link, and read before its buttons.
      expect(refusal.closest('a')).toBeNull()
      const [firstButton] = within(rowOf(medications.name)).getAllByRole('button')
      expect(
        firstButton !== undefined &&
          (refusal.compareDocumentPosition(firstButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      ).toBe(true)
      // Only the refusal takes the danger colour: the app's description keeps its own.
      expect(
        Array.from(
          rowOf(medications.name).querySelectorAll(`.${styles['catalog-browser__note--failure']}`)
        )
      ).toEqual([refusal])
      expect(
        within(rowOf(medications.name)).getByText(medications.descriptionShort).className
      ).toBe(styles['catalog-browser__description'])
      // Focus comes back to the action refused, rather than dropping to the page.
      await waitFor(() => {
        expect(document.activeElement?.textContent).toBe('Add')
      })
      expect(rowOf(medications.name).contains(document.activeElement)).toBe(true)
      expect(serverRequests.filter(({ method }) => method === 'POST')).toHaveLength(1)
    }
  )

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

    fireEvent.click(within(rowOf(medications.name)).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(
        screen
          .getAllByRole('button')
          .map((button) => [button.textContent, button.hasAttribute('disabled')])
      ).toEqual([
        ['Adding…', true],
        ['Remove', true],
      ])
    })
    answerAdd.resolve(Response.json(storedClientOf(medications, medications.id), { status: 201 }))
    await waitFor(() => {
      expect(shownRowOf(medications.name)).toEqual({ note: ADDED_NOTE, buttons: ['Remove'] })
    })
  })

  test('Remove asks first, and deletes the app only once confirmed', async () => {
    const serverRequests = stubCatalogAndServer([], (request) =>
      request.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
            request
          )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    fireEvent.click(within(rowOf(plots.name)).getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe('Remove Wildflower Plots?')
    expect(within(dialog).getByText(/signed out everywhere/).textContent).toBe(
      'Wildflower Plots will be signed out everywhere, and won’t be able to sign in to your server until you add it again. What it saved on your server stays.'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(serverRequests.filter(({ method }) => method === 'DELETE')).toEqual([])

    fireEvent.click(within(rowOf(plots.name)).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => {
      expect(shownRowOf(plots.name)).toEqual({ note: null, buttons: ['Add'] })
    })
    expect(serverRequests.filter(({ method }) => method === 'DELETE')).toEqual([
      { method: 'DELETE', path: pathOf(plots), body: undefined },
    ])
  })

  test.each([
    ['ServerDefinedClient', 'This app can’t be removed here: your server sets it up itself.'],
    ['OwnClient', 'This app can’t be removed here: it’s the app you’re using now.'],
  ])('Remove refused as %s says the app can’t be removed here, and why', async (error, note) => {
    stubCatalogAndServer([], (request) =>
      request.method === 'DELETE'
        ? Response.json({ error, clientId: clientIdOf(plots) }, { status: 403 })
        : holding(new Map([[pathOf(plots), Response.json(storedClientOf(plots, plots.id))]]))(
            request
          )
    )
    renderBrowserOf([plots])
    await checkedRowOf(plots.name)

    fireEvent.click(within(rowOf(plots.name)).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    expect((await within(rowOf(plots.name)).findByRole('alert')).textContent).toBe(note)
    expect(shownRowOf(plots.name).buttons).toEqual(['Remove'])
  })

  test('after Add, focus moves to the row’s Remove; after a confirmed Remove, to its Add', async () => {
    stubCatalogAndServer([], (request) =>
      Match.value(request.method).pipe(
        Match.when('POST', () =>
          Response.json(storedClientOf(medications, medications.id), { status: 201 })
        ),
        Match.when('DELETE', () => new Response(null, { status: 204 })),
        Match.orElse(() => holdingNoClient(request))
      )
    )
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)

    const addButton = within(rowOf(medications.name)).getByRole('button', { name: 'Add' })
    addButton.focus()
    fireEvent.click(addButton)
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Remove')
    })
    expect(rowOf(medications.name).contains(document.activeElement)).toBe(true)

    fireEvent.click(within(rowOf(medications.name)).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Add')
    })
    expect(rowOf(medications.name).contains(document.activeElement)).toBe(true)
  })

  test('after Add leaves a row with no button, focus moves to the app’s name', async () => {
    const withHelpPage: AppCatalog.App = { ...withoutCredentials, helpUrl: 'https://help.example/' }
    stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([withHelpPage])
    await checkedRowOf(withHelpPage.name)

    fireEvent.click(within(rowOf(withHelpPage.name)).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(rowOf(withHelpPage.name)).getByRole('link', { name: withHelpPage.name })
      )
    })
  })

  test('reads a row again when the window regains focus, once its read is ten seconds old', async () => {
    const serverRequests = stubCatalogAndServer([], holdingNoClient)
    renderBrowserOf([medications])
    await checkedRowOf(medications.name)
    const reads = (): number => serverRequests.filter(({ method }) => method === 'GET').length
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
