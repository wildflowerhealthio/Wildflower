import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

// The header renders a TanStack `<Link>`; stub it as a plain anchor so the page
// renders without a `RouterProvider`. The saves read `runAuthed` off the root
// context.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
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
import { BookmarkEditor } from './-bookmark-editor.tsx'

routeContext.runAuthed = testRunAuthed

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.some('Book a visit'),
  url: 'https://clinic.example/book',
}
const pharmacy: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'pharmacy-bookmark',
  name: 'Pharmacy',
  subtitle: Option.none(),
  url: 'https://pharmacy.example/',
}

/** The value of the field labelled `label`. */
const valueOf = (label: string): string => {
  const field = screen.getByLabelText(label)
  return field instanceof HTMLInputElement ? field.value : ''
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
  vi.unstubAllGlobals()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

describe('<BookmarkEditor>', () => {
  test('saves an edit where the bookmark stands, then goes back', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic, pharmacy])))
    stubCatalogAndServer([], (request) => Option.getOrThrow(store.answer(request)))
    const onDone = vi.fn()
    renderWithQueryClient(<BookmarkEditor bookmark={clinic} onDone={onDone} />)

    expect(['Name', 'Subtitle', 'Web address'].map(valueOf)).toEqual([
      'My clinic',
      'Book a visit',
      'https://clinic.example/book',
    ])
    fireEvent.change(screen.getByLabelText('Subtitle'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Clinic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })
    expect(store.storedHomeScreen()).toEqual(
      Option.some(
        HomeScreen.make([{ ...clinic, name: 'Clinic', subtitle: Option.none() }, pharmacy])
      )
    )
  })

  test('removes the bookmark only once confirmed', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic, pharmacy])))
    stubCatalogAndServer([], (request) => Option.getOrThrow(store.answer(request)))
    const onDone = vi.fn()
    renderWithQueryClient(<BookmarkEditor bookmark={clinic} onDone={onDone} />)

    fireEvent.click(screen.getByRole('button', { name: 'Remove My clinic' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/taken off/).textContent).toBe(
      'My clinic will be taken off your home screen.'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))

    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([pharmacy])))
  })

  test('saves nothing over a home screen changed elsewhere since it was read, and says so', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic, pharmacy])))
    stubCatalogAndServer([], (request) => Option.getOrThrow(store.answer(request)))
    const onDone = vi.fn()
    renderWithQueryClient(<BookmarkEditor bookmark={clinic} onDone={onDone} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })

    // Another tab changes the home screen after this page read it.
    store.changeElsewhere(HomeScreen.make([pharmacy]))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Clinic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved because your home screen was changed in another tab or on another device.'
    )
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([pharmacy])))
  })
})
