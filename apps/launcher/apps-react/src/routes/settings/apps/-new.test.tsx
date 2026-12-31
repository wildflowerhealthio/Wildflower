import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

// `new.tsx` calls `createFileRoute(...)` at import and its `PageHeader` back link
// renders a TanStack `<Link>`; stub both so the body renders without a
// `RouterProvider`. The save reads `runAuthed` off the root context.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children }: { to?: string; children?: ReactNode }) => <a href={to}>{children}</a>,
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
  }
})

import {
  homeScreenStore,
  renderWithQueryClient,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { NewBookmarkBody } from './new.tsx'

routeContext.runAuthed = testRunAuthed

const medications = HomeScreen.makeCatalogApp(
  {
    catalog: 'https://app-catalog.wildflowerhealth.io/',
    id: '51a557fd-12cb-427b-8136-5150f6ae5628',
  },
  Option.none()
)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Fills the bookmark's fields: name, subtitle and web address. */
const fillIn = (fields: {
  readonly name: string
  readonly subtitle: string
  readonly url: string
}): void => {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: fields.name } })
  fireEvent.change(screen.getByLabelText('Subtitle'), { target: { value: fields.subtitle } })
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: fields.url } })
}

describe('<NewBookmarkBody>', () => {
  test('puts the bookmark at the end of the home screen, one write, then goes back', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([medications])))
    const serverRequests = stubCatalogAndServer([], (request) =>
      Option.getOrThrow(store.answer(request))
    )
    const onAdded = vi.fn()
    renderWithQueryClient(<NewBookmarkBody onAdded={onAdded} />)

    fillIn({ name: ' My clinic ', subtitle: '', url: 'https://clinic.example' })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(onAdded).toHaveBeenCalledTimes(1)
    })
    // The bookmark's id is minted as it is made: taken from what was stored.
    const mintedId = store.storedHomeScreen().pipe(
      Option.flatMap((homeScreen) => Option.fromNullable(HomeScreen.knownEntriesOf(homeScreen)[1])),
      Option.map(({ id }) => id),
      Option.getOrElse(() => '')
    )
    expect(store.storedHomeScreen()).toEqual(
      Option.some(
        HomeScreen.make([
          medications,
          {
            type: 'bookmark',
            id: mintedId,
            name: 'My clinic',
            subtitle: Option.none(),
            url: 'https://clinic.example/',
          },
        ])
      )
    )
    expect(serverRequests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /Basic',
      'PUT /Basic/home',
    ])
  })

  test('says which field has a problem instead of saving', () => {
    const serverRequests = stubCatalogAndServer([], () => new Response(null, { status: 500 }))
    renderWithQueryClient(<NewBookmarkBody onAdded={() => undefined} />)

    fillIn({ name: ' ', subtitle: '', url: '' })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getAllByRole('alert').map((line) => line.textContent)).toEqual([
      'Enter a name.',
      'Enter a web address.',
    ])

    for (const url of ['http://clinic.example', 'javascript:alert(1)', 'not an address']) {
      fillIn({ name: 'My clinic', subtitle: '', url })
      expect(screen.getAllByRole('alert').map((line) => line.textContent)).toEqual([
        'Enter a web address that starts with https://.',
      ])
    }
    expect(serverRequests).toEqual([])
  })
})
