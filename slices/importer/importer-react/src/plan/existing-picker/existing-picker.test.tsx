import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import {
  PlanEntry,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { clearRecorded, reads, routingServer } from '../../screen-server.test-helpers.ts'
import {
  incomingRecordOf,
  planOfEntries,
  storedOf,
  tyraWire,
  READ_AT,
} from '../plan.test-helpers.ts'
import {
  EXISTING_RECORDS_TITLE,
  CHOOSE_A_RECORD_LABEL,
  EXISTING_SEARCH_FAILED_MESSAGE,
  existingRecordsCutOffLine,
  noExistingRecords,
  noRecordsMatch,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  USE_THIS_RECORD_LABEL,
} from '../wording/plan-text.ts'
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
  MatchedRecord.unmatched(incomingRecordOf(tyraWire(), 'Tyra Banks')),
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

/** The picker for `entry`, Tyra by default, alone in her plan, reading {@link SHORT_PAGING}; what it picks. */
const renderPicker = (
  entry: PlanEntry.Type = tyra
): { readonly onPick: ReturnType<typeof vi.fn> } => {
  const onPick = vi.fn()
  render(
    <ExistingPicker
      paging={SHORT_PAGING}
      now={READ_AT}
      plan={planOfEntries([entry])}
      entry={entry}
      resourceType="Patient"
      onPick={onPick}
      onClosed={vi.fn()}
    />,
    { wrapper: withQueryClient }
  )
  return { onPick }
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

  it('keeps the last search’s records while the next is read, and drops a selection it no longer lists once it lands', async () => {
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
  })

  it('asks before a pick removes the record’s edit, staying open on Cancel', async () => {
    // Arrange — Tyra edited, one Patient stored
    currentRunAuthed = routingServer({
      stored: [
        { resourceType: 'Patient', id: 's-banks', name: [{ family: 'Banks', given: ['Tyra'] }] },
      ],
    })
    const { onPick } = renderPicker(
      PlanEntry.withEdit(tyra, Option.some(PlanEntry.reviewedResourceOf(tyra)))
    )
    await userEvent.click(await screen.findByRole('radio', { name: /Tyra Banks/u }))
    const confirm = (): HTMLElement => screen.getByRole('dialog', { name: 'Change the choice?' })

    // Act
    await userEvent.click(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL }))
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }))
    const afterCancel = {
      picks: onPick.mock.calls.length,
      pickerOpen: screen.getByRole('dialog', { name: EXISTING_RECORDS_TITLE }).hasAttribute('open'),
    }
    await userEvent.click(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL }))
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Change choice' }))

    // Assert
    expect({
      afterCancel,
      picks: onPick.mock.calls.map(([picked]) => Reflect.get(Object(picked), 'id')),
    }).toEqual({
      afterCancel: { picks: 0, pickerOpen: true },
      picks: ['s-banks'],
    })
  })

  it('keeps the record’s edit, asking nothing, on a pick of the existing record it already merges into', async () => {
    // Arrange — Tyra merged into the one stored Patient, then edited
    const banksWire = {
      resourceType: 'Patient',
      id: 's-banks',
      name: [{ family: 'Banks', given: ['Tyra'] }],
    }
    currentRunAuthed = routingServer({ stored: [banksWire] })
    const merged = PlanEntry.withChoice(tyra, RecordChoice.mergeTakingNoField(storedOf(banksWire)))
    const { onPick } = renderPicker(
      PlanEntry.withEdit(merged, Option.some(PlanEntry.reviewedResourceOf(merged)))
    )
    await userEvent.click(await screen.findByRole('radio', { name: /Tyra Banks/u }))

    // Act
    await userEvent.click(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL }))

    // Assert
    expect({
      asked: screen.queryByRole('dialog', { name: 'Change the choice?' }) !== null,
      picks: onPick.mock.calls.map(([picked]) => Reflect.get(Object(picked), 'id')),
    }).toEqual({ asked: false, picks: ['s-banks'] })
  })
})
