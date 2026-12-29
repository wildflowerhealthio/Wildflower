import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import { PlanEntry, RecordChoice, Suggestion } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import type { ComponentProps, JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../native-dialog.test-helpers.ts'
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
  EXISTING_NEXT_PAGE_FAILED_MESSAGE,
  EXISTING_SEARCH_FAILED_MESSAGE,
  EXISTING_RECORDS_CUT_OFF_LINE,
  noOtherRecords,
  noRecordsMatch,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  selectedIsAnotherRecords,
  OTHER_EXISTING_RECORDS_HEADING,
  OTHER_RECORDS_TITLE,
  TRY_AGAIN_LABEL,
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
  incomingRecordOf(tyraWire(), 'Tyra Banks'),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

/** Dr. Brown as `a.har` brings him, matched to nothing and suggested new. */
const brown = PlanEntry.make(
  incomingRecordOf(
    { resourceType: 'Practitioner', name: [{ family: 'Brown', prefix: ['Dr.'] }] },
    'Dr. Brown'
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
 * The picker for `entry` (Tyra unless given), in a plan of it and
 * `otherEntries` (none unless given), a record of `resourceType`, reading
 * {@link SHORT_PAGING}, picking by `onPick`.
 */
const renderPicker = (
  onPick: ComponentProps<typeof ExistingPicker>['onPick'] = vi.fn(),
  entry: PlanEntry.Type = tyra,
  resourceType: ComponentProps<typeof ExistingPicker>['resourceType'] = 'Patient',
  otherEntries: readonly PlanEntry.Type[] = []
): void => {
  render(
    <ExistingPicker
      paging={SHORT_PAGING}
      now={READ_AT}
      plan={planOfEntries([entry, ...otherEntries])}
      fileSets={batchOf(planOfEntries([entry, ...otherEntries])).fileSets}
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

stubNativeDialogPerTest()

beforeEach(() => {
  clearRecorded()
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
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

    expect(await screen.findByText(noOtherRecords('Patient'))).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('says when the records could not be read, rather than that there are none', async () => {
    currentRunAuthed = routingServer({ failSearches: true })

    renderPicker()

    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${EXISTING_SEARCH_FAILED_MESSAGE}`
    )
    expect(screen.queryByText(noOtherRecords('Patient'))).toBeNull()
  })

  it('says a new search could not be read, rather than keep the last one’s records', async () => {
    // Arrange — the list read, then every search by name failing
    currentRunAuthed = routingServer({
      stored: [storedPatient(0)],
      failSearch: ({ form }) => form.has('name'),
    })
    renderPicker()
    expect(await screen.findByRole('radio', { name: /Given Family0/u })).toBeDefined()

    // Act
    await userEvent.type(screen.getByLabelText(SEARCH_LABEL), 'given')

    // Assert
    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${EXISTING_SEARCH_FAILED_MESSAGE}`
    )
    expect(listedTitles()).toEqual([])
  })

  it('keeps the records listed and the one selected when a later page fails, and reads it again on Try again', async () => {
    // Arrange — four Patients, two to a page; every read after the first
    // held until released, and the next page failing until told otherwise
    vi.stubGlobal('IntersectionObserver', InViewIntersectionObserver)
    let nextPageFails = true
    const server = routingServer({
      stored: Arr.makeBy(4, storedPatient),
      failSearch: ({ form }) => nextPageFails && form.has('_cursor'),
    })
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = (effect, options) =>
      reads().length === 0 ? server(effect, options) : held.then(() => server(effect, options))
    renderPicker()
    await userEvent.click(await screen.findByRole('radio', { name: /Given Family1/u }))

    // Act
    release()

    // Assert — the first page still listed, Given Family1 still selected,
    // and the failure said with Try again rather than over the whole list
    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${EXISTING_NEXT_PAGE_FAILED_MESSAGE} ${TRY_AGAIN_LABEL}`
    )
    expect(listedTitles()).toEqual(['Given Family0', 'Given Family1'])
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Given Family1/u }).checked).toBe(
      true
    )
    expect(screen.getByRole('button', { name: USE_THIS_RECORD_LABEL })).toBeDefined()
    expect(screen.queryByText(EXISTING_SEARCH_FAILED_MESSAGE)).toBeNull()

    // Act
    nextPageFails = false
    await userEvent.click(screen.getByRole('button', { name: TRY_AGAIN_LABEL }))

    // Assert — focus at the list's end, on the status line, not dropped
    // with the Try again the read took away
    await waitFor(() => {
      expect(listedTitles()).toEqual([
        'Given Family0',
        'Given Family1',
        'Given Family2',
        'Given Family3',
      ])
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('status'))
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

    expect(await screen.findByText(EXISTING_RECORDS_CUT_OFF_LINE)).toBeDefined()
    const others = screen.getByRole('radiogroup', { name: 'Other existing records' })
    expect(within(others).getAllByRole('radio')).toHaveLength(6)
    expect(reads()).toEqual([
      'search Patient?_count',
      'search Patient?_count&_cursor',
      'search Patient?_count&_cursor',
    ])
  })

  it('lists the first page and says there is more when the server names its next page some other way than _cursor', async () => {
    // Arrange — four Patients, two to a page, on a server that names its pages as SmartHealthIT does
    vi.stubGlobal('IntersectionObserver', InViewIntersectionObserver)
    currentRunAuthed = routingServer({
      stored: Arr.makeBy(4, storedPatient),
      namesPagesWithoutCursors: true,
    })

    // Act
    renderPicker()

    // Assert
    expect(await screen.findByText(EXISTING_RECORDS_CUT_OFF_LINE)).toBeDefined()
    expect(listedTitles()).toEqual(['Given Family0', 'Given Family1'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reads()).toEqual(['search Patient?_count'])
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
    expect(screen.getByText(EXISTING_RECORDS_CUT_OFF_LINE)).toBeDefined()
    expect(screen.queryByText(noRecordsMatch('tyra zed'))).toBeNull()
  })

  it('keeps the last search’s records while the next is read, and drops a selection it no longer lists once it lands, for good', async () => {
    // Arrange — every read after the first held until released
    const server = routingServer({
      stored: [
        { resourceType: 'Patient', id: 's-1', name: [{ family: 'Banks', given: ['Tyra'] }] },
        { resourceType: 'Patient', id: 's-2', name: [{ family: 'Ashford', given: ['Tyra'] }] },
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
  it('says a selected record is another record’s of the import, and does not let it be used', async () => {
    // Arrange — Pat Park is in the import too, saved as new; since the plan
    // was read, the server holds his record under the id he would be saved
    // under, so he is listed twice
    const pat = PlanEntry.make(
      incomingRecordOf(
        { resourceType: 'Patient', name: [{ family: 'Park', given: ['Pat'] }] },
        'Pat Park',
        'a.har',
        { _tag: 'Derived', id: 'pat-park' }
      ),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )
    currentRunAuthed = routingServer({
      stored: [
        {
          resourceType: 'Patient',
          id: PlanEntry.idIfSavedAsNew(pat),
          name: [{ family: 'Park', given: ['Pat'] }],
        },
        { resourceType: 'Patient', id: 's-banks', name: [{ family: 'Banks', given: ['Tyra'] }] },
      ],
    })
    renderPicker(vi.fn(), tyra, 'Patient', [pat])
    const useThisRecord = (): HTMLButtonElement =>
      screen.getByRole<HTMLButtonElement>('button', { name: USE_THIS_RECORD_LABEL })

    // Act
    const onServer = await screen.findByRole('radiogroup', { name: OTHER_EXISTING_RECORDS_HEADING })
    await userEvent.click(within(onServer).getByRole('radio', { name: /Pat Park/u }))
    const whilePatsSelected = {
      radiosChecked: screen.getAllByRole<HTMLInputElement>('radio').filter(({ checked }) => checked)
        .length,
      said: screen.queryByText(selectedIsAnotherRecords('Pat Park')) !== null,
      canUse: !useThisRecord().disabled,
    }
    await userEvent.click(screen.getByRole('radio', { name: /Tyra Banks/u }))

    // Assert
    expect({
      whilePatsSelected,
      whileAnotherSelected: {
        said: screen.queryByText(selectedIsAnotherRecords('Pat Park')) !== null,
        canUse: !useThisRecord().disabled,
      },
    }).toEqual({
      whilePatsSelected: { radiosChecked: 1, said: true, canUse: false },
      whileAnotherSelected: { said: false, canUse: true },
    })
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
      screen.queryByRole('dialog', { name: OTHER_RECORDS_TITLE })?.hasAttribute('open') ?? false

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
