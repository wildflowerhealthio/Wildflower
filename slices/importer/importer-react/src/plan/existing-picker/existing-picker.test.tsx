import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import {
  PlanEntry,
  RecordChoice,
  RecordWithCandidates,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import type { ComponentProps, JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearRecorded, reads, routingServer } from '../../screen-server.test-helpers.ts'
import {
  batchOf,
  incomingRecordOf,
  planOfEntries,
  tyraWire,
  READ_AT,
} from '../plan.test-helpers.ts'
import {
  CHOOSE_A_RECORD_LABEL,
  EXISTING_SEARCH_FAILED_MESSAGE,
  existingRecordsCutOffLine,
  noExistingRecords,
  noRecordsMatch,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  EXISTING_RECORDS_TITLE,
  USE_THIS_RECORD_LABEL,
} from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { ExistingPicker } from './existing-picker.tsx'
import type { ListPaging } from './use-existing-record-search.ts'

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunAuthed => currentRunAuthed }
})

let currentRunAuthed: RunAuthed

/** A short list: two records to a page, three pages at most. */
const SHORT_PAGING: ListPaging = { pageSize: 2, pageLimit: 3 }
let queryClient: QueryClient

/** Tyra Banks as `a.har` brings her, matched to nothing and suggested new. */
const tyra = PlanEntry.make(
  RecordWithCandidates.nothingFound(incomingRecordOf(tyraWire(), 'Tyra Banks')),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

/** Dr. Brown as `a.har` brings him, matched to nothing and suggested new. */
const brown = PlanEntry.make(
  RecordWithCandidates.nothingFound(
    incomingRecordOf(
      { resourceType: 'Practitioner', name: [{ family: 'Brown', prefix: ['Dr.'] }] },
      'Dr. Brown'
    )
  ),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

/** A stored Patient under `p-{index}`. */
const storedPatient = (index: number): object => ({
  resourceType: 'Patient',
  id: `p-${index}`,
  name: [{ family: `Family${index}`, given: ['Given'] }],
})

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

/**
 * The picker for `entry` (Tyra unless given), alone in its plan, a record of
 * `resourceType`, reading {@link SHORT_PAGING}, picking by `onPick`.
 */
const renderPicker = (
  onPick: ComponentProps<typeof ExistingPicker>['onPick'] = vi.fn(),
  entry: PlanEntry.Type = tyra,
  resourceType: ComponentProps<typeof ExistingPicker>['resourceType'] = 'Patient'
): void => {
  render(
    <ExistingPicker
      paging={SHORT_PAGING}
      now={READ_AT}
      plan={planOfEntries([entry])}
      entry={entry}
      fileTitle={RecordText.fileTitleOf(batchOf(planOfEntries([entry])), entry)}
      resourceType={resourceType}
      onPick={onPick}
      onClosed={vi.fn()}
    />,
    { wrapper: withQueryClient }
  )
}

/** The names of the radios listed, each its record's title. */
const listedTitles = (): readonly (string | null | undefined)[] =>
  screen
    .queryAllByRole('radio')
    .map((radio) => radio.nextElementSibling?.firstChild?.firstChild?.textContent)

/** An `IntersectionObserver` whose every target is in view as soon as it is observed. */
class InViewIntersectionObserver {
  readonly #callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void
  constructor(callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
    this.#callback = callback
  }
  observe(): void {
    this.#callback([{ isIntersecting: true }])
  }
  disconnect(): void {}
}

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

beforeEach(() => {
  clearRecorded()
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function closeDialog(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

describe('ExistingPicker', () => {
  it('says it is searching while the records are read, with nothing to use', () => {
    currentRunAuthed = () => new Promise<never>(() => undefined)

    renderPicker()

    expect(screen.getByRole('status').textContent).toBe(SEARCHING_EXISTING_MESSAGE)
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: CHOOSE_A_RECORD_LABEL }).disabled
    ).toBe(true)
  })

  it('says when no record of the type is stored', async () => {
    currentRunAuthed = routingServer({})

    renderPicker()

    expect(await screen.findByText(noExistingRecords('Patient'))).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('says when the records could not be read, rather than that there are none', async () => {
    currentRunAuthed = routingServer({ failSearches: true })

    renderPicker()

    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${EXISTING_SEARCH_FAILED_MESSAGE}`
    )
    expect(screen.queryByText(noExistingRecords('Patient'))).toBeNull()
  })

  it('lists a stored Practitioner by its name, its identifiers and when it was updated, with no line of detail', async () => {
    currentRunAuthed = routingServer({
      stored: [
        {
          resourceType: 'Practitioner',
          id: 's-grey',
          meta: { lastUpdated: '2026-06-02T10:00:00Z' },
          name: [{ family: 'Grey', given: ['Meredith'] }],
          identifier: [
            { system: 'https://cpso.example/licence', value: '0083412' },
            { system: 'http://hl7.org/fhir/sid/us-npi', value: '1234567893' },
          ],
        },
      ],
    })

    renderPicker(vi.fn(), brown, 'Practitioner')

    const grey = await screen.findByRole('radio', { name: /Meredith Grey/u })
    expect(grey.closest('label')?.textContent).toBe(
      'Meredith Grey00834121234567893updated 2026-06-02'
    )
  })

  it('reads the next page as the list’s end comes into view, and says the page limit cut it off', async () => {
    vi.stubGlobal('IntersectionObserver', InViewIntersectionObserver)
    currentRunAuthed = routingServer({ stored: Arr.makeBy(7, storedPatient) })

    renderPicker()

    expect(await screen.findByText(existingRecordsCutOffLine(6))).toBeDefined()
    const others = screen.getByRole('radiogroup', { name: 'Other existing records' })
    expect(within(others).getAllByRole('radio')).toHaveLength(6)
    expect(reads()).toEqual([
      'search Patient?_count',
      'search Patient?_count&_cursor',
      'search Patient?_count&_cursor',
    ])
  })

  it('says the page limit cut a search off, though none of what it read holds every word', async () => {
    // Arrange — seven stored Tyras, none of them a Tyra Zed
    vi.stubGlobal('IntersectionObserver', InViewIntersectionObserver)
    currentRunAuthed = routingServer({
      stored: Arr.makeBy(7, (index) => ({
        resourceType: 'Patient',
        id: `t-${index}`,
        name: [{ family: `Family${index}`, given: ['Tyra'] }],
      })),
    })
    renderPicker()

    // Act
    await userEvent.type(screen.getByLabelText(SEARCH_LABEL), 'tyra zed')

    // Assert — once it lands, nothing listed, the cut-off said under the
    // empty groups, and no "no records match"
    await waitFor(() => {
      expect(screen.queryAllByRole('radio')).toEqual([])
    })
    expect(screen.getByText(existingRecordsCutOffLine(6))).toBeDefined()
    expect(screen.queryByText(noRecordsMatch('tyra zed'))).toBeNull()
  })

  it('keeps the last search’s records while the next is read, and drops a selection it no longer lists once it lands, for good', async () => {
    // Arrange — every read after the first held until released
    const server = routingServer({
      stored: [
        { resourceType: 'Patient', id: 's-banks', name: [{ family: 'Banks', given: ['Tyra'] }] },
        { resourceType: 'Patient', id: 's-ash', name: [{ family: 'Ashford', given: ['Tyra'] }] },
      ],
    })
    let release = (): void => {}
    let held: Promise<void> = Promise.resolve()
    currentRunAuthed = (effect, options) => held.then(() => server(effect, options))
    renderPicker()
    const field = screen.getByLabelText(SEARCH_LABEL)
    await userEvent.type(field, 'tyra')
    await waitFor(() => {
      expect(listedTitles()).toEqual(['Tyra Banks', 'Tyra Ashford'])
    })
    await userEvent.click(screen.getByRole('radio', { name: /Tyra Ashford/u }))
    held = new Promise((resolve) => {
      release = resolve
    })

    // Act
    await userEvent.type(field, ' banks')

    // Assert — the last records listed, Tyra Ashford still selected, while it is read
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(SEARCHING_EXISTING_MESSAGE)
    })
    expect(listedTitles()).toEqual(['Tyra Banks', 'Tyra Ashford'])
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Tyra Ashford/u }).checked).toBe(
      true
    )
    expect(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL })).toBeDefined()

    // Act
    release()

    // Assert — she is not listed once it lands, so nothing is selected
    await waitFor(() => {
      expect(listedTitles()).toEqual(['Tyra Banks'])
    })
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: CHOOSE_A_RECORD_LABEL }).disabled
    ).toBe(true)

    // Act — widen the search again, so she is listed again
    await userEvent.clear(field)
    await userEvent.type(field, 'tyra')

    // Assert — listed, and still not selected
    await waitFor(() => {
      expect(listedTitles()).toEqual(['Tyra Banks', 'Tyra Ashford'])
    })
    expect(screen.getAllByRole<HTMLInputElement>('radio').map(({ checked }) => checked)).toEqual([
      false,
      false,
    ])
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: CHOOSE_A_RECORD_LABEL }).disabled
    ).toBe(true)
  })
  it('closes once the pick resolves Changed, and stays open when it resolves Cancelled', async () => {
    // Arrange — one Patient stored; the first pick is cancelled, the second made
    currentRunAuthed = routingServer({
      stored: [
        { resourceType: 'Patient', id: 's-banks', name: [{ family: 'Banks', given: ['Tyra'] }] },
      ],
    })
    let makesPick = false
    const onPick = vi.fn<ComponentProps<typeof ExistingPicker>['onPick']>(() =>
      Promise.resolve(makesPick ? 'Changed' : 'Cancelled')
    )
    renderPicker(onPick)
    await userEvent.click(await screen.findByRole('radio', { name: /Tyra Banks/u }))
    const isOpen = (): boolean =>
      screen.queryByRole('dialog', { name: EXISTING_RECORDS_TITLE })?.hasAttribute('open') ?? false

    // Act
    await userEvent.click(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL }))
    const openWhileNotMade = isOpen()
    makesPick = true
    await userEvent.click(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL }))

    // Assert
    expect({ openWhileNotMade, openOnceMade: isOpen(), picks: onPick.mock.calls.length }).toEqual({
      openWhileNotMade: true,
      openOnceMade: false,
      picks: 2,
    })
  })
})
