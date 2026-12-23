// oxlint-disable import/max-dependencies -- drives the whole screen against a test server and names the text of each of its parts
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { DicomIdentifierSystem, sharedStudyNote } from '@wildflowerhealthio/dicom-importer-core'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { Option, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  CHOOSE_FILES_STEP_LABEL,
  IMPORT_STEP_LABEL,
  PLAN_STEP_LABEL,
  STEPS_LABEL,
} from './importer-screen-text.ts'
import { ImporterScreen } from './importer-screen.tsx'
import { stubNativeDialogPerTest } from './native-dialog.test-helpers.ts'
import {
  ADDS_IDENTIFIER_LEAD,
  CANCEL_IMPORT_LABEL,
  CANCEL_LABEL,
  CHANGED_CHIP,
  EDITED_CHIP,
  EDIT_JSON_LABEL,
  EDIT_TITLE,
  editsNotKeptLine,
  fileSetLine,
  KEEP_EDIT_LABEL,
  RECORD_JSON_LABEL,
  REMOVE_EDIT_LABEL,
  REMOVE_EDIT_QUESTION,
  CHOOSE_A_RECORD_LABEL,
  CHOOSE_ANOTHER_RECORD_LABEL,
  COMPLETE_HEADING,
  createAllLabel,
  DECIDED_AUTOMATICALLY_HEADING,
  DONT_ADD_ANY_LABEL,
  DIFFERENCES_HEADING,
  DONT_ADD_LABEL,
  OTHER_RECORDS_TITLE,
  EXISTING_SEARCH_FAILED_MESSAGE,
  MERGE_INTO_IMPORTED_LABEL,
  mergingRecordsHeading,
  needsADecisionLabel,
  identityMatchTag,
  IMPORT_MORE_FILES_LABEL,
  IMPORT_PLAN_LABEL,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORTING_LABEL,
  IMPORTING_PLAN_KICKER,
  NO_MATCH_TAG,
  NO_RECORDS_READ_SENTENCE,
  NOT_RECOGNISED_LINE,
  skippedAsSameFileLine,
  ALL_SAME_AS_EXISTING_SENTENCE,
  noRecordsMatch,
  onImportLabel,
  OTHER_EXISTING_RECORDS_HEADING,
  OTHER_IMPORTED_RECORDS_HEADING,
  REFUSED_MESSAGE,
  settingsNotAppliedMessage,
  TRY_AGAIN_LABEL,
  READING_AGAIN_MESSAGE,
  RESET_TO_SUGGESTED_LABEL,
  routineNotesLine,
  sameAsExistingLine,
  SAVE_AS_NEW_LABEL,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  SELECT_PLACEHOLDER,
  setEveryLabel,
  SETTINGS_LABEL,
  SHOW_LABEL,
  SIMILAR_RECORDS_HEADING,
  SUMMARY_LABEL,
  UNREADABLE_LINE,
  USE_EXISTING_LABEL,
  USE_ANOTHER_RECORD_LINK_LABEL,
  USE_THIS_RECORD_LABEL,
  useRecordLabel,
} from './plan/wording/plan-text.ts'
import { formatRegistry } from './registry.ts'
import {
  type CapturedServer,
  dicomFile,
  NAMED_PATIENT_HAR,
  RECOGNIZED_HAR,
  SERVER_A,
  SERVER_B,
  SERVER_C,
  storedSourceFile,
  storedSourceFileWithNoHash,
  tyraBanksHar,
} from './screen-fixtures.ts'
import {
  bundleTypes,
  clearRecorded,
  writtenResourceOf,
  idFromUrl,
  isResourceWrite,
  metaSourceOf,
  reads,
  type RecordedRequest,
  routingServer,
  writes,
} from './screen-server.test-helpers.ts'
import {
  continueLabel,
  DROP_ZONE_LABEL,
  NOTHING_TO_CONTINUE_LABEL,
  READING_LABEL,
  readFailedMessage,
  removeFileLabel,
} from './sources/sources-text.ts'

/** The label of the option a row's choice selects. */
const selectedLabelOf = (select: HTMLSelectElement): string | null | undefined =>
  select.selectedOptions[0]?.textContent

/**
 * The whole import flow, driven end to end over the real screen → `useImportMachine`
 * → FHIR client → `HttpClient` path over the shared in-process server, every request recorded. Only the
 * runner seams (`useRunAuthed`, `useRunSmart`) are replaced, so every request
 * the flow sends lands in one ordered log the tests read.
 *
 * The load-bearing assertions are the opt-in seam itself: reading files into
 * their import plan sends searches and reads only, and Import sends the plan
 * as one transaction, the source files among its records and every record
 * naming its source file in `meta.source`; a refused transaction writes
 * nothing and keeps the plan.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunAuthed => currentRunPlan ?? currentRunAuthed }
})

vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4Smart>()
  return { ...actual, useRunSmart: (): RunSmart => currentRunAuthed }
})

let currentRunAuthed: RunSmart
/** The stubbed `scrollIntoView` (jsdom has none), re-armed each test. */
let scrollIntoView = vi.fn()
/** The runner the plan reads and writes through, when not the page's own. */
let currentRunPlan: RunAuthed | undefined
let queryClient: QueryClient

/**
 * jsdom's `TextEncoder` hands back a `Uint8Array` from a realm the source file codec's
 * `Uint8ArrayFromSelf` schema rejects on `instanceof` — a purely jsdom artifact,
 * since a browser has one realm and a real capture's bytes always satisfy the
 * check. Re-wrapping the encoder's output through the ambient `Uint8Array` (the
 * one the schema is checked against, per `upload-har.test`) reproduces the
 * single-realm behaviour the source file mint's encode has in a browser.
 */
const AmbientTextEncoder = globalThis.TextEncoder
class RealmSafeTextEncoder extends AmbientTextEncoder {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(super.encode(input))
  }
}

beforeEach(() => {
  currentRunPlan = undefined
  clearRecorded()
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  // jsdom has no `scrollIntoView` of its own to put back.
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('ImporterScreen', () => {
  it('reads a capture into its import plan, sending only searches and reads', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harFile('portal-session.har'))

    // Assert — the source file, the Patient and two Observations, all new
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(within(summary).getByRole('heading').textContent).toBe('4 records from 1 file')
    expect(countsIn(summary)).toEqual({
      New: ['4'],
      Updated: ['0'],
      Linked: ['0'],
      'Needs a decision': ['0'],
    })
    expect(fileLinesIn(summary)).toEqual([['portal-session.har', '4 records · 4 new']])
    expect(statusLine()).toBe('4 records 4 new')
    expect(writeButton().textContent).toBe('Import')
    // The picker's source list, one identifier search per type, and one
    // batch reading the record under each id the import would write.
    expect(writes()).toHaveLength(0)
    expect(bundleTypes()).toEqual(['batch'])
    expect(reads().toSorted()).toEqual(
      [
        'search DocumentReference?_count&_sort&category',
        'search Patient?_count&identifier',
        'search Observation?_count&identifier',
        'read DocumentReference',
        'read Patient',
        'read Observation',
        'read Observation',
      ].toSorted()
    )
  })

  it('writes the plan as one transaction of every record and its source file, each record naming it', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await findWriteButton())

    // Assert
    await screen.findByRole('heading', { name: COMPLETE_HEADING })
    expect(screen.getByRole('status').textContent).toBe(
      `✓Success: 4 new, 0 updated, 0 linked. ${IMPORT_MORE_FILES_LABEL}`
    )
    expect(bundleTypes()).toEqual(['batch', 'transaction'])
    const sourceFiles = writes().filter((write) => write.url.includes('/DocumentReference/'))
    expect(sourceFiles).toHaveLength(1)
    const sourceFile = `DocumentReference/${idFromUrl(sourceFiles[0]?.url ?? '')}`
    const records = writes().filter(isResourceWrite)
    expect(records).toHaveLength(3)
    expect(records.map((write) => metaSourceOf(write.body))).toEqual([
      sourceFile,
      sourceFile,
      sourceFile,
    ])
  })

  it('marks the step each phase is a part of: Choose files, then Plan, then Import', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    const currentSteps = (): (string | null)[] =>
      within(screen.getByRole('list', { name: STEPS_LABEL }))
        .getAllByRole('listitem')
        .filter((step) => step.getAttribute('aria-current') === 'step')
        .map((step) => step.textContent)
    const atChoosingFiles = currentSteps()

    // Act
    await readFiles(harFile('portal-session.har'))
    await screen.findByRole('region', { name: SUMMARY_LABEL })
    const atReviewing = currentSteps()
    await userEvent.click(await findWriteButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert
    expect({ atChoosingFiles, atReviewing, atDone: currentSteps() }).toEqual({
      atChoosingFiles: [`1 ${CHOOSE_FILES_STEP_LABEL}`],
      atReviewing: [`2 ${PLAN_STEP_LABEL}`],
      atDone: [`3 ${IMPORT_STEP_LABEL}`],
    })
  })

  it('moves focus to the current step when the step changes, and not on first render', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    const focusedStep = (): string | null =>
      within(screen.getByRole('list', { name: STEPS_LABEL }))
        .queryAllByRole('listitem')
        .find((step) => step === document.activeElement)?.textContent ?? null
    const atChoosingFiles = focusedStep()

    // Act
    await readFiles(harFile('portal-session.har'))
    await screen.findByRole('region', { name: SUMMARY_LABEL })
    const atReviewing = focusedStep()
    await userEvent.click(await findWriteButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert
    expect({ atChoosingFiles, atReviewing, atDone: focusedStep() }).toEqual({
      atChoosingFiles: null,
      atReviewing: `2 ${PLAN_STEP_LABEL}`,
      atDone: `3 ${IMPORT_STEP_LABEL}`,
    })
  })

  it('lists what became of each file once the import is complete', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await findWriteButton())

    // Assert
    const complete = await screen.findByRole('region', { name: COMPLETE_HEADING })
    expect(
      within(complete)
        .getAllByRole('listitem')
        .map((file) => file.textContent)
    ).toEqual([
      `${formatRegistry.har.display.title}portal-session.har${fileSetLine(PlanTotals.makeCounts((label) => (label === 'Create' ? 4 : 0), 0))}`,
    ])
  })

  it('moves focus to the write failure notice, not the step, when a refused write comes back to the plan', async () => {
    // Arrange — the server refuses the transaction
    currentRunAuthed = routingServer({
      failWrite: (request) => request.url.includes('/DocumentReference/'),
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await findWriteButton())

    // Assert — the notice holds focus and is announced by it, not again as a live region
    const notice = await screen.findByRole('alert')
    await waitFor(() => {
      expect(document.activeElement).toBe(notice)
    })
    expect({
      message: within(notice).getByText(REFUSED_MESSAGE) !== null,
      live: notice.getAttribute('aria-live'),
    }).toEqual({ message: true, live: 'off' })
  })

  it('keeps the plan when the server refuses the transaction, and writes it when Import is pressed again', async () => {
    // Arrange — the server refuses the first transaction only
    let refusals = 0
    currentRunAuthed = routingServer({
      failWrite: (request) => {
        if (refusals > 0 || !request.url.includes('/DocumentReference/')) return false
        refusals += 1
        return true
      },
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await findWriteButton())

    // Assert — the refusal is said, the plan is still up, and nothing landed
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(REFUSED_MESSAGE)).toBeDefined()
    expect(
      within(alert)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Transaction failed at entry 0'])
    expect(screen.getByRole('region', { name: SUMMARY_LABEL })).toBeDefined()
    expect(writes().filter(isResourceWrite)).toHaveLength(0)

    // Act — import again
    await userEvent.click(writeButton())

    // Assert
    await screen.findByRole('heading', { name: COMPLETE_HEADING })
    expect(bundleTypes()).toEqual(['batch', 'transaction', 'transaction'])
    expect(writes().filter(isResourceWrite)).toHaveLength(3)
  })

  it('offers nothing to import for a capture already imported, and writes nothing', async () => {
    // Arrange — import the capture once, then choose it again
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
    const written = writes().length

    // Act
    await readFiles(harFile('portal-session.har'))

    // Assert — every record links to the record the first import wrote
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(fileLinesIn(summary)).toEqual([['portal-session.har', '4 records · 4 linked']])
    expect(statusLine()).toBe(ALL_SAME_AS_EXISTING_SENTENCE)
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
    expect(writes()).toHaveLength(written)
  })

  it('links a source file picked off the server to the stored one rather than writing it again', async () => {
    // Arrange — one source file already on the server, minted from the
    // capture exactly as Place would mint it
    const stored = await storedSourceFile(
      formatRegistry.har.sourceFileFormat,
      'server-session.har',
      RECOGNIZED_HAR
    )
    currentRunAuthed = routingServer({ sourceFiles: [stored] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Select server-session.har' })
    )
    await userEvent.click(screen.getByRole('button', { name: continueLabel(1) }))
    await userEvent.click(await findWriteButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert — no source file written, and every record names the stored one
    expect(screen.getByRole('status').textContent).toBe(
      `✓Success: 3 new, 0 updated, 1 linked. ${IMPORT_MORE_FILES_LABEL}`
    )
    expect(writes().some((write) => write.url.includes('/DocumentReference/'))).toBe(false)
    expect(
      writes()
        .filter(isResourceWrite)
        .map((write) => metaSourceOf(write.body))
    ).toEqual([
      `DocumentReference/${stored.id}`,
      `DocumentReference/${stored.id}`,
      `DocumentReference/${stored.id}`,
    ])
  })

  it('leaves a Patient two server records carry the identifier of open, and blocks the import on it', async () => {
    // Arrange — two stored Patients carrying the identifier the capture's Patient has
    currentRunAuthed = routingServer({
      stored: ['s-1', 's-2'].map((id) => ({
        resourceType: 'Patient',
        id,
        identifier: [{ system: 'https://r4.example.org/baseR4/Patient', value: 'pat-7' }],
      })),
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(new File([NAMED_PATIENT_HAR], 'a.har', { type: 'application/json' }))

    // Assert
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(countsIn(summary)['Needs a decision']).toEqual(['1', '1 open'])
    expect(fileLinesIn(summary)).toEqual([['a.har', '4 records · 3 new · 1 open']])
    expect(screen.getByRole('button', { name: needsADecisionLabel(1) })).toBeDefined()
    expect(writeButton().disabled).toBe(true)
  })

  it('asks about each Observation that names no patient, not added unless the reviewer saves it as new', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harOf(tyraBanksHar(SERVER_A, {}, { subject: undefined }), 'a.har'))

    // Assert — both under Needs a decision, Import waiting on neither
    const weight = await findManualInspectionRecordCard(
      'Select an Observation record for Weight from a.har'
    )
    const height = await findManualInspectionRecordCard(
      'Select an Observation record for Height from a.har'
    )
    const summary = screen.getByRole('region', { name: SUMMARY_LABEL })
    expect({
      needsADecision: countsIn(summary)['Needs a decision'],
      fileLines: fileLinesIn(summary),
      cards: [weight, height].map((card) => ({
        reason: within(card).queryByText('names no Patient record') !== null,
        checked: within(card)
          .getAllByRole<HTMLInputElement>('radio')
          .filter(({ checked }) => checked)
          .map((radio) => radio.getAttribute('aria-label') ?? radio.labels?.[0]?.textContent),
      })),
      importWaits: writeButton().disabled,
    }).toEqual({
      needsADecision: ['2'],
      fileLines: [['a.har', '4 records · 2 new · 2 not added']],
      cards: [
        { reason: true, checked: [DONT_ADD_LABEL] },
        { reason: true, checked: [DONT_ADD_LABEL] },
      ],
      importWaits: false,
    })

    // Act — the first saved as new, the second left as suggested
    await userEvent.click(within(weight).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))
    await userEvent.click(writeButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert
    expect(resourceWrites('Observation').map(({ identifier }) => identifier)).toEqual([
      [{ system: `${SERVER_A.baseUrl}/Observation`, value: 'obs-1' }],
    ])
  })

  it('asks about results whose number another person’s stored result carries, merging and writing none of them until the reviewer chooses', async () => {
    // Arrange — a stranger's result on the server under the number both results carry
    currentRunAuthed = routingServer({ stored: [stranger, strangersResult] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(
      harOf(tyraBanksHar(SERVER_A, {}, { identifier: [SHARED_RESULT_NUMBER] }), 'a.har')
    )

    // Assert — both undecided, each way to import it offered, and Import waiting on them
    const weight = await findManualInspectionRecordCard(
      'Select an Observation record for Weight from a.har'
    )
    const height = await findManualInspectionRecordCard(
      'Select an Observation record for Height from a.har'
    )
    expect({
      needsADecision: countsIn(screen.getByRole('region', { name: SUMMARY_LABEL }))[
        'Needs a decision'
      ],
      cards: [weight, height].map((card) => ({
        reason:
          within(card).queryByText('Not selected · identifier match, but another patient') !== null,
        checked: within(card)
          .getAllByRole<HTMLInputElement>('radio')
          .map(({ checked }) => checked),
        offersExisting: within(card).queryByRole('radio', { name: USE_EXISTING_LABEL }) !== null,
      })),
      importWaits: writeButton().disabled,
    }).toEqual({
      needsADecision: ['2', '2 open'],
      cards: [
        { reason: true, checked: [false, false, false], offersExisting: true },
        { reason: true, checked: [false, false, false], offersExisting: true },
      ],
      importWaits: true,
    })

    // Act — one saved as new, the other not added
    await userEvent.click(within(weight).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))
    await userEvent.click(within(height).getByRole('radio', { name: DONT_ADD_LABEL }))
    await userEvent.click(writeButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert — the stranger's result is not written over
    expect(
      resourceWrites('Observation').map(({ id, identifier }) => ({
        isStrangers: id === strangersResult['id'],
        identifier,
      }))
    ).toEqual([
      {
        isStrangers: false,
        identifier: [
          { system: `${SERVER_A.baseUrl}/Observation`, value: 'obs-1' },
          SHARED_RESULT_NUMBER,
        ],
      },
    ])
  })

  it('asks about a Patient whose shared ID a stored Patient with another birth date carries', async () => {
    // Arrange
    currentRunAuthed = routingServer({ stored: [stranger] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harOf(tyraBanksHar(SERVER_A, { identifier: [SHARED_CHART_NUMBER] }), 'a.har'))

    // Assert
    const tyra = await findManualInspectionRecordCard(
      'Select a Patient record for Tyra Banks from a.har'
    )
    expect(
      within(tyra).getByText(
        'Not selected · identifier match, but another birth date · referenced by 2 records'
      )
    ).toBeDefined()
    expect(writeButton().disabled).toBe(true)

    // Act
    await userEvent.click(within(tyra).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))
    await userEvent.click(writeButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert — Tyra is written as a Patient of her own
    expect(resourceWrites('Patient').map(({ id }) => id === stranger['id'])).toEqual([false])
  })

  it('asks about a stranger’s Patient and results together when both share a number, though the Patient is matched by it', async () => {
    // Arrange
    currentRunAuthed = routingServer({ stored: [stranger, strangersResult] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(
      harOf(
        tyraBanksHar(
          SERVER_A,
          { identifier: [SHARED_CHART_NUMBER] },
          { identifier: [SHARED_RESULT_NUMBER] }
        ),
        'a.har'
      )
    )

    // Assert
    expect(await openCardTitles()).toEqual([
      'Select a Patient record for Tyra Banks from a.har',
      'Select an Observation record for Weight from a.har',
      'Select an Observation record for Height from a.har',
    ])
  })

  it('asks about a twin, nothing selected, and about her results under the numbers of her sister’s', async () => {
    // Arrange — Tyra and a result of hers stored; Tia, born the same day, is a possible name match of her
    currentRunAuthed = routingServer({ stored: [storedTyraOffB, tyrasResultOffB] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(
      harOf(
        tyraBanksHar(
          SERVER_A,
          { name: [{ family: 'Banks', given: ['Tia'] }] },
          { identifier: [SHARED_RESULT_NUMBER] }
        ),
        'tia.har'
      )
    )

    // Assert
    expect(await openCardTitles()).toEqual([
      'Select a Patient record for Tia Banks from tia.har',
      'Select an Observation record for Weight from tia.har',
      'Select an Observation record for Height from tia.har',
    ])
    expect(writeButton().disabled).toBe(true)
  })

  it('asks about the Patient and the order of a second person whose chart and order numbers a first person’s study states', async () => {
    // Arrange — John Doe's study imported, then Jane Roe's under the same numbers
    const studyOf = (family: string, birthDate: string, studyUid: string): File =>
      dicomFile(`${family}.dcm`, {
        PatientName: { family, given: 'J', text: `${family} J` },
        PatientBirthDate: birthDate,
        StudyInstanceUID: studyUid,
        SeriesInstanceUID: `${studyUid}.1`,
        SOPInstanceUID: `${studyUid}.1.1`,
      })
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(studyOf('Doe', '19500607', '1.2.3'))
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))

    // Act
    await readFiles(studyOf('Roe', '19900102', '1.2.4'))

    // Assert
    const titles = await openCardTitles()
    expect(titles.map((title) => title.split(' ')[2])).toEqual(['Patient', 'ServiceRequest'])
    expect(writeButton().disabled).toBe(true)
  })

  it('asks only about the Patient of a study stored with a literal subject alone, and nothing once she is merged into that one', async () => {
    // Arrange — the study's records on the server, filed on Tyra's Patient off server B
    const study = dicomFile('study.dcm', {
      PatientName: { family: 'Banks', given: 'Tyra', text: 'Banks Tyra' },
      PatientBirthDate: '19900102',
      SeriesInstanceUID: '1.2.3.4.5.1',
      SOPInstanceUID: '1.2.3.4.5.1.1',
    })
    const filedOnTyra = { subject: { reference: 'Patient/s-b' } }
    currentRunAuthed = routingServer({
      stored: [
        storedTyraOffB,
        {
          resourceType: 'ImagingStudy',
          id: 's-study',
          identifier: [{ system: 'urn:dicom:uid', value: 'urn:oid:1.2.3.4.5' }],
          status: 'available',
          ...filedOnTyra,
        },
        {
          resourceType: 'ServiceRequest',
          id: 's-order',
          identifier: [
            {
              system: DicomIdentifierSystem.AccessionNumber,
              value: 'ACC001',
            },
          ],
          status: 'completed',
          intent: 'order',
          ...filedOnTyra,
        },
      ],
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — imported with her match confirmed, then imported again
    await readFiles(study)
    const cards = await openCardTitles()
    await chooseStoredPatient()
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
    await readFiles(study)

    // Assert
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect({ cards, needsADecision: countsIn(summary)['Needs a decision'] }).toEqual({
      cards: ['Select a Patient record for Banks Tyra from study.dcm'],
      needsADecision: ['0'],
    })
  })

  it('asks nothing about results two sources number alike, once her Patient off the second is merged into the first', async () => {
    // Arrange — Tyra and a result of hers off server B stored, then hers off server A imported, her name match confirmed and the results' merges as suggested
    const capture = tyraBanksHar(SERVER_A, {}, { identifier: [SHARED_RESULT_NUMBER] })
    currentRunAuthed = routingServer({ stored: [storedTyraOffB, tyrasResultOffB] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harOf(capture, 'a.har'))
    const cards = await openCardTitles()
    await chooseStoredPatient()
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))

    // Act
    await readFiles(harOf(capture, 'a.har'))

    // Assert
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect({ cards, needsADecision: countsIn(summary)['Needs a decision'] }).toEqual({
      cards: ['Select a Patient record for Tyra Banks from a.har'],
      needsADecision: ['0'],
    })
    expect(statusLine()).toBe(ALL_SAME_AS_EXISTING_SENTENCE)
  })

  it('asks nothing about a person’s records imported again, once her Patient is merged into a stored one', async () => {
    // Arrange — her capture imported onto a stored Tyra Banks, the one name match confirmed
    currentRunAuthed = routingServer({ stored: [namesake('s-tyra', '2026-06-02T14:00:00Z')] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    const capture = tyraBanksHar(SERVER_A)
    await readFiles(harOf(capture, 'a.har'))
    await chooseStoredPatient()
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
    const patientsWrittenTo = resourceWrites('Patient').map(({ id }) => id)

    // Act
    await readFiles(harOf(capture, 'a.har'))

    // Assert
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect({ patientsWrittenTo, fileLines: fileLinesIn(summary) }).toEqual({
      patientsWrittenTo: ['s-tyra'],
      fileLines: [['a.har', '4 records · 4 linked']],
    })
    expect(statusLine()).toBe(ALL_SAME_AS_EXISTING_SENTENCE)
  })

  it('offers the stored Patient a capture off another server names, and writes one Patient', async () => {
    // Arrange — Tyra Banks imported off server A
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
    await userEvent.click(await findWriteButton())
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
    const [storedPatient] = resourceWrites('Patient')
    const firstImport = writes().length

    // Act — her capture off server B, which names her under another id
    await readFiles(harOf(tyraBanksHar(SERVER_B), 'b.har'))

    // Assert — the stored Patient is a probable match, nothing selected
    const card = await findManualInspectionRecordCard(
      'Select a Patient record for Tyra Banks from b.har'
    )
    expect(
      within(card).getByText(
        'Not selected · 1 possible match · referenced by 2 records · same name, birthDate'
      )
    ).toBeDefined()
    const useStored = within(card).getByRole<HTMLInputElement>('radio', {
      name: USE_EXISTING_LABEL,
    })
    expect({ isSelected: useStored.checked, importDisabled: writeButton().disabled }).toEqual({
      isSelected: false,
      importDisabled: true,
    })
    expect(within(card).getByText('probable match')).toBeDefined()

    // Act
    await userEvent.click(useStored)
    expect(within(card).getByText('2 records will reference this record instead.')).toBeDefined()
    await userEvent.click(writeButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert — one Patient, the stored one, carrying both servers' identifiers,
    // and both of B's Observations naming it
    const written = writes().slice(firstImport).filter(isResourceWrite)
    const patients = written.filter((write) => write.url.includes('/Patient/'))
    expect(patients.map((write) => write.url)).toEqual([`/Patient/${storedPatient?.id ?? ''}`])
    expect(writtenResourceOf(JSON.parse(patients[0]?.body ?? '')).identifier).toEqual([
      { system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId },
      { system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId },
    ])
    expect(subjectsOf(written)).toEqual([
      subjectNaming(SERVER_B, `Patient/${storedPatient?.id ?? ''}`),
      subjectNaming(SERVER_B, `Patient/${storedPatient?.id ?? ''}`),
    ])
  })

  describe('with two stored namesakes', () => {
    beforeEach(() => {
      currentRunAuthed = routingServer({
        stored: [namesake('s-1', '2025-02-11T09:30:00Z'), namesake('s-2', '2026-06-02T14:00:00Z')],
      })
    })

    it('leaves the Patient not selected, blocks the import, and goes to its card', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))

      // Assert
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from a.har'
      )
      expect(
        within(card).getByText(
          'Not selected · 2 possible matches · referenced by 2 records · same name, birthDate'
        )
      ).toBeDefined()
      expect(
        within(card)
          .getAllByRole<HTMLInputElement>('radio')
          .map((radio) => radio.checked)
      ).toEqual([false, false, false, false])
      expect(writeButton().disabled).toBe(true)

      // Act
      await userEvent.click(screen.getByRole('button', { name: needsADecisionLabel(1) }))

      // Assert — the card scrolled to, its first radio focused
      expect(scrollIntoView.mock.contexts).toEqual([card])
      expect(document.activeElement).toBe(
        within(card).getByRole('radio', { name: SAVE_AS_NEW_LABEL })
      )
    })

    it('writes the import onto the namesake chosen', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from a.har'
      )

      // Act
      await userEvent.click(
        within(card).getByRole('radio', {
          name: USE_EXISTING_LABEL,
          description: /updated 2026-06-02/u,
        })
      )

      // Assert
      expect(writeButton().disabled).toBe(false)

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      const written = writes().filter(isResourceWrite)
      expect(
        written.filter((write) => write.url.includes('/Patient/')).map((write) => write.url)
      ).toEqual(['/Patient/s-2'])
      expect(subjectsOf(written)).toEqual([
        subjectNaming(SERVER_A, 'Patient/s-2'),
        subjectNaming(SERVER_A, 'Patient/s-2'),
      ])
    })

    it('writes a new Patient when it is saved as a new record', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from a.har'
      )

      // Act
      await userEvent.click(within(card).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — one Patient under neither namesake's id, both Observations naming it
      const written = writes().filter(isResourceWrite)
      const patients = written.filter((write) => write.url.includes('/Patient/'))
      expect(patients).toHaveLength(1)
      const newPatient = `Patient/${idFromUrl(patients[0]?.url ?? '')}`
      expect(['Patient/s-1', 'Patient/s-2']).not.toContain(newPatient)
      expect(subjectsOf(written)).toEqual([
        subjectNaming(SERVER_A, newPatient),
        subjectNaming(SERVER_A, newPatient),
      ])
    })

    it('writes no Patient when it is not added, and its Observations keep a reference to her by identifier only', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from a.har'
      )

      // Act
      await userEvent.click(within(card).getByRole('radio', { name: DONT_ADD_LABEL }))

      // Assert
      expect(
        within(card).getByText('· 2 records keep a reference to “Tyra Banks” by identifier only')
      ).toBeDefined()

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the Observations alone, each naming her by display and identifier only
      const written = writes().filter(isResourceWrite)
      expect(written.map((write) => write.url.split('/')[1])).toEqual([
        'Observation',
        'Observation',
      ])
      const { reference: _reference, ...unlinked } = subjectNaming(SERVER_A, '')
      expect(subjectsOf(written)).toEqual([unlinked, unlinked])
    })
  })

  it('takes every differing field, then none, with the stored Patient’s update checkbox', async () => {
    // Arrange — a stored Tyra Banks with a phone number and no gender; the
    // capture gives her a gender (a gap) and another phone number (an overwrite)
    currentRunAuthed = routingServer({
      stored: [
        {
          ...namesake('s-1', '2026-06-02T14:00:00Z'),
          telecom: [{ system: 'phone', value: '555-0100' }],
        },
      ],
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(
      harOf(
        tyraBanksHar(SERVER_A, {
          gender: 'female',
          telecom: [{ system: 'phone', value: '555-0199' }],
        }),
        'a.har'
      )
    )
    const card = await findManualInspectionRecordCard(
      'Select a Patient record for Tyra Banks from a.har'
    )

    // Act
    await userEvent.click(within(card).getByRole('radio', { name: USE_EXISTING_LABEL }))

    // Assert — the gap is filled and the overwrite is not: partly checked
    const update = (): HTMLInputElement =>
      within(card).getByRole<HTMLInputElement>('checkbox', {
        name: /^Update with import details/u,
      })
    expect(update().labels?.[0]?.textContent).toBe('Update with import details · 1 of 2')
    expect([update().checked, update().indeterminate]).toEqual([false, true])
    expect(
      within(card).getByText('2 records will reference this record instead, with 1 field updated.')
    ).toBeDefined()

    // Act
    await userEvent.click(update())

    // Assert — every field taken
    expect(update().labels?.[0]?.textContent).toBe('Update with import details · 2 of 2')
    expect([update().checked, update().indeterminate]).toEqual([true, false])
    expect(
      within(card).getByText('2 records will reference this record instead, with 2 fields updated.')
    ).toBeDefined()

    // Act
    await userEvent.click(update())

    // Assert — none taken: a link
    expect(update().labels?.[0]?.textContent).toBe('Update with import details · 0 of 2')
    expect([update().checked, update().indeterminate]).toEqual([false, false])
    expect(within(card).getByText('2 records will reference this record instead.')).toBeDefined()
  })

  it('disables every choice on a card while the transaction is in flight', async () => {
    // Arrange — a stored Tyra Banks the capture differs from, and a server
    // that holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({
      stored: [
        {
          ...namesake('s-1', '2026-06-02T14:00:00Z'),
          telecom: [{ system: 'phone', value: '555-0100' }],
        },
      ],
      transactionsHeldUntil: held,
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harOf(tyraBanksHar(SERVER_A, { gender: 'female' }), 'a.har'))
    const card = await findManualInspectionRecordCard(
      'Select a Patient record for Tyra Banks from a.har'
    )

    // Act
    await userEvent.click(within(card).getByRole('radio', { name: USE_EXISTING_LABEL }))
    await userEvent.click(writeButton())

    // Assert — every radio and the checkbox disabled, and a click changes nothing
    const controls = [
      ...within(card).getAllByRole<HTMLInputElement>('radio'),
      within(card).getByRole<HTMLInputElement>('checkbox'),
    ]
    expect(controls.map((control) => control.matches(':disabled'))).toEqual([
      true,
      true,
      true,
      true,
    ])
    await userEvent.click(within(card).getByText('Save as a new record'))
    expect(
      within(card)
        .getAllByRole<HTMLInputElement>('radio')
        .map((radio) => radio.checked)
    ).toEqual([false, true, false])

    // Act
    release()

    // Assert
    await screen.findByRole('heading', { name: COMPLETE_HEADING })
  })

  it('keeps a refused write said while the reviewer changes a choice', async () => {
    // Arrange — a stored Tyra Banks, and a server that refuses the first transaction
    let refusals = 0
    currentRunAuthed = routingServer({
      stored: [namesake('s-1', '2026-06-02T14:00:00Z')],
      failWrite: (request) => {
        if (refusals > 0 || !request.url.includes('/DocumentReference/')) return false
        refusals += 1
        return true
      },
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
    const card = await findManualInspectionRecordCard(
      'Select a Patient record for Tyra Banks from a.har'
    )
    await userEvent.click(within(card).getByRole('radio', { name: USE_EXISTING_LABEL }))
    await userEvent.click(writeButton())
    await screen.findByRole('alert')

    // Act
    await userEvent.click(within(card).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))

    // Assert
    expect(within(screen.getByRole('alert')).getByText(REFUSED_MESSAGE)).toBeDefined()

    // Act — import again
    await userEvent.click(writeButton())

    // Assert
    await screen.findByRole('heading', { name: COMPLETE_HEADING })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says a file no format recognises and a file that could not be read, each on its own line', async () => {
    // Arrange — two stored source files picked off the server: one no format
    // recognises, and one named as a HAR that is not one
    const notes = await storedSourceFile(formatRegistry.har.sourceFileFormat, 'notes.txt', 'words')
    const broken = await storedSourceFile(
      formatRegistry.har.sourceFileFormat,
      'broken.har',
      'not a HAR'
    )
    currentRunAuthed = routingServer({ sourceFiles: [notes, broken] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select notes.txt' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select broken.har' }))
    await userEvent.click(screen.getByRole('button', { name: continueLabel(2) }))

    // Assert — no records, both files counted, and nothing to import
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(within(summary).getByRole('heading').textContent).toBe('0 records from 2 files')
    expect(fileLinesIn(summary)).toEqual([
      ['broken.har', UNREADABLE_LINE],
      ['notes.txt', NOT_RECOGNISED_LINE],
    ])
    expect(statusLine()).toBe(NO_RECORDS_READ_SENTENCE)
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it('reads the first of two source files of the same bytes, and says the second was skipped as the same file', async () => {
    // Arrange — two uploads of one HAR whose rows carry no hash, so Choose
    // files cannot tell them apart before their bytes are read
    const first = await storedSourceFileWithNoHash(
      formatRegistry.har.sourceFileFormat,
      'portal.har',
      RECOGNIZED_HAR
    )
    const copy = await storedSourceFileWithNoHash(
      formatRegistry.har.sourceFileFormat,
      'portal (1).har',
      RECOGNIZED_HAR
    )
    currentRunAuthed = routingServer({ sourceFiles: [first, copy] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select portal.har' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select portal (1).har' }))
    await userEvent.click(screen.getByRole('button', { name: continueLabel(2) }))

    // Assert — both files counted, the copy on its own line naming the first
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(within(summary).getByRole('heading').textContent).toMatch(/from 2 files$/u)
    expect(fileLinesIn(summary).slice(1)).toEqual([
      ['portal (1).har', skippedAsSameFileLine('portal.har')],
    ])
  })

  it('says the files could not be planned when the runner rejects the read, keeping them to try again', async () => {
    // Arrange — the page's own runner lists the source files; the plan's
    // runner rejects, as a sign-in that lapsed does
    currentRunAuthed = routingServer({})
    currentRunPlan = () => Promise.reject(new Error('Signed out'))
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harFile('portal-session.har'))

    // Assert — said above the files, which are still there to read again
    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${readFailedMessage(PlanningFailure.FilesNotRead())}`
    )
    expect(
      screen.getByRole('button', { name: removeFileLabel('portal-session.har') })
    ).toBeDefined()
    expect(screen.getByRole('button', { name: continueLabel(1) })).toHaveProperty('disabled', false)
  })

  it('keeps the batch as it was sent while it is read, so Cancel import comes back to the batch the plan holds', async () => {
    // Arrange — the plan's runner held until released
    currentRunAuthed = routingServer({})
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunPlan = (effect, options) => held.then(() => currentRunAuthed(effect, options))
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles([harOf(RECOGNIZED_HAR, 'a.har'), harOf(tyraBanksHar(SERVER_A), 'b.har')])
    await screen.findByRole('button', { name: READING_LABEL })

    // Act — remove b.har and drop c.har while the batch is read
    await userEvent.click(screen.getByRole('button', { name: removeFileLabel('b.har') }))
    fireEvent.drop(screen.getByRole('button', { name: DROP_ZONE_LABEL }), {
      dataTransfer: { files: [harOf(tyraBanksHar(SERVER_B), 'c.har')] },
    })
    release()

    // Assert — the plan holds the batch sent
    const summary = await screen.findByRole('region', { name: 'Summary' })
    expect(fileLinesIn(summary).map(([fileName]) => fileName)).toEqual(['a.har', 'b.har'])

    // Act
    await userEvent.click(screen.getByRole('button', { name: CANCEL_IMPORT_LABEL }))

    // Assert — the batch the plan holds, and no other
    expect(stagedFileNames()).toEqual(['a.har', 'b.har'])
  })

  it('shows Continue busy while the files are read, keeping its focus', async () => {
    // Arrange — the plan's runner never answers, so the read stays in flight
    currentRunAuthed = routingServer({})
    currentRunPlan = () => new Promise<never>(() => {})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harFile('portal-session.har'))

    // Assert
    const reading = await screen.findByRole('button', { name: READING_LABEL })
    expect({
      busy: reading.getAttribute('aria-busy'),
      unavailable: reading.getAttribute('aria-disabled'),
      focused: document.activeElement === reading,
    }).toEqual({ busy: 'true', unavailable: 'true', focused: true })
  })

  it('shows Continue busy from the moment it is pressed until the plan page shows, so the plan is built and its review started under it', async () => {
    // Arrange — every change to the page from the press on, read as what it shows
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), [harFile('portal-session.har')])
    const continueButton = await screen.findByRole('button', { name: continueLabel(1) })
    const shownOf = (): string => {
      if (screen.queryByRole('region', { name: 'Summary' }) !== null) return 'the plan'
      const reading = screen.queryByRole('button', { name: READING_LABEL })
      return reading?.getAttribute('aria-busy') === 'true' ? 'Continue busy' : 'neither'
    }
    const shown: string[] = []
    const observer = new MutationObserver(() => {
      const now = shownOf()
      if (shown.at(-1) !== now) shown.push(now)
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })

    // Act
    await userEvent.click(continueButton)
    await screen.findByRole('region', { name: 'Summary' })
    observer.disconnect()

    // Assert
    expect(shown).toEqual(['Continue busy', 'the plan'])
  })

  it('goes back to Choose files with the files still there, focus on Continue, and the read aborted, when the import is cancelled while the files are read', async () => {
    // Arrange — the plan's runner never answers, so the read stays in flight
    currentRunAuthed = routingServer({})
    let readSignal: AbortSignal | undefined
    currentRunPlan = (_effect, options) => {
      readSignal = options?.signal
      return new Promise<never>(() => {})
    }
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await screen.findByRole('button', { name: CANCEL_IMPORT_LABEL }))

    // Assert — the batch is there to send again, Continue has focus in place of Cancel import, and the read's signal is aborted
    const again = await screen.findByRole('button', { name: continueLabel(1) })
    await waitFor(() => {
      expect(document.activeElement).toBe(again)
    })
    expect({
      disabled: again.hasAttribute('disabled'),
      staged:
        screen.queryByRole('button', { name: removeFileLabel('portal-session.har') }) !== null,
      cancel: screen.queryByRole('button', { name: CANCEL_IMPORT_LABEL }),
      readAborted: readSignal?.aborted,
      writes: writes().length,
    }).toEqual({ disabled: false, staged: true, cancel: null, readAborted: true, writes: 0 })
  })

  it('shows Import busy and offers no way to leave while the transaction is in flight, and completes once it lands', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))

    // Act
    await userEvent.click(await findWriteButton())

    // Assert — the button is busy, the plan says it is importing, and there is no Cancel import
    const importing = screen.getByRole<HTMLButtonElement>('button', { name: IMPORTING_LABEL })
    expect({
      disabled: importing.disabled,
      busy: importing.getAttribute('aria-busy'),
      kicker: screen.queryByText(IMPORTING_PLAN_KICKER) !== null,
      cancel: screen.queryByRole('button', { name: CANCEL_IMPORT_LABEL }),
    }).toEqual({ disabled: true, busy: 'true', kicker: true, cancel: null })

    // Act
    release()

    // Assert
    await screen.findByRole('heading', { name: COMPLETE_HEADING })
    expect(writes().filter(isResourceWrite)).toHaveLength(3)
  })

  it('says the records could not be matched against the server when a search fails, and reads them again from the same batch', async () => {
    // Arrange
    currentRunAuthed = routingServer({ failSearches: true })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    const matchingFailed = `⚠Error: ${readFailedMessage(PlanningFailure.MatchingFailed())}`

    // Act
    await readFiles(harFile('portal-session.har'))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toBe(matchingFailed)

    // Act — Continue again, the search failing again
    const readsOfFirstTry = reads().length
    await userEvent.click(screen.getByRole('button', { name: continueLabel(1) }))

    // Assert — the same batch was read and planned again, and is still there
    await waitFor(() => {
      expect(reads().length).toBeGreaterThan(readsOfFirstTry)
    })
    expect((await screen.findByRole('alert')).textContent).toBe(matchingFailed)
    expect(
      screen.getByRole('button', { name: removeFileLabel('portal-session.har') })
    ).toBeDefined()
  })

  it('names the stored record this app cannot read when the server holds one born the day the files’ Patient was, and keeps the files', async () => {
    // Arrange — Ann Zed, born the day Tyra Banks was, stored with a gender
    // FHIR does not have
    currentRunAuthed = routingServer({
      stored: [
        {
          resourceType: 'Patient',
          id: 'ann',
          name: [{ family: 'Zed', given: ['Ann'] }],
          birthDate: '1990-01-02',
          gender: 'banana',
        },
      ],
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles(harOf(NAMED_PATIENT_HAR, 'a.har'))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toBe(
      `⚠Error: ${readFailedMessage(
        PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' })
      )}`
    )
    expect(screen.getByRole('button', { name: removeFileLabel('a.har') })).toBeDefined()
    expect(writes()).toHaveLength(0)
  })

  it('goes back to Choose files with the files read still there, a server file still ticked, and nothing written when the import is cancelled', async () => {
    // Arrange — a file picked from this device and a source file ticked off the server
    const stored = await storedSourceFile(
      formatRegistry.har.sourceFileFormat,
      'server-session.har',
      NAMED_PATIENT_HAR
    )
    currentRunAuthed = routingServer({ sourceFiles: [stored] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), [harFile('portal-session.har')])
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Select server-session.har' })
    )
    await userEvent.click(screen.getByRole('button', { name: continueLabel(2) }))
    await screen.findByRole('region', { name: 'Summary' })

    // Act
    await userEvent.click(screen.getByRole('button', { name: CANCEL_IMPORT_LABEL }))

    // Assert — the machine takes the event after the click returns, so wait for Choose files
    expect(await screen.findByRole('region', { name: 'File source' })).toBeDefined()
    expect(
      screen.getByRole('button', { name: removeFileLabel('portal-session.har') })
    ).toBeDefined()
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select server-session.har' }).checked
    ).toBe(true)
    expect(screen.getByRole('button', { name: continueLabel(2) })).toHaveProperty('disabled', false)
    expect(writes()).toHaveLength(0)
  })

  it('goes back to Choose files with nothing chosen after Import more files', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await readFiles(harFile('portal-session.har'))
    await userEvent.click(await findWriteButton())

    // Act
    await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))

    // Assert — the machine takes the event after the click returns, so wait for Choose files
    expect(await screen.findByRole('region', { name: 'File source' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull()
    expect(screen.getByRole('button', { name: NOTHING_TO_CONTINUE_LABEL })).toHaveProperty(
      'disabled',
      true
    )
  })

  describe('Decided automatically', () => {
    it('folds every record of a capture already imported behind the same as existing line, and writes nothing', async () => {
      // Arrange — import the capture once, then choose it again
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harFile('portal-session.har'))
      await userEvent.click(await findWriteButton())
      await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      const written = writes().length

      // Act
      await readFiles(harFile('portal-session.har'))

      // Assert — no row listed, each group folded
      const decided = await screen.findByRole('region', { name: DECIDED_AUTOMATICALLY_HEADING })
      expect(within(decided).queryAllByRole('combobox')).toEqual([])
      const folds = within(decided).getAllByRole('button', { name: /^\d+ same as existing/u })
      expect(folds.map((fold) => fold.textContent)).toEqual([
        sameAsExistingLine(1) + SHOW_LABEL,
        sameAsExistingLine(1) + SHOW_LABEL,
        sameAsExistingLine(2) + SHOW_LABEL,
      ])

      // Act
      const [patientFold, sourceFileFold, observationsFold] = folds
      await userEvent.click(patientFold ?? document.body)
      await userEvent.click(sourceFileFold ?? document.body)
      await userEvent.click(observationsFold ?? document.body)

      // Assert — every record's row, each the same as its existing record
      expect(
        within(decided)
          .getAllByRole('combobox')
          .map((choice) => rowTextOf(choice)[2])
      ).toEqual([
        `portal-session.har · ${identityMatchTag(0)} · referenced by 2 records`,
        identityMatchTag(0),
        identityMatchTag(0),
        identityMatchTag(0),
      ])
      expect(folds.map((fold) => fold.getAttribute('aria-expanded'))).toEqual([
        'true',
        'true',
        'true',
      ])
      expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
      expect(writes()).toHaveLength(written)
    })

    it('details a record by its references, counting those held in an extension rather than naming them', async () => {
      // Arrange — Observations measured at a device an extension names
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles(
        harOf(
          tyraBanksHar(
            SERVER_A,
            {},
            {
              extension: [
                {
                  url: 'https://r4.example.org/measured-at',
                  valueReference: { reference: 'Device/scale-1', display: 'Bathroom scale' },
                },
              ],
            }
          ),
          'a.har'
        )
      )

      // Assert
      await findRowChoice('Tyra Banks')
      expect(
        within(groupOf('Observation'))
          .getAllByText(/^subject:/u)
          .map((detail) => detail.textContent)
      ).toEqual([
        'subject: Tyra Banks · 1 extension reference',
        'subject: Tyra Banks · 1 extension reference',
      ])
    })

    it('marks a row changed to Don’t add, moves the counts, says its referrers keep a reference to her by identifier, and resets it', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      expect(rowTextOf(tyra)).toEqual([
        'Tyra Banks',
        '1990-01-02',
        `a.har · ${NO_MATCH_TAG} · referenced by 2 records`,
      ])

      // Act
      await userEvent.selectOptions(tyra, DONT_ADD_LABEL)

      // Assert — the row changed, the counts moved, the Observations name her by identifier, so not by display only
      expect(rowTextOf(tyra)[0]).toBe(`Tyra Banks${CHANGED_CHIP}`)
      const summary = screen.getByRole('region', { name: SUMMARY_LABEL })
      expect(countsIn(summary)['New']).toEqual(['3'])
      expect(fileLinesIn(summary)).toEqual([['a.har', '4 records · 3 new · 1 not added']])
      const observations = groupOf('Observation')
      expect(
        within(observations)
          .getAllByText(/^subject:/u)
          .map((detail) => detail.textContent)
      ).toEqual(['subject: Tyra Banks', 'subject: Tyra Banks'])

      // Act
      await userEvent.click(within(rowOf(tyra)).getByRole('button', { name: 'Reset' }))

      // Assert
      expect(rowTextOf(tyra)[0]).toBe('Tyra Banks')
      expect(within(rowOf(tyra)).queryByRole('button', { name: 'Reset' })).toBeNull()
      expect(selectedLabelOf(tyra)).toBe(SAVE_AS_NEW_LABEL)
      expect(fileLinesIn(summary)).toEqual([['a.har', '4 records · 4 new']])
      expect(
        within(observations)
          .getAllByText(/^subject:/u)
          .map((detail) => detail.textContent)
      ).toEqual(['subject: Tyra Banks', 'subject: Tyra Banks'])
    })

    it('adds none of a group with Don’t add any, resets it, and writes it anew with Create all', async () => {
      // Arrange — the capture imported once, then chosen again
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harFile('portal-session.har'))
      await userEvent.click(await findWriteButton())
      await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      const storedObservations = resourceWrites('Observation').map(({ id }) => id)
      await readFiles(harFile('portal-session.har'))
      await screen.findByRole('heading', { name: /^Observation ·/u })
      const observations = groupOf('Observation')
      const summary = screen.getByRole('region', { name: SUMMARY_LABEL })

      // Act
      await chooseFromGroupMenu(observations, 'Observation', DONT_ADD_ANY_LABEL)

      // Assert — both listed and changed, none folded
      expect(fileLinesIn(summary)).toEqual([
        ['portal-session.har', '4 records · 2 linked · 2 not added'],
      ])
      expect(
        within(observations).getAllByRole<HTMLSelectElement>('combobox').map(selectedLabelOf)
      ).toEqual([DONT_ADD_LABEL, DONT_ADD_LABEL])
      expect(within(observations).getAllByText(CHANGED_CHIP)).toHaveLength(2)
      expect(
        within(observations).queryByRole('button', { name: /^\d+ same as existing/u })
      ).toBeNull()

      // Act
      await chooseFromGroupMenu(observations, 'Observation', RESET_TO_SUGGESTED_LABEL)

      // Assert — folded again
      expect(fileLinesIn(summary)).toEqual([['portal-session.har', '4 records · 4 linked']])
      expect(within(observations).queryAllByRole('combobox')).toEqual([])

      // Act
      await chooseFromGroupMenu(observations, 'Observation', createAllLabel(2))
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — two new Observations, neither under a stored one's id
      expect(screen.getByRole('status').textContent).toBe(
        `✓Success: 2 new, 0 updated, 2 linked. ${IMPORT_MORE_FILES_LABEL}`
      )
      const rewritten = resourceWrites('Observation').slice(storedObservations.length)
      expect(rewritten).toHaveLength(2)
      expect(rewritten.map(({ id }) => storedObservations.includes(id))).toEqual([false, false])
    })

    it('keeps focus on a folded row’s choice when it is changed, and moves it to the choice on Reset', async () => {
      // Arrange — the capture imported once, then chosen again, its Observations unfolded
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harFile('portal-session.har'))
      await userEvent.click(await findWriteButton())
      await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      await readFiles(harFile('portal-session.har'))
      await screen.findByRole('heading', { name: /^Observation ·/u })
      const observations = groupOf('Observation')
      await userEvent.click(
        within(observations).getByRole('button', { name: /^\d+ same as existing/u })
      )
      const [, second] = within(observations).getAllByRole<HTMLSelectElement>('combobox')
      if (second === undefined) throw new Error('Two Observation rows are shown')

      // Act
      await userEvent.selectOptions(second, DONT_ADD_LABEL)

      // Assert — listed first now, changed, and still focused
      expect(within(observations).getAllByRole('combobox')[0]).toBe(second)
      expect(document.activeElement).toBe(second)

      // Act
      await userEvent.click(within(rowOf(second)).getByRole('button', { name: 'Reset' }))

      // Assert
      expect(second.selectedIndex).toBe(0)
      expect(document.activeElement).toBe(second)
    })

    it('moves focus to the group’s heading when Reset puts a row back into the closed fold', async () => {
      // Arrange — the capture imported once, then chosen again, one Observation not added and the fold closed
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harFile('portal-session.har'))
      await userEvent.click(await findWriteButton())
      await userEvent.click(await screen.findByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      await readFiles(harFile('portal-session.har'))
      await screen.findByRole('heading', { name: /^Observation ·/u })
      const observations = groupOf('Observation')
      const foldLine = (): HTMLElement =>
        within(observations).getByRole('button', { name: /^\d+ same as existing/u })
      await userEvent.click(foldLine())
      const [, second] = within(observations).getAllByRole<HTMLSelectElement>('combobox')
      if (second === undefined) throw new Error('Two Observation rows are shown')
      await userEvent.selectOptions(second, DONT_ADD_LABEL)
      await userEvent.click(foldLine())

      // Act
      within(rowOf(second)).getByRole('button', { name: 'Reset' }).focus()
      await userEvent.keyboard('{Enter}')

      // Assert — folded away, focus on its group's heading
      expect({
        isShown: second.isConnected,
        focused: document.activeElement,
      }).toEqual({
        isShown: false,
        focused: screen.getByRole('heading', { name: /^Observation ·/u }),
      })
    })

    it('says an identity match whose field differs, offers its update selected, and writes it', async () => {
      // Arrange — a stored Tyra Banks carrying her identifier off server A,
      // with no gender; the capture gives her one
      currentRunAuthed = routingServer({
        stored: [
          {
            ...namesake('s-1', '2026-06-02T14:00:00Z'),
            identifier: [{ system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId }],
          },
        ],
      })
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles(harOf(tyraBanksHar(SERVER_A, { gender: 'female' }), 'a.har'))

      // Assert
      const tyra = await findRowChoice('Tyra Banks')
      expect(rowTextOf(tyra)).toEqual([
        'Tyra Banks',
        '1990-01-02 · female',
        `a.har · ${identityMatchTag(1)} · referenced by 2 records`,
      ])
      expect(identityMatchTag(1)).toBe('Identifier match · 1 field differs')
      expect(tyra.selectedOptions[0]?.textContent).toBe(
        useRecordLabel({ title: 'Tyra Banks', updates: true })
      )

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the stored Patient written with her gender
      const patients = writes().filter((write) => write.url.includes('/Patient/'))
      expect(patients.map((write) => write.url)).toEqual(['/Patient/s-1'])
      expect(JSON.parse(patients[0]?.body ?? '')).toMatchObject({ id: 's-1', gender: 'female' })
    })

    it('disables every row and group menu while the transaction is in flight', async () => {
      // Arrange — a server that holds the transaction until released
      let release = (): void => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      currentRunAuthed = routingServer({ transactionsHeldUntil: held })
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harFile('portal-session.har'))
      const decided = await screen.findByRole('region', { name: DECIDED_AUTOMATICALLY_HEADING })

      // Act
      await userEvent.click(writeButton())

      // Assert
      const controls = [
        ...within(decided).getAllByRole('combobox'),
        ...within(decided).getAllByRole('button', { name: /^Set every/u }),
      ]
      expect(controls).toHaveLength(6)
      expect(controls.every((control) => control.matches(':disabled'))).toBe(true)

      // Act
      release()

      // Assert
      await screen.findByRole('heading', { name: COMPLETE_HEADING })
    })
  })

  it('imports several files, a DICOM study among them, as one plan in one transaction', async () => {
    // Arrange — a capture, and three files of one study: two instances of one
    // series, one of another
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await readFiles([
      harFile('a.har'),
      dicomFile('I1.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I1' }),
      dicomFile('I2.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I2' }),
      dicomFile('I3.dcm', { SeriesInstanceUID: 'S2', SeriesNumber: 2, SOPInstanceUID: 'I3' }),
    ])

    // Assert — the capture's four records, and the study's three source
    // files, Patient, ServiceRequest and one ImagingStudy
    const summary = await screen.findByRole('region', { name: SUMMARY_LABEL })
    expect(within(summary).getByRole('heading').textContent).toBe('10 records from 4 files')
    expect(fileLinesIn(summary)).toEqual([
      ['a.har', '4 records · 4 new'],
      ['I1.dcm, I2.dcm, I3.dcm', '6 records · 6 new'],
    ])

    // Act
    await userEvent.click(writeButton())
    await screen.findByRole('heading', { name: COMPLETE_HEADING })

    // Assert — one transaction, one ImagingStudy carrying all three
    // instances, each instance naming its own file's source file
    expect(bundleTypes()).toEqual(['batch', 'transaction'])
    const studies = writes().filter((write) => write.url.includes('/ImagingStudy/'))
    expect(studies).toHaveLength(1)
    const study = Schema.decodeUnknownSync(ImagingStudyWire)(JSON.parse(studies[0]?.body ?? ''))
    expect(study.numberOfSeries).toBe(2)
    expect(study.numberOfInstances).toBe(3)
    const sourceFileIds = writes()
      .filter((write) => write.url.includes('/DocumentReference/'))
      .map((write) => idFromUrl(write.url))
    expect(new Set(sourceFileIds).size).toBe(4)
    const instanceFileIds = study.series.flatMap((series) =>
      series.instance.map((instance) => instance.extension[0]?.valueString)
    )
    expect(new Set(instanceFileIds).size).toBe(3)
    expect(sourceFileIds).toEqual(expect.arrayContaining(instanceFileIds))
  })

  describe('the record sheet', () => {
    stubNativeDialogPerTest()

    it('opens a row’s sheet from its text, takes Don’t add chosen there as the row’s choice, and puts focus back on the row when it closes', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      const tyraText = within(rowOf(tyra)).getByRole('button', { name: /^Tyra Banks/u })

      // Act — her sheet, and Don't add chosen in it
      await userEvent.click(tyraText)
      const sheet = screen.getByRole('dialog')
      const sheetHeadings = within(sheet)
        .getAllByRole('heading')
        .map((heading) => heading.textContent)
      await userEvent.click(within(sheet).getByRole('radio', { name: DONT_ADD_LABEL }))

      // Assert — the sheet is hers, and the row and the counts follow its choice
      expect(sheetHeadings).toEqual(['Patient', 'Tyra Banks', 'On import', 'Referenced by'])
      expect(selectedLabelOf(tyra)).toBe(DONT_ADD_LABEL)
      expect(rowTextOf(tyra)[0]).toBe(`Tyra Banks${CHANGED_CHIP}`)
      expect(
        fileLinesIn(screen.getByRole('region', { name: SUMMARY_LABEL, hidden: true }))
      ).toEqual([['a.har', '4 records · 3 new · 1 not added']])

      // Act
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

      // Assert
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(tyraText)
    })

    it('takes a changed field in the sheet of an identity match, follows a record’s reference to its subject’s sheet, and writes the field taken', async () => {
      // Arrange — a stored Tyra Banks carrying her identifier off server A,
      // a man; the capture says a woman, an overwrite her suggestion leaves
      currentRunAuthed = routingServer({
        stored: [
          {
            ...namesake('s-1', '2026-06-02T14:00:00Z'),
            identifier: [{ system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId }],
            gender: 'male',
          },
        ],
      })
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A, { gender: 'female' }), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      const asSuggested = tyra.selectedOptions[0]?.textContent

      // Act — her sheet, and her gender taken in its changed fields
      await userEvent.click(within(rowOf(tyra)).getByRole('button', { name: /^Tyra Banks/u }))
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'Take gender' })
      )
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
      )

      // Assert — her row's choice is the update
      expect([asSuggested, tyra.selectedOptions[0]?.textContent]).toEqual([
        useRecordLabel({ title: 'Tyra Banks', updates: false }),
        useRecordLabel({ title: 'Tyra Banks', updates: true }),
      ])

      // Act — an Observation's sheet, and its subject followed
      const [observationText] = within(groupOf('Observation')).getAllByRole('button', {
        name: /subject: Tyra Banks/u,
      })
      if (observationText === undefined) throw new Error('An Observation is listed')
      await userEvent.click(observationText)
      const observationSheetType = within(screen.getByRole('dialog')).getByRole('heading', {
        level: 2,
      }).textContent
      await userEvent.click(
        within(screen.getByRole('region', { name: 'References' })).getByRole('button', {
          name: /Tyra Banks/u,
        })
      )

      // Assert — the same sheet shows her, focus on her title; closed, focus is back on the Observation's row
      const sheet = screen.getByRole('dialog')
      const sheetTitle = within(sheet).getByRole('heading', { level: 3 })
      expect({
        observationSheetType,
        sheetType: within(sheet).getByRole('heading', { level: 2 }).textContent,
        sheetTitle: sheetTitle.textContent,
        titleHasFocus: document.activeElement === sheetTitle,
      }).toEqual({
        observationSheetType: 'Observation',
        sheetType: 'Patient',
        sheetTitle: 'Tyra Banks',
        titleHasFocus: true,
      })
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
      expect(document.activeElement).toBe(observationText)

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the stored Patient written with the gender taken
      const patients = writes().filter((write) => write.url.includes('/Patient/'))
      expect(patients.map((write) => write.url)).toEqual(['/Patient/s-1'])
      expect(JSON.parse(patients[0]?.body ?? '')).toMatchObject({ id: 's-1', gender: 'female' })
    })

    it('gives an Observation that names no patient the import’s Patient by an edit in the sheet its card opens, written once it is saved as new', async () => {
      // Arrange — the literal reference the import writes her Patient under, off her sheet's Details
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A, {}, { subject: undefined }), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      await userEvent.click(within(rowOf(tyra)).getByRole('button', { name: /^Tyra Banks/u }))
      const patientLiteral = within(screen.getByRole('dialog')).getByText(/^Patient\//u).textContent
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
      )
      const card = await findManualInspectionRecordCard(
        'Select an Observation record for Weight from a.har'
      )
      const opensSheet = within(card).getByRole('button', { name: /for Weight from a\.har/u })

      // Act — the card's sheet, her literal added as the record's subject, and followed to her sheet
      await userEvent.click(opensSheet)
      await editInOpenSheet((json) =>
        json.replace('{', `{ "subject": { "reference": "${patientLiteral}" },`)
      )
      const sheet = screen.getByRole('dialog')
      const sheetOnceEdited = {
        isEdited: within(sheet).queryByText(EDITED_CHIP) !== null,
        isDontAdd: within(sheet).getByRole<HTMLInputElement>('radio', { name: DONT_ADD_LABEL })
          .checked,
      }
      await userEvent.click(
        within(screen.getByRole('region', { name: 'References' })).getByRole('button', {
          name: /Tyra Banks/u,
        })
      )
      const followedTo = within(sheet).getByRole('heading', { level: 3 }).textContent
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

      // Assert — the edit kept, the record still not added, and the card saying both
      const summary = screen.getByRole('region', { name: SUMMARY_LABEL })
      expect({
        sheetOnceEdited,
        followedTo,
        isFocusOnCard: document.activeElement === opensSheet,
        card: {
          isEdited: within(card).queryByText(EDITED_CHIP) !== null,
          reason: within(card).queryByText('names no Patient record') !== null,
          isDontAdd: within(card).getByRole<HTMLInputElement>('radio', { name: DONT_ADD_LABEL })
            .checked,
        },
        fileLines: fileLinesIn(summary),
      }).toEqual({
        sheetOnceEdited: { isEdited: true, isDontAdd: true },
        followedTo: 'Tyra Banks',
        isFocusOnCard: true,
        card: { isEdited: true, reason: true, isDontAdd: true },
        fileLines: [['a.har', '4 records · 2 new · 2 not added']],
      })

      // Act
      await userEvent.click(within(card).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the one Observation written names the Patient written
      const [patient] = resourceWrites('Patient')
      expect(subjectsOf(writes()).map(({ reference }) => reference)).toEqual([
        `Patient/${patient?.id ?? ''}`,
      ])
    })

    /** Tyra's sheet opened from her row, her JSON edited by `change` in its editor, and the edit kept. */
    const editTyraIn = async (
      tyra: HTMLSelectElement,
      change: (json: string) => string
    ): Promise<void> => {
      await userEvent.click(within(rowOf(tyra)).getByRole('button', { name: /^Tyra Banks/u }))
      await editInOpenSheet(change)
    }

    it('edits a record’s JSON in its sheet, marks its row edited, and writes the record as edited', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')

      // Act — her birth date edited in her sheet's editor
      await editTyraIn(tyra, (json) => json.replace('"1990-01-02"', '"1990-02-03"'))
      const sheet = screen.getByRole('dialog')
      const editedInSheet = within(sheet).queryByText(EDITED_CHIP) !== null
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

      // Assert — her row says so, with the birth date as edited
      expect({ editedInSheet, row: rowTextOf(tyra).slice(0, 2) }).toEqual({
        editedInSheet: true,
        row: [`Tyra Banks${EDITED_CHIP}`, '1990-02-03'],
      })

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the Patient written is the edit
      const patientsWritten = (): readonly unknown[] =>
        writes()
          .filter((write) => write.url.includes('/Patient/'))
          .map((write) => JSON.parse(write.body ?? ''))
      expect(patientsWritten()).toMatchObject([{ birthDate: '1990-02-03' }])
    })

    it('writes a record as decoded once its edit is removed in its sheet', async () => {
      // Arrange — her birth date edited
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      await editTyraIn(tyra, (json) => json.replace('"1990-01-02"', '"1990-02-03"'))

      // Act
      const sheet = screen.getByRole('dialog')
      await userEvent.click(within(sheet).getByRole('button', { name: REMOVE_EDIT_LABEL }))
      await userEvent.click(
        within(screen.getByRole('dialog', { name: REMOVE_EDIT_QUESTION })).getByRole('button', {
          name: REMOVE_EDIT_LABEL,
        })
      )
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
      const row = rowTextOf(tyra).slice(0, 2)
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      expect({
        row,
        written: writes()
          .filter((write) => write.url.includes('/Patient/'))
          .map((write) => Reflect.get(Object(JSON.parse(write.body ?? '')), 'birthDate')),
      }).toEqual({ row: ['Tyra Banks', '1990-01-02'], written: ['1990-01-02'] })
    })

    it('says above the write bar that a read again did not keep an edit, until the next choice', async () => {
      // Arrange — a capture and a study, Tyra Banks edited
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([harOf(tyraBanksHar(SERVER_A), 'a.har'), dicomFile('I1.dcm', STUDY_AT_NOON)])
      const tyra = await findRowChoice('Tyra Banks')
      await editTyraIn(tyra, (json) => json.replace('"1990-01-02"', '"1990-02-03"'))
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
      )

      // Act — the study read again under another time zone
      await setTimeZone('DICOM image I1.dcm', CHATHAM)

      // Assert — her record is as decoded again, and the page says an edit was not kept
      const tyraReadAgain = await findRowChoice('Tyra Banks')
      expect({
        row: rowTextOf(tyraReadAgain).slice(0, 2),
        said: screen.queryByText(editsNotKeptLine(1)) !== null,
      }).toEqual({ row: ['Tyra Banks', '1990-01-02'], said: true })

      // Act
      await userEvent.selectOptions(tyraReadAgain, DONT_ADD_LABEL)

      // Assert
      expect(screen.queryByText(editsNotKeptLine(1))).toBeNull()
    })
  })

  describe('the existing-record picker', () => {
    stubNativeDialogPerTest()

    /** Tyra as server A names her, "Ty Banks", with no birth date, so nothing stored matches her. */
    const UNMATCHED_TYRA = { name: [{ family: 'Banks', given: ['Ty'] }], birthDate: undefined }

    /** Read {@link UNMATCHED_TYRA}, and whatever `patient` adds: "New · no match". */
    const readUnmatchedTyra = async (patient: object = {}): Promise<HTMLSelectElement> => {
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A, { ...UNMATCHED_TYRA, ...patient }), 'a.har'))
      return findRowChoice('Ty Banks')
    }

    it('merges a Patient no search matched into the stored one picked from every existing record, taking only the fields that fill a gap, and writes one Patient', async () => {
      // Arrange — Tyra stored off server B, born 1990-01-02, with a phone
      // number; the capture gives her a gender (a gap) and another phone
      // number (an overwrite)
      currentRunAuthed = routingServer({ stored: [storedTyraOffB] })
      const tyra = await readUnmatchedTyra({
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0199' }],
      })
      expect(rowTextOf(tyra)).toEqual([
        'Ty Banks',
        'No birthDate · female',
        `a.har · ${NO_MATCH_TAG} · referenced by 2 records`,
      ])
      // Its choice lists only choices: the way to an existing record is a link beside it
      expect([...tyra.options].map((option) => option.textContent)).toEqual([
        SAVE_AS_NEW_LABEL,
        DONT_ADD_LABEL,
      ])
      const useExisting = pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL)

      // Act
      await userEvent.click(useExisting)

      // Assert — the picker lists her among every existing Patient, the row's choice unchanged
      const picker = pickerDialog()
      expect(selectedLabelOf(tyra)).toBe(SAVE_AS_NEW_LABEL)
      expect(document.activeElement).toBe(within(picker).getByLabelText(SEARCH_LABEL))
      expect(within(picker).getByText('Choose a Patient record').nextSibling?.textContent).toBe(
        'For Ty Banks from a.har'
      )
      const others = await within(picker).findByRole('radiogroup', {
        name: OTHER_EXISTING_RECORDS_HEADING,
      })
      expect(within(picker).queryByRole('radiogroup', { name: SIMILAR_RECORDS_HEADING })).toBeNull()
      expect(
        within(others)
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.textContent)
      ).toEqual([`Tyra Banks1990-01-02${SERVER_B.patientId}updated 2026-06-02`])
      const use = within(picker).getByRole<HTMLButtonElement>('button', {
        name: CHOOSE_A_RECORD_LABEL,
      })
      expect(use.disabled).toBe(true)

      // Act
      await userEvent.click(within(others).getByRole('radio'))

      // Assert — what merging into her would change, before it is used
      expect(
        [...within(picker).getByRole('region', { name: DIFFERENCES_HEADING }).children].map(
          (line) => line.textContent
        )
      ).toEqual([
        DIFFERENCES_HEADING,
        'gender gains femalename Tyra Banks → Ty Bankstelecom phone 555-0100 → phone 555-0199',
        `${ADDS_IDENTIFIER_LEAD} ${SERVER_A.patientId}`,
      ])

      // Act
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Assert — the dialog gone, focus back on the link, which stays the same
      // element as the row moves among the changed ones, now naming another
      // record; the row's choice merges into her
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(useExisting)
      expect(useExisting.textContent).toBe(CHOOSE_ANOTHER_RECORD_LABEL)
      expect(tyra.selectedOptions[0]?.textContent).toBe(
        useRecordLabel({ title: 'Tyra Banks', updates: true })
      )
      expect(rowTextOf(tyra)[0]).toBe(`Ty Banks${CHANGED_CHIP}`)
      expect([...tyra.options].map((option) => option.textContent)).toEqual([
        'Use Tyra Banks, updated',
        SAVE_AS_NEW_LABEL,
        DONT_ADD_LABEL,
      ])

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — one Patient, the stored one, carrying both servers' identifiers,
      // her gender taken and her stored phone number kept, and both
      // Observations naming it
      const written = writes().filter(isResourceWrite)
      const patients = written.filter((write) => write.url.includes('/Patient/'))
      expect(patients.map((write) => write.url)).toEqual(['/Patient/s-b'])
      expect(
        Schema.decodeUnknownSync(MergedPatientWire)(JSON.parse(patients[0]?.body ?? ''))
      ).toEqual({
        resourceType: 'Patient',
        id: 's-b',
        identifier: [
          { system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId },
          { system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId },
        ],
        name: [{ family: 'Banks', given: ['Tyra'] }],
        birthDate: '1990-01-02',
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0100' }],
      })
      expect(subjectsOf(written)).toEqual([
        subjectNaming(SERVER_A, 'Patient/s-b'),
        subjectNaming(SERVER_A, 'Patient/s-b'),
      ])
    })

    it('merges a row with an existing record into another one picked, both then its options', async () => {
      // Arrange — Tyra stored under her identifier off server A with no birth
      // date, and another stored Patient
      currentRunAuthed = routingServer({
        stored: [
          {
            resourceType: 'Patient',
            id: 's-a',
            meta: { lastUpdated: '2026-06-02T14:00:00Z' },
            identifier: [{ system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId }],
            name: [{ family: 'Banks', given: ['Tyra'] }],
          },
          ashford,
        ],
      })
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const tyra = await findRowChoice('Tyra Banks')
      expect(tyra.selectedOptions[0]?.textContent).toBe('Use Tyra Banks, updated')

      // Act
      await userEvent.click(pickerLink(tyra, CHOOSE_ANOTHER_RECORD_LABEL))

      // Assert — her identity match among the similar records, graded; Tyra Ashford among the others
      const picker = pickerDialog()
      const similar = within(picker).getByRole('radiogroup', { name: SIMILAR_RECORDS_HEADING })
      expect(within(similar).getByRole('radio').closest('label')?.textContent).toBe(
        `Tyra BanksCertainNo birthDate${SERVER_A.patientId}updated 2026-06-02`
      )
      const others = await within(picker).findByRole('radiogroup', {
        name: OTHER_EXISTING_RECORDS_HEADING,
      })

      // Act
      await userEvent.click(within(others).getByRole('radio', { name: /Tyra Ashford/u }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Assert — merging into her fills no gap, so it links
      expect(tyra.selectedOptions[0]?.textContent).toBe('Use Tyra Ashford')
      expect([...tyra.options].map((option) => option.textContent)).toEqual([
        'Use Tyra Banks, updated',
        'Use Tyra Ashford',
        SAVE_AS_NEW_LABEL,
        DONT_ADD_LABEL,
      ])

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      const written = writes().filter(isResourceWrite)
      expect(
        written.filter((write) => write.url.includes('/Patient/')).map((write) => write.url)
      ).toEqual(['/Patient/s-ashford'])
    })

    it('adds a server record picked for a card as one of its options, selected', async () => {
      // Arrange — two stored namesakes, the last updated first by id too, and
      // Tyra Ashford
      currentRunAuthed = routingServer({
        stored: [
          namesake('s-1', '2026-06-02T14:00:00Z'),
          namesake('s-2', '2025-02-11T09:30:00Z'),
          ashford,
        ],
      })
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(harOf(tyraBanksHar(SERVER_A), 'a.har'))
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from a.har'
      )

      // Act
      await userEvent.click(within(card).getByRole('button', { name: CHOOSE_ANOTHER_RECORD_LABEL }))

      // Assert — both namesakes similar, each a probable match
      const picker = pickerDialog()
      const similar = within(picker).getByRole('radiogroup', { name: SIMILAR_RECORDS_HEADING })
      expect(
        within(similar)
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.textContent)
      ).toEqual([
        'Tyra BanksProbable1990-01-02updated 2026-06-02',
        'Tyra BanksProbable1990-01-02updated 2025-02-11',
      ])
      expect(within(picker).getByText('Graded on name, birthDate and identifier.')).toBeDefined()
      const others = await within(picker).findByRole('radiogroup', {
        name: OTHER_EXISTING_RECORDS_HEADING,
      })

      // Act
      await userEvent.click(within(others).getByRole('radio', { name: /Tyra Ashford/u }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Assert — her option after the namesakes', selected
      expect(document.activeElement).toBe(
        within(card).getByRole('button', { name: CHOOSE_ANOTHER_RECORD_LABEL })
      )
      expect(
        within(card)
          .getAllByRole<HTMLInputElement>('radio')
          .map((radio) => [radio.value, radio.checked])
      ).toEqual([
        ['save-as-new', false],
        ['Patient/s-1', false],
        ['Patient/s-2', false],
        ['Patient/s-ashford', true],
        ['dont-add', false],
      ])
      expect(writeButton().disabled).toBe(false)
    })

    it('leaves the choice as it was on Cancel and on Escape, and puts focus back on its link', async () => {
      // Arrange
      currentRunAuthed = routingServer({ stored: [storedTyraOffB] })
      const tyra = await readUnmatchedTyra()

      // Act — pick her, then cancel
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await userEvent.click(await within(picker).findByRole('radio', { name: /Tyra Banks/u }))
      await userEvent.click(within(picker).getByRole('button', { name: CANCEL_LABEL }))

      // Assert
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      expect(selectedLabelOf(tyra)).toBe(SAVE_AS_NEW_LABEL)
      expect(rowTextOf(tyra)[0]).toBe('Ty Banks')

      // Act — open it again and press Escape
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const again = pickerDialog()
      await within(again).findByRole('radio', { name: /Tyra Banks/u })
      pressEscape(again)

      // Assert
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      expect(selectedLabelOf(tyra)).toBe(SAVE_AS_NEW_LABEL)
    })

    it('says no record matches a search that finds none, and says so when a search fails', async () => {
      // Arrange — a name search answers 500
      currentRunAuthed = routingServer({
        stored: [storedTyraOffB],
        failSearch: ({ form }) => form.get('name') === 'Broken',
      })
      const tyra = await readUnmatchedTyra()
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await within(picker).findByRole('radio', { name: /Tyra Banks/u })

      // Act
      await userEvent.type(within(picker).getByLabelText(SEARCH_LABEL), 'Nobody')

      // Assert
      expect(await within(picker).findByText(noRecordsMatch('Nobody'))).toBeDefined()
      expect(within(picker).queryByRole('radio')).toBeNull()

      // Act
      await userEvent.clear(within(picker).getByLabelText(SEARCH_LABEL))
      await userEvent.type(within(picker).getByLabelText(SEARCH_LABEL), 'Broken')

      // Assert
      expect((await within(picker).findByRole('alert')).textContent).toBe(
        `⚠Error: ${EXISTING_SEARCH_FAILED_MESSAGE}`
      )
    })

    it('finds a stored Patient by name, birth date and identifier', async () => {
      // Arrange
      currentRunAuthed = routingServer({ stored: [storedTyraOffB, ashford, okafor] })
      const tyra = await readUnmatchedTyra()
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      const field = within(picker).getByLabelText(SEARCH_LABEL)
      const listed = async (): Promise<readonly (string | null | undefined)[]> => {
        await waitFor(() => {
          expect(within(picker).getByText(OTHER_RECORDS_TITLE)).toBeDefined()
          expect(
            within(picker)
              .getAllByRole('status')
              .map((status) => status.textContent)
          ).not.toContain(SEARCHING_EXISTING_MESSAGE)
        })
        return within(picker)
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.firstChild?.nextSibling?.firstChild?.textContent)
      }

      // Act + Assert — every word of a name
      await userEvent.type(field, 'tyra ash')
      await waitFor(async () => {
        expect(await listed()).toEqual(['Tyra Ashford'])
      })
      // A birth date
      await userEvent.clear(field)
      await userEvent.type(field, '1990-01-02')
      await waitFor(async () => {
        expect(await listed()).toEqual(['Tyra Banks'])
      })
      // An identifier's value, of any system
      await userEvent.clear(field)
      await userEvent.type(field, SERVER_B.patientId)
      await waitFor(async () => {
        expect(await listed()).toEqual(['Tyra Banks'])
      })
      // A bare year: those born in it, and those carrying it as an identifier
      await userEvent.clear(field)
      await userEvent.type(field, '1990')
      await waitFor(async () => {
        expect(await listed()).toEqual(['Tyra Banks', 'Kenneth Okafor'])
      })
      // A year and month: those born in it only
      await userEvent.clear(field)
      await userEvent.type(field, '1961-05')
      await waitFor(async () => {
        expect(await listed()).toEqual(['Tyra Ashford'])
      })
    })

    it('keeps a record merged into an existing record picked merged into it once a study is read again under another time zone', async () => {
      // Arrange — Tyra, unmatched, beside a study, merged into the stored Tyra picked
      currentRunAuthed = routingServer({ stored: [storedTyraOffB] })
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([
        harOf(tyraBanksHar(SERVER_A, UNMATCHED_TYRA), 'a.har'),
        dicomFile('I1.dcm', STUDY_AT_NOON),
      ])
      const tyra = await findRowChoice('Ty Banks')
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await userEvent.click(await within(picker).findByRole('radio', { name: /Tyra Banks/u }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Act
      await setTimeZone('DICOM image I1.dcm', CHATHAM)

      // Assert — still merged into her, and written under her id
      const tyraAgain = await findRowChoice('Ty Banks')
      expect([rowTextOf(tyraAgain)[0], tyraAgain.selectedOptions[0]?.textContent]).toEqual([
        `Ty Banks${CHANGED_CHIP}`,
        'Use Tyra Banks',
      ])

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — one Tyra, the stored one, beside the study's own Patient
      expect(
        writes()
          .filter((write) => write.url.includes('/Patient/'))
          .map((write) => [write.url, writtenResourceOf(JSON.parse(write.body)).name[0]?.family])
          .filter(([, family]) => family === 'Banks')
      ).toEqual([['/Patient/s-b', 'Banks']])
      expect(writtenStudies().map(({ started }) => started)).toEqual([STARTED_AT_NOON_IN_CHATHAM])
    })

    it('takes a record picked while the files are read again, and keeps it on the plan read again', async () => {
      // Arrange — Tyra, unmatched, beside a study, the existing records
      // listed once, then every run held
      currentRunAuthed = routingServer({ stored: [storedTyraOffB] })
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([
        harOf(tyraBanksHar(SERVER_A, UNMATCHED_TYRA), 'a.har'),
        dicomFile('I1.dcm', STUDY_AT_NOON),
      ])
      const tyra = await findRowChoice('Ty Banks')
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      await within(pickerDialog()).findByRole('radio', { name: /Tyra Banks/u })
      await userEvent.click(within(pickerDialog()).getByRole('button', { name: CANCEL_LABEL }))
      let releaseReadAgain = (): void => {}
      const readAgainHeld = new Promise<void>((resolve) => {
        releaseReadAgain = resolve
      })
      planRunner = (effect, options) => readAgainHeld.then(() => currentRunAuthed(effect, options))
      const zoneInput = await openZoneField(
        screen.getByRole('region', { name: 'DICOM image I1.dcm' })
      )
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)
      expect(statusLine()).toBe(READING_AGAIN_MESSAGE)

      // Act — pick her while the files are read again
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await userEvent.click(within(picker).getByRole('radio', { name: /Tyra Banks/u }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Assert — taken at once
      expect(tyra.selectedOptions[0]?.textContent).toBe('Use Tyra Banks')

      // Act
      releaseReadAgain()

      // Assert — still hers on the plan read again
      await waitFor(() => {
        expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
      })
      const tyraAgain = await findRowChoice('Ty Banks')
      expect([rowTextOf(tyraAgain)[0], tyraAgain.selectedOptions[0]?.textContent]).toEqual([
        `Ty Banks${CHANGED_CHIP}`,
        'Use Tyra Banks',
      ])
    })

    it('resets a row merged into a record picked back to its suggestion, the record no longer offered', async () => {
      // Arrange
      currentRunAuthed = routingServer({ stored: [storedTyraOffB] })
      const tyra = await readUnmatchedTyra()
      await userEvent.click(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await userEvent.click(await within(picker).findByRole('radio', { name: /Tyra Banks/u }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))

      // Act
      await userEvent.click(within(rowOf(tyra)).getByRole('button', { name: 'Reset' }))

      // Assert
      expect(selectedLabelOf(tyra)).toBe(SAVE_AS_NEW_LABEL)
      expect(rowTextOf(tyra)[0]).toBe('Ty Banks')
      expect([...tyra.options].map((option) => option.textContent)).toEqual([
        SAVE_AS_NEW_LABEL,
        DONT_ADD_LABEL,
      ])
      expect(pickerLink(tyra, USE_ANOTHER_RECORD_LINK_LABEL)).toBeDefined()
    })
  })

  describe('merging one imported record into another', () => {
    stubNativeDialogPerTest()

    /**
     * The one person as three sources hold her: server A states her gender,
     * server B her phone number, server C neither. Each names her so that no
     * name rule matches the others', and only the reviewer merges her.
     */
    const LAB = harOf(tyraBanksHar(SERVER_A, { gender: 'female' }), 'lab.har')
    const PHARMACY = harOf(
      tyraBanksHar(SERVER_B, {
        name: [{ family: 'Ashford', given: ['Ty'] }],
        telecom: [{ system: 'phone', value: '555-0100' }],
      }),
      'pharmacy.har'
    )
    const CLINIC = harOf(
      tyraBanksHar(SERVER_C, { name: [{ family: 'Banks-Ashford', given: ['T'] }] }),
      'clinic.har'
    )

    beforeEach(() => {
      currentRunAuthed = routingServer({})
    })

    /** The picker opened from the row titled `title`, once the server's records are read. */
    const openPickerOf = async (title: string): Promise<HTMLDialogElement> => {
      await userEvent.click(pickerLink(await findRowChoice(title), USE_ANOTHER_RECORD_LINK_LABEL))
      const picker = pickerDialog()
      await within(picker).findByRole('radiogroup', { name: OTHER_IMPORTED_RECORDS_HEADING })
      return picker
    }

    /** What each radio of `picker`'s Other imported records reads. */
    const importedRecordsIn = (picker: HTMLElement): readonly (string | undefined)[] =>
      within(within(picker).getByRole('radiogroup', { name: OTHER_IMPORTED_RECORDS_HEADING }))
        .getAllByRole('radio')
        .map((radio) => radio.closest('label')?.textContent)

    /** The record of the row titled `title` merged into the one of `picker`'s imported records named by `into`. */
    const mergeIntoImported = async (title: string, into: RegExp): Promise<void> => {
      const picker = await openPickerOf(title)
      await userEvent.click(within(picker).getByRole('radio', { name: into }))
      await userEvent.click(within(picker).getByRole('button', { name: USE_THIS_RECORD_LABEL }))
    }

    it('writes one Patient holding both identifiers with every record on it, and finds everything already there when both files are imported again', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY])

      // Act
      await mergeIntoImported('Ty Ashford', /Tyra Banks/u)

      // Assert — the row merged, counted as such, and focus back on the link that opened the picker
      const pharmacyTyra = await findRowChoice('Ty Ashford')
      expect(selectedLabelOf(pharmacyTyra)).toBe('Merge into Tyra Banks')
      expect(document.activeElement).toBe(pickerLink(pharmacyTyra, CHOOSE_ANOTHER_RECORD_LABEL))
      expect(statusLine()).toBe('8 records 7 new · 1 merged')

      // Act
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      const written = writes().filter(isResourceWrite)
      const patients = written.filter((write) => write.url.includes('/Patient/'))
      expect(patients).toHaveLength(1)
      const patient = Schema.decodeUnknownSync(MergedPatientWire)(
        JSON.parse(patients[0]?.body ?? '')
      )
      expect(patient).toMatchObject({
        name: [{ family: 'Banks', given: ['Tyra'] }],
        identifier: [
          { system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId },
          { system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId },
        ],
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0100' }],
      })
      expect(subjectsOf(written).map(({ reference }) => reference)).toEqual(
        Array.from({ length: 4 }, () => `Patient/${patient.id}`)
      )

      // Act
      const writesOfFirstImport = writes().length
      await userEvent.click(screen.getByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      await readFiles([LAB, PHARMACY])

      // Assert
      expect(await screen.findByText(ALL_SAME_AS_EXISTING_SENTENCE)).toBeDefined()
      expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
      expect(writes()).toHaveLength(writesOfFirstImport)
    })

    it('writes a phone number typed over the one a merged record fills, and brings that one back once the edit is removed', async () => {
      // Arrange — the pharmacy's Tyra fills the lab's missing phone number
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY])
      await mergeIntoImported('Ty Ashford', /Tyra Banks/u)
      const openSheetOf = async (title: string): Promise<HTMLElement> => {
        const choice = await findRowChoice(title)
        await userEvent.click(within(rowOf(choice)).getAllByRole('button')[0] ?? choice)
        return screen.getByRole('dialog')
      }
      await openSheetOf('Tyra Banks')

      // Act
      await editInOpenSheet((json) => {
        expect(json).toContain('555-0100')
        return json.replace('555-0100', '555-0199')
      })
      await userEvent.click(screen.getByRole('button', { name: 'Ty Ashford from pharmacy.har' }))
      const mergedSheet = screen.getByRole('dialog')

      // Assert — the merged record's sheet takes no field, and says why
      expect(within(mergedSheet).queryByRole('checkbox')).toBeNull()
      expect(
        within(mergedSheet).getByText(
          'Your edit decides what is written for Tyra Banks. This record adds only its identifiers.'
        )
      ).toBeDefined()
      pressEscape(screen.getByRole<HTMLDialogElement>('dialog'))

      // Act — the edit removed, the record it is merged with takes its fields again
      const labSheet = await openSheetOf('Tyra Banks')
      await userEvent.click(within(labSheet).getByRole('button', { name: REMOVE_EDIT_LABEL }))
      await userEvent.click(
        within(screen.getByRole('dialog', { name: REMOVE_EDIT_QUESTION })).getByRole('button', {
          name: REMOVE_EDIT_LABEL,
        })
      )
      await userEvent.click(screen.getByRole('button', { name: EDIT_JSON_LABEL }))
      const restored = screen.getByLabelText<HTMLTextAreaElement>(RECORD_JSON_LABEL).value
      await userEvent.click(
        within(screen.getByRole('dialog', { name: EDIT_TITLE })).getByRole('button', {
          name: CANCEL_LABEL,
        })
      )

      // Assert
      expect(restored).toContain('555-0100')
      expect(restored).not.toContain('555-0199')

      // Act — typed again, and imported
      await editInOpenSheet((json) => json.replace('555-0100', '555-0199'))
      pressEscape(screen.getByRole<HTMLDialogElement>('dialog'))
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      const patients = writes().filter((write) => write.url.includes('/Patient/'))
      expect(
        patients.map(({ body }) => Schema.decodeUnknownSync(MergedPatientWire)(JSON.parse(body)))
      ).toMatchObject([
        {
          telecom: [{ value: '555-0199' }],
          identifier: [{ value: SERVER_A.patientId }, { value: SERVER_B.patientId }],
        },
      ])
    })

    it('asks before an edit of the new record removes the edit of one merged into it, over the editor, which keeps its text on Cancel', async () => {
      // Arrange — the pharmacy's Tyra merges into the lab's, and is edited
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY])
      await mergeIntoImported('Ty Ashford', /Tyra Banks/u)
      const mergedRow = rowOf(await findRowChoice('Ty Ashford'))
      await userEvent.click(within(mergedRow).getAllByRole('button')[0] ?? mergedRow)
      await editInOpenSheet((json) => json.replace('555-0100', '555-0111'))
      pressEscape(screen.getByRole<HTMLDialogElement>('dialog'))
      // The merged one's edit starts from the lab's, whose name it then has too
      const [newRow = mergedRow] = screen
        .getAllByRole('combobox', { name: 'On import: Tyra Banks' })
        .map(rowOf)
        .filter((row) => within(row).queryByText(/Edited/u) === null)
      await userEvent.click(within(newRow).getAllByRole('button')[0] ?? newRow)
      const confirmTitle = 'Remove your edits to 1 other record?'

      // Act
      await editInOpenSheet((json) => json.replace('555-0111', '555-0199'))
      await userEvent.click(
        within(screen.getByRole('dialog', { name: confirmTitle })).getByRole('button', {
          name: CANCEL_LABEL,
        })
      )
      const editor = screen.getByRole('dialog', { name: EDIT_TITLE })
      const textOnCancel =
        within(editor).getByLabelText<HTMLTextAreaElement>(RECORD_JSON_LABEL).value
      await userEvent.click(within(editor).getByRole('button', { name: KEEP_EDIT_LABEL }))
      await userEvent.click(
        within(screen.getByRole('dialog', { name: confirmTitle })).getByRole('button', {
          name: 'Keep edit and remove the others',
        })
      )
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: EDIT_TITLE })).toBeNull()
      })

      // Assert
      expect(textOnCancel).toContain('555-0199')
      expect(screen.getByRole('button', { name: REMOVE_EDIT_LABEL })).toBeDefined()
      expect(screen.queryByRole('dialog', { name: confirmTitle })).toBeNull()
    })

    it('offers a third record the one the second went into, with both files, found by the second’s name and identifier', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY, CLINIC])
      const beforeMerging = importedRecordsIn(await openPickerOf('T Banks-Ashford'))
      await userEvent.click(within(pickerDialog()).getByRole('button', { name: CANCEL_LABEL }))
      await mergeIntoImported('Ty Ashford', /Tyra Banks(?!-)/u)

      // Act
      const picker = await openPickerOf('T Banks-Ashford')
      const afterMerging = importedRecordsIn(picker)
      const search = within(picker).getByLabelText(SEARCH_LABEL)
      await userEvent.type(search, 'Ashford')
      await waitFor(() => {
        expect(within(picker).queryByText(SEARCHING_EXISTING_MESSAGE)).toBeNull()
      })
      const foundByName = importedRecordsIn(picker)
      await userEvent.clear(search)
      await userEvent.type(search, SERVER_B.patientId)
      const foundByIdentifier = importedRecordsIn(picker)
      await userEvent.clear(search)
      await userEvent.type(search, 'Okafor')

      // Assert
      const merged = `Tyra Banks1990-01-02 · female${SERVER_A.patientId}${SERVER_B.patientId}imported from lab.har and pharmacy.har`
      expect({ beforeMerging, afterMerging, foundByName, foundByIdentifier }).toEqual({
        beforeMerging: [
          `Tyra Banks1990-01-02 · female${SERVER_A.patientId}imported from lab.har`,
          `Ty Ashford1990-01-02${SERVER_B.patientId}imported from pharmacy.har`,
        ],
        afterMerging: [merged],
        foundByName: [merged],
        foundByIdentifier: [merged],
      })
      expect(await within(picker).findByText(noRecordsMatch('Okafor'))).toBeDefined()
      expect(within(picker).queryByRole('radio')).toBeNull()
    })

    it('blocks the import once the record merged into is not added, goes to the row to decide with the keyboard, and puts the merge back once that one is reset', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY])
      await mergeIntoImported('Ty Ashford', /Tyra Banks/u)
      const labTyra = await findRowChoice('Tyra Banks')
      const pharmacyTyra = await findRowChoice('Ty Ashford')

      // Act
      await userEvent.selectOptions(labTyra, DONT_ADD_LABEL)
      const whileNotAdded = {
        choice: selectedLabelOf(pharmacyTyra),
        options: [...pharmacyTyra.options].map((option) => option.textContent),
        saysWhy:
          within(rowOf(pharmacyTyra)).queryByText(
            /Was merged into Tyra Banks, which is no longer saved as new/u
          ) !== null,
        saysNoMatch: within(rowOf(pharmacyTyra)).queryByText(/no match/u) !== null,
        isImportDisabled: writeButton().disabled,
      }
      const goToRecord = screen.getByRole('button', { name: needsADecisionLabel(1) })
      goToRecord.focus()
      await userEvent.keyboard('{Enter}')

      // Assert
      expect(whileNotAdded).toEqual({
        choice: SELECT_PLACEHOLDER,
        options: [SELECT_PLACEHOLDER, SAVE_AS_NEW_LABEL, DONT_ADD_LABEL],
        saysWhy: true,
        saysNoMatch: false,
        isImportDisabled: true,
      })
      expect(document.activeElement).toBe(pharmacyTyra)
      expect(scrollIntoView.mock.contexts).toEqual([pharmacyTyra.closest('[id]')])

      // Act
      await userEvent.click(within(rowOf(labTyra)).getByRole('button', { name: 'Reset' }))

      // Assert
      expect(selectedLabelOf(pharmacyTyra)).toBe('Merge into Tyra Banks')
      expect(within(rowOf(pharmacyTyra)).queryByText(/no longer saved as new/u)).toBeNull()
      expect(writeButton().disabled).toBe(false)
    })

    it('lists the record merged in on the sheet of the one it went into, and follows it to its own, which names both files', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([LAB, PHARMACY])
      await mergeIntoImported('Ty Ashford', /Tyra Banks/u)
      const labTyra = await findRowChoice('Tyra Banks')

      // Act
      await userEvent.click(within(rowOf(labTyra)).getByRole('button', { name: /Tyra Banks/u }))
      const merged = within(screen.getByRole('dialog')).getByRole('region', {
        name: mergingRecordsHeading({ isInForce: true, records: 1 }),
      })
      await userEvent.click(
        within(merged).getByRole('button', { name: 'Ty Ashford from pharmacy.har' })
      )

      // Assert
      const sheet = screen.getByRole('dialog')
      expect(document.activeElement?.textContent).toBe('Ty Ashford')
      const mergeOption = within(sheet).getByRole<HTMLInputElement>('radio', {
        name: MERGE_INTO_IMPORTED_LABEL,
      })
      expect(mergeOption.checked).toBe(true)
      expect(within(sheet).getByText('Tyra Banks · imported from lab.har')).toBeDefined()

      // Act — taking the name, which overwrites, in its changed fields
      await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Take name' }))

      // Assert
      expect(within(sheet).getByText('Takes 2 of 2 fields from pharmacy.har.')).toBeDefined()
      expect(
        within(sheet).getByRole<HTMLInputElement>('checkbox', {
          name: 'Update with details from pharmacy.har · 2 of 2',
        }).checked
      ).toBe(true)
    })
  })

  describe('two imported records that may be one person', () => {
    const LAB = harOf(tyraBanksHar(SERVER_A, { gender: 'female' }), 'lab.har')
    const PHONE = [{ system: 'phone', value: '555-0100' }]
    const UNDATED_PHARMACY = harOf(
      tyraBanksHar(SERVER_B, { birthDate: undefined, telecom: PHONE }),
      'pharmacy.har'
    )
    const PHARMACY = harOf(tyraBanksHar(SERVER_B, { telecom: PHONE }), 'pharmacy.har')

    beforeEach(() => {
      currentRunAuthed = routingServer({})
    })

    /** The card of the pharmacy's Tyra, and its option to merge her into the lab's. */
    const pharmacyCard = async (): Promise<{
      readonly card: HTMLElement
      readonly intoLab: HTMLInputElement
    }> => {
      const card = await findManualInspectionRecordCard(
        'Select a Patient record for Tyra Banks from pharmacy.har'
      )
      return {
        card,
        intoLab: within(card).getByRole<HTMLInputElement>('radio', {
          name: MERGE_INTO_IMPORTED_LABEL,
        }),
      }
    }

    it('asks about one with no birth date, nothing selected, writes one Patient once she is merged, and asks nothing when both files are imported again', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles([LAB, UNDATED_PHARMACY])

      // Assert — the lab's Tyra offered with the file she is from and how well she matches
      const { card, intoLab } = await pharmacyCard()
      expect({
        cards: await openCardTitles(),
        meta: within(card).getByText(/^Not selected/u).textContent,
        isSelected: intoLab.checked,
        saysWhereFrom: card.textContent
          .replaceAll('\u00A0', ' ')
          .includes('Imported · lab.har · possible match'),
        importDisabled: writeButton().disabled,
      }).toEqual({
        cards: ['Select a Patient record for Tyra Banks from pharmacy.har'],
        meta: 'Not selected · 1 possible match · referenced by 2 records · same name',
        isSelected: false,
        saysWhereFrom: true,
        importDisabled: true,
      })

      // Act
      await userEvent.click(intoLab)
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert
      const written = writes().filter(isResourceWrite)
      const patients = written.filter((write) => write.url.includes('/Patient/'))
      expect(patients).toHaveLength(1)
      const patient = Schema.decodeUnknownSync(MergedPatientWire)(
        JSON.parse(patients[0]?.body ?? '')
      )
      expect(patient).toMatchObject({
        identifier: [
          { system: `${SERVER_A.baseUrl}/Patient`, value: SERVER_A.patientId },
          { system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId },
        ],
        birthDate: '1990-01-02',
        gender: 'female',
        telecom: PHONE,
      })
      expect(subjectsOf(written).map(({ reference }) => reference)).toEqual(
        Array.from({ length: 4 }, () => `Patient/${patient.id}`)
      )

      // Act
      await userEvent.click(screen.getByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      await readFiles([LAB, UNDATED_PHARMACY])

      // Assert
      expect(await screen.findByText(ALL_SAME_AS_EXISTING_SENTENCE)).toBeDefined()
    })

    it('asks about one of the same name and birth date with nothing selected, so Import waits', async () => {
      // Arrange
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles([LAB, PHARMACY])

      // Assert
      const { card, intoLab } = await pharmacyCard()
      expect({
        meta: within(card).getByText(/^Not selected/u).textContent,
        isSelected: intoLab.checked,
        importDisabled: writeButton().disabled,
      }).toEqual({
        meta: 'Not selected · 1 possible match · referenced by 2 records · same name, birthDate',
        isSelected: false,
        importDisabled: true,
      })
    })
  })

  describe('Settings', () => {
    it('reads a DICOM study again when its time zone changes, Import waiting while it does, keeping the field, its focus and the capture’s choices, and writes the plan read again', async () => {
      // Arrange — a capture and a study, Tyra Banks set to Don't add
      currentRunAuthed = routingServer({})
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([harOf(tyraBanksHar(SERVER_A), 'a.har'), dicomFile('I1.dcm', STUDY_AT_NOON)])
      const tyra = await findRowChoice('Tyra Banks')
      await userEvent.selectOptions(tyra, DONT_ADD_LABEL)
      const study = screen.getByRole('region', { name: 'DICOM image I1.dcm' })
      const zoneInput = await openZoneField(study)
      let releaseReadAgain = (): void => {}
      const readAgainHeld = new Promise<void>((resolve) => {
        releaseReadAgain = resolve
      })
      planRunner = (effect, options) => readAgainHeld.then(() => currentRunAuthed(effect, options))

      // Act
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)

      // Assert — the plan read before stays, Import waits, the field keeps its focus
      expect(statusLine()).toBe(READING_AGAIN_MESSAGE)
      expect(writeButton().disabled).toBe(true)
      expect(document.activeElement).toBe(zoneInput)
      expect(settingsSummaryOf(study)).toBe(`${SETTINGS_LABEL}${CHATHAM}`)

      // Act
      releaseReadAgain()

      // Assert — the plan read again is up under the same field, still focused,
      // and the capture's row keeps its element and its Don't add
      await waitFor(() => {
        expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
      })
      expect(within(study).getByLabelText('Equipment time zone')).toBe(zoneInput)
      expect(document.activeElement).toBe(zoneInput)
      expect(zoneInput.value).toBe(CHATHAM)
      expect(await findRowChoice('Tyra Banks')).toBe(tyra)
      expect([rowTextOf(tyra)[0], selectedLabelOf(tyra)]).toEqual([
        `Tyra Banks${CHANGED_CHIP}`,
        DONT_ADD_LABEL,
      ])
      expect(writeButton().disabled).toBe(false)

      // Act
      planRunner = currentRunAuthed
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the study started at noon on Chatham's clock, and Tyra is not written
      expect(writtenStudies().map(({ started }) => started)).toEqual([STARTED_AT_NOON_IN_CHATHAM])
      expect(resourceWrites('Patient').map(({ identifier }) => identifier[0]?.value)).toEqual([
        'P001',
      ])
    })

    it('keeps a choice made while the files are read again', async () => {
      // Arrange — a capture and a study, the study's read again held
      currentRunAuthed = routingServer({})
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([harOf(tyraBanksHar(SERVER_A), 'a.har'), dicomFile('I1.dcm', STUDY_AT_NOON)])
      const tyra = await findRowChoice('Tyra Banks')
      const zoneInput = await openZoneField(
        screen.getByRole('region', { name: 'DICOM image I1.dcm' })
      )
      let releaseReadAgain = (): void => {}
      const readAgainHeld = new Promise<void>((resolve) => {
        releaseReadAgain = resolve
      })
      planRunner = (effect, options) => readAgainHeld.then(() => currentRunAuthed(effect, options))
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)

      // Act — Don't add Tyra Banks while the study is read again, then let it land
      await userEvent.selectOptions(tyra, DONT_ADD_LABEL)
      releaseReadAgain()
      await waitFor(() => {
        expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
      })

      // Assert
      expect([rowTextOf(tyra)[0], selectedLabelOf(tyra)]).toEqual([
        `Tyra Banks${CHANGED_CHIP}`,
        DONT_ADD_LABEL,
      ])
    })

    it('drops a field a merge took once it no longer differs from the existing record', async () => {
      // Arrange — the study imported once on Chatham's clock, then stored
      // twice, so it needs a decision when it is picked again
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(dicomFile('I1.dcm', STUDY_AT_NOON))
      await setTimeZone('DICOM image I1.dcm', CHATHAM)
      await userEvent.click(await findWriteButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })
      const written = writes()
        .filter(({ method }) => method === 'PUT')
        .map(({ body }): unknown => JSON.parse(body))
      const [writtenStudy] = writtenStudies()
      currentRunAuthed = routingServer({
        stored: [...written, { ...writtenStudy?.wire, id: 'study-copy' }],
      })
      await userEvent.click(screen.getByRole('button', { name: IMPORT_MORE_FILES_LABEL }))
      await readFiles(dicomFile('I1.dcm', STUDY_AT_NOON))
      const card = await screen.findByRole('region', { name: /^Select an ImagingStudy record/u })
      const summary = screen.getByRole('region', { name: SUMMARY_LABEL })

      // Act — use the first stored study, read the study on Chatham's clock
      // as before, then on another clock, and take its start
      const [firstStored] = within(card).getAllByRole<HTMLInputElement>('radio', {
        name: USE_EXISTING_LABEL,
      })
      await userEvent.click(firstStored ?? document.body)
      await setTimeZone('DICOM image I1.dcm', CHATHAM)
      await setTimeZone('DICOM image I1.dcm', OTHER_ZONE)
      await userEvent.click(
        within(card).getByRole('checkbox', { name: /^Update with import details/u })
      )

      // Assert
      expect(countsIn(summary)['Updated']).toEqual(['1'])

      // Act — back on Chatham's clock, where the start is the stored one's
      await setTimeZone('DICOM image I1.dcm', CHATHAM)

      // Assert — the merge takes nothing: a link, written as nothing
      expect(firstStored?.checked).toBe(true)
      expect(
        within(card).queryByRole('checkbox', { name: /^Update with import details/u })
      ).toBeNull()
      expect(countsIn(summary)['Updated']).toEqual(['0'])
    })

    it('sets the time zone of the one DICOM study whose Settings change it, the other study keeping its own', async () => {
      // Arrange — two studies
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles([
        dicomFile('I1.dcm', STUDY_AT_NOON),
        dicomFile('J1.dcm', { ...STUDY_AT_NOON, StudyInstanceUID: '1.2.3.4.6' }),
      ])
      const first = await screen.findByRole('region', { name: 'DICOM image I1.dcm' })
      const second = screen.getByRole('region', { name: 'DICOM image J1.dcm' })
      const firstZone = await openZoneField(first)
      const secondZone = await openZoneField(second)
      const secondBefore = { summary: settingsSummaryOf(second), zone: secondZone.value }

      // Act
      await setTimeZone('DICOM image I1.dcm', CHATHAM)

      // Assert — the first section says it, the second keeps its own, the first keeps its focus
      expect({
        first: settingsSummaryOf(first),
        second: { summary: settingsSummaryOf(second), zone: secondZone.value },
      }).toEqual({ first: `${SETTINGS_LABEL}${CHATHAM}`, second: secondBefore })
      expect(secondBefore.zone).not.toBe(CHATHAM)
      expect(within(second).getByLabelText('Equipment time zone')).toBe(secondZone)
      expect(within(first).getByLabelText('Equipment time zone')).toBe(firstZone)
      expect(document.activeElement).toBe(firstZone)
    })

    it('keeps the plan and says once, above the write bar, that the records could not be matched when the search of the read again fails', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(dicomFile('I1.dcm', STUDY_AT_NOON))
      const study = await screen.findByRole('region', { name: 'DICOM image I1.dcm' })
      const zoneInput = await openZoneField(study)
      planRunner = routingServer({ failSearches: true })

      // Act
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)

      // Assert — one notice, above Import and not in the Settings, the field
      // as typed and focused, Import back
      const notice = await screen.findByRole('alert')
      expect(notice.textContent).toBe(`⚠Error: ${STUDY_NOT_MATCHED_AGAIN} ${TRY_AGAIN_LABEL}`)
      expect(screen.getAllByRole('alert')).toEqual([notice])
      expect(study.contains(notice)).toBe(false)
      expect(notice.compareDocumentPosition(writeButton())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect([zoneInput.value, document.activeElement]).toEqual([CHATHAM, zoneInput])
      expect(writeButton().disabled).toBe(false)

      // Act
      planRunner = currentRunAuthed
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the plan read before is written
      expect(writtenStudies().map(({ started }) => started)).not.toContain(
        STARTED_AT_NOON_IN_CHATHAM
      )
      expect(writtenStudies()).toHaveLength(1)
    })

    it('says that the files could not be read again when the read of the read again is rejected, and reads again with Try again', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(dicomFile('I1.dcm', STUDY_AT_NOON))
      const zoneInput = await openZoneField(
        await screen.findByRole('region', { name: 'DICOM image I1.dcm' })
      )
      planRunner = () => Promise.reject(new Error('The runner is gone'))

      // Act
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)

      // Assert
      const notice = await screen.findByRole('alert')
      expect(notice.textContent).toBe(`⚠Error: ${STUDY_NOT_READ_AGAIN} ${TRY_AGAIN_LABEL}`)

      // Act
      planRunner = currentRunAuthed
      screen.getByRole('button', { name: TRY_AGAIN_LABEL }).focus()
      await userEvent.keyboard('{Enter}')
      const focusedWhileReading = document.activeElement?.textContent

      // Assert — the notice gone, focus on its section's heading
      await waitFor(() => {
        expect(screen.queryByRole('alert')).toBeNull()
      })
      expect({ focusedWhileReading, focused: document.activeElement?.textContent }).toEqual({
        focusedWhileReading: IMPORT_THESE_RECORDS_HEADING,
        focused: IMPORT_THESE_RECORDS_HEADING,
      })
    })

    it('still says why the settings were not applied after a write fails, and reads again with Try again, writing the plan read again', async () => {
      // Arrange — a read again that fails, then a write the server refuses
      currentRunAuthed = routingServer({})
      let planRunner: RunAuthed = currentRunAuthed
      currentRunPlan = (effect, options) => planRunner(effect, options)
      render(<ImporterScreen />, { wrapper: withQueryClient })
      await readFiles(dicomFile('I1.dcm', STUDY_AT_NOON))
      const zoneInput = await openZoneField(
        await screen.findByRole('region', { name: 'DICOM image I1.dcm' })
      )
      planRunner = routingServer({ failSearches: true })
      await userEvent.clear(zoneInput)
      await userEvent.type(zoneInput, `${CHATHAM}{Enter}`)
      await screen.findByText(STUDY_NOT_MATCHED_AGAIN)
      planRunner = routingServer({ failWrite: () => true })

      // Act
      await userEvent.click(writeButton())

      // Assert — the refusal said, and the read again's failure as before
      expect(await screen.findByText(REFUSED_MESSAGE)).toBeDefined()
      expect(screen.getByText(STUDY_NOT_MATCHED_AGAIN)).toBeDefined()

      // Act
      planRunner = currentRunAuthed
      await userEvent.click(screen.getByRole('button', { name: TRY_AGAIN_LABEL }))
      await waitFor(() => {
        expect(screen.queryByText(STUDY_NOT_MATCHED_AGAIN)).toBeNull()
      })
      await userEvent.click(writeButton())
      await screen.findByRole('heading', { name: COMPLETE_HEADING })

      // Assert — the plan read again is written
      expect(writtenStudies().map(({ started }) => started)).toEqual([STARTED_AT_NOON_IN_CHATHAM])
    })

    it('folds a study’s routine notes at the end of its section, after its Settings, and shows no Settings for a capture', async () => {
      // Arrange
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles([
        harFile('a.har'),
        dicomFile('I1.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I1' }),
        dicomFile('I2.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I2' }),
      ])
      const study = await screen.findByRole('region', { name: 'DICOM image I1.dcm, I2.dcm' })
      const fold = within(study).getByRole('button', { name: new RegExp(routineNotesLine(2), 'u') })
      const folded = within(study).queryByText('I1.dcm: series 1, instance I1.')
      await userEvent.click(fold)
      const notes = within(study).getByText('I1.dcm: series 1, instance I1.').closest('ul')

      // Assert
      expect({
        folded,
        unfolded: [...(notes?.children ?? [])].map((note) => note.textContent),
        afterSettings:
          within(study).getByText(SETTINGS_LABEL).compareDocumentPosition(fold) ===
          Node.DOCUMENT_POSITION_FOLLOWING,
      }).toEqual({
        folded: null,
        unfolded: ['I1.dcm: series 1, instance I1.', 'I2.dcm: series 1, instance I2.'],
        afterSettings: true,
      })
      const capture = screen.getByRole('region', { name: 'HAR archive a.har' })
      expect(within(capture).queryByText(SETTINGS_LABEL)).toBeNull()
    })
  })

  describe('Action-required notes', () => {
    it('says the note two studies keying one ImagingStudy share as one warning above the write bar, its file sets listed apart under it, not in either section, and leaves Import enabled', async () => {
      // Arrange — one StudyInstanceUID under two PatientIDs: two file sets keying one ImagingStudy
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles([
        dicomFile('P1.dcm', { ...STUDY_AT_NOON, PatientID: 'P001', SOPInstanceUID: 'I1' }),
        dicomFile('P2.dcm', {
          ...STUDY_AT_NOON,
          PatientName: { family: 'Roe', given: 'Jane', text: 'Roe Jane' },
          PatientID: 'P002',
          SOPInstanceUID: 'I2',
        }),
      ])
      const firstStudy = await screen.findByRole('region', { name: 'DICOM image P1.dcm' })
      const noteText = sharedStudyNote('1.2.3.4.5').text

      // Assert
      const warnings = warningsShown()
      expect({
        warnings: warnings.map(warningLinesOf),
        aboveWriteBar: warnings.map(
          (warning) =>
            warning.compareDocumentPosition(writeButton()) === Node.DOCUMENT_POSITION_FOLLOWING
        ),
        inSection: within(firstStudy).queryByText(noteText, { exact: false }),
        importDisabled: writeButton().disabled,
      }).toEqual({
        warnings: [
          {
            message: `Warning: ${noteText}`,
            fileSets: ['DICOM image P1.dcm', 'DICOM image P2.dcm'],
          },
        ],
        aboveWriteBar: [true],
        inSection: null,
        importDisabled: false,
      })
    })

    it('says two studies each shared by two file sets as two warnings, each naming its own study and file sets', async () => {
      // Arrange — two StudyInstanceUIDs, each under two PatientIDs
      currentRunAuthed = routingServer({})
      render(<ImporterScreen />, { wrapper: withQueryClient })

      // Act
      await readFiles([
        dicomFile('P1.dcm', { ...STUDY_AT_NOON, PatientID: 'P001', SOPInstanceUID: 'I1' }),
        dicomFile('P2.dcm', { ...STUDY_AT_NOON, PatientID: 'P002', SOPInstanceUID: 'I2' }),
        dicomFile('P3.dcm', {
          ...STUDY_AT_NOON,
          StudyInstanceUID: '9.9.9',
          PatientID: 'P003',
          SOPInstanceUID: 'I3',
        }),
        dicomFile('P4.dcm', {
          ...STUDY_AT_NOON,
          StudyInstanceUID: '9.9.9',
          PatientID: 'P004',
          SOPInstanceUID: 'I4',
        }),
      ])
      await screen.findByRole('region', { name: 'DICOM image P4.dcm' })

      // Assert
      expect(warningsShown().map(warningLinesOf)).toEqual([
        {
          message: `Warning: ${sharedStudyNote('1.2.3.4.5').text}`,
          fileSets: ['DICOM image P1.dcm', 'DICOM image P2.dcm'],
        },
        {
          message: `Warning: ${sharedStudyNote('9.9.9').text}`,
          fileSets: ['DICOM image P3.dcm', 'DICOM image P4.dcm'],
        },
      ])
    })
  })
})

// Helpers

/** The warning notices the page shows, in page order. */
const warningsShown = (): readonly HTMLElement[] =>
  screen
    .queryAllByRole('status')
    .filter((status) => status.querySelector('.sr-only')?.textContent === 'Warning: ')

/** A warning's message, and each line of its list of file sets, as each reads on its own. */
const warningLinesOf = (
  warning: HTMLElement
): { readonly message: string | undefined; readonly fileSets: readonly string[] } => ({
  message: warning.querySelector('p')?.textContent,
  fileSets: within(warning)
    .getAllByRole('listitem')
    .map((fileSet) => fileSet.textContent),
})

/** The study's tags a DICOM file of the canonical study states: begun on 2 January 2026 at noon by its equipment's clock. */
const STUDY_AT_NOON = {
  SeriesInstanceUID: 'S1',
  SeriesNumber: 1,
  SOPInstanceUID: 'I1',
  StudyDate: '20260102',
  StudyTime: '120000',
}

/** What the page says when the DICOM study was read again under new settings and its records could not be matched against the server. */
const STUDY_NOT_MATCHED_AGAIN = settingsNotAppliedMessage(
  [{ formatTitle: 'DICOM image', fileNames: 'I1.dcm' }],
  Option.some(PlanningFailure.MatchingFailed())
)

/** What the page says when the DICOM study could not be read again under new settings. */
const STUDY_NOT_READ_AGAIN = settingsNotAppliedMessage(
  [{ formatTitle: 'DICOM image', fileNames: 'I1.dcm' }],
  Option.some(PlanningFailure.FilesNotRead())
)

/** A time zone 13:45 ahead of UTC in January. */
const CHATHAM = 'Pacific/Chatham'

/** A time zone other than {@link CHATHAM}: any but it does. */
const OTHER_ZONE = 'America/Toronto'

/** When the study begun at noon by a clock set to {@link CHATHAM} began. */
const STARTED_AT_NOON_IN_CHATHAM = '2026-01-01T22:15:00.000Z'

/** Just enough of a written `ImagingStudy` to read when it started. */
const StartedWire = Schema.Struct({ started: Schema.optional(Schema.String) })

/** Each written `ImagingStudy`, its wire beside when it started. */
const writtenStudies = (): readonly {
  readonly wire: object
  readonly started: string | undefined
}[] =>
  writes()
    .filter((write) => write.url.includes('/ImagingStudy/'))
    .map((write) => {
      const wire = Schema.decodeUnknownSync(Schema.Object)(JSON.parse(write.body))
      return { wire, started: Schema.decodeUnknownSync(StartedWire)(wire).started }
    })

/** The text of the summary of `section`'s Settings: "Settings" and what they say. */
const settingsSummaryOf = (section: HTMLElement): string | null =>
  within(section).getByText(SETTINGS_LABEL).closest('summary')?.textContent ?? null

/** `section`'s Settings opened, and its equipment time zone field. */
const openZoneField = async (section: HTMLElement): Promise<HTMLInputElement> => {
  const details = within(section).getByText(SETTINGS_LABEL).closest('details')
  if (details === null) throw new Error('Settings are a details element')
  if (!details.open) await userEvent.click(within(section).getByText(SETTINGS_LABEL))
  expect(details.open).toBe(true)
  return within(section).getByLabelText<HTMLInputElement>('Equipment time zone')
}

/** The time zone of the section named `sectionName` set to `timeZone`, once the plan read again under it is up. */
const setTimeZone = async (sectionName: string, timeZone: string): Promise<void> => {
  const zoneInput = await openZoneField(await screen.findByRole('region', { name: sectionName }))
  await userEvent.clear(zoneInput)
  await userEvent.type(zoneInput, `${timeZone}{Enter}`)
  await waitFor(() => {
    expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
  })
}

/** Just enough of a written `ImagingStudy` to assert its counts and instance links. */
const ImagingStudyWire = Schema.Struct({
  numberOfSeries: Schema.Number,
  numberOfInstances: Schema.Number,
  series: Schema.Array(
    Schema.Struct({
      instance: Schema.Array(
        Schema.Struct({
          extension: Schema.optionalWith(
            Schema.Array(Schema.Struct({ valueString: Schema.optional(Schema.String) })),
            { default: () => [] }
          ),
        })
      ),
    })
  ),
})

/**
 * Chooses `files` through the OS picker with nothing else staged, and sends
 * them with Continue, once every one of them is staged.
 */
const readFiles = async (files: File | readonly File[]): Promise<void> => {
  const chosen = files instanceof File ? [files] : [...files]
  await userEvent.upload(screen.getByLabelText('Import file'), chosen)
  await userEvent.click(await screen.findByRole('button', { name: continueLabel(chosen.length) }))
}

/** A recognized-HAR `File`, for the OS-picker (`upload`) path. */
const harFile = (name: string): File =>
  new File([RECOGNIZED_HAR], name, { type: 'application/json' })

/** `har` as a `File` named `name`, for the OS-picker (`upload`) path. */
const harOf = (har: string, name: string): File =>
  new File([har], name, { type: 'application/json' })

/** A stored Tyra Banks, born 1990-01-02, under `id`, last updated at `lastUpdated`. */
const namesake = (id: string, lastUpdated: string): Record<string, unknown> => ({
  resourceType: 'Patient',
  id,
  meta: { lastUpdated },
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
})

/** A stored Tyra Banks, born 1990-01-02, under her identifier off server B. */
const storedTyraOffB: Record<string, unknown> = {
  resourceType: 'Patient',
  id: 's-b',
  meta: { lastUpdated: '2026-06-02T14:00:00Z' },
  identifier: [{ system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId }],
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
  telecom: [{ system: 'phone', value: '555-0100' }],
}

/** A result number two laboratories can each give. */
const SHARED_RESULT_NUMBER = { system: 'https://lab.example/number', value: '9534360' }

/** A chart number two clinics can each give. */
const SHARED_CHART_NUMBER = { system: 'https://clinic.example/chart', value: 'P001' }

/** A stored stranger, born 1950-06-07, whose chart number is {@link SHARED_CHART_NUMBER}. */
const stranger: Record<string, unknown> = {
  resourceType: 'Patient',
  id: 's-stranger',
  identifier: [SHARED_CHART_NUMBER],
  name: [{ family: 'Doe', given: ['John'] }],
  birthDate: '1950-06-07',
}

/** The stranger's stored result, whose number is {@link SHARED_RESULT_NUMBER}. */
const strangersResult: Record<string, unknown> = {
  resourceType: 'Observation',
  id: 's-result',
  identifier: [SHARED_RESULT_NUMBER],
  status: 'final',
  code: { text: 'Weight' },
  subject: { reference: 'Patient/s-stranger' },
}

/** Tyra's stored result off server B, whose number is {@link SHARED_RESULT_NUMBER}. */
const tyrasResultOffB: Record<string, unknown> = {
  resourceType: 'Observation',
  id: 's-result-b',
  identifier: [{ system: `${SERVER_B.baseUrl}/Observation`, value: 'obs-1' }, SHARED_RESULT_NUMBER],
  status: 'final',
  code: { text: 'Weight' },
  subject: {
    reference: 'Patient/s-b',
    type: 'Patient',
    identifier: { system: `${SERVER_B.baseUrl}/Patient`, value: SERVER_B.patientId },
  },
}

/** A stored Kenneth Okafor, born 1979-03-30, whose clinic number is 1990. */
const okafor: Record<string, unknown> = {
  resourceType: 'Patient',
  id: 's-okafor',
  identifier: [{ system: 'https://clinic.example/mrn', value: '1990' }],
  name: [{ family: 'Okafor', given: ['Kenneth'] }],
  birthDate: '1979-03-30',
}

/** What a merged Patient is checked by: its identity, its gender and its contact points. */
const MergedPatientWire = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.String,
  identifier: Schema.Array(Schema.Struct({ system: Schema.String, value: Schema.String })),
  name: Schema.Array(Schema.Struct({ family: Schema.String, given: Schema.Array(Schema.String) })),
  birthDate: Schema.String,
  gender: Schema.String,
  telecom: Schema.Array(Schema.Struct({ system: Schema.String, value: Schema.String })),
})

/**
 * Escape in an open modal dialog as a browser handles it: a cancelable
 * `cancel` event, then, unless a handler prevented it, the dialog closes.
 */
const pressEscape = (dialog: HTMLDialogElement): void => {
  act(() => {
    if (fireEvent(dialog, new Event('cancel', { cancelable: true }))) dialog.close()
  })
}

/** A stored Tyra Ashford, born 1961-05-04: no search for Tyra Banks finds her. */
const ashford: Record<string, unknown> = {
  resourceType: 'Patient',
  id: 's-ashford',
  name: [{ family: 'Ashford', given: ['Tyra'] }],
  birthDate: '1961-05-04',
}

/** The link of the row whose choice is `choice` that opens the existing-record picker, named `name`. */
const pickerLink = (choice: HTMLElement, name: string): HTMLElement =>
  within(rowOf(choice)).getByRole('button', { name })

/** The existing-record picker, open. */
const pickerDialog = (): HTMLDialogElement =>
  screen.getByRole<HTMLDialogElement>('dialog', { name: OTHER_RECORDS_TITLE })

/** The choice of the row of Decided automatically titled `title`, once the plan is up. */
const findRowChoice = (title: string): Promise<HTMLSelectElement> =>
  screen.findByRole<HTMLSelectElement>('combobox', { name: onImportLabel(title) })

/** The group of Decided automatically of `resourceType`: its heading's nearest ancestor holding its rows. */
const groupOf = (resourceType: string): HTMLElement => {
  let group: HTMLElement | null = screen.getByRole('heading', {
    name: new RegExp(`^${resourceType} ·`, 'u'),
  })
  while (group !== null && group.querySelector('ul') === null) group = group.parentElement
  if (group === null) throw new Error(`A ${resourceType} group holds its rows in a list`)
  return group
}

/** The list item of the row `choice` is the choice of. */
const rowOf = (choice: HTMLElement): HTMLElement => {
  const row = choice.closest('li')
  if (row === null) throw new Error('A row’s choice sits in a list item')
  return row
}

/**
 * The three lines of the row `choice` is the choice of, which open its record's sheet: title (with its chips), detail, reason.
 * They sit together in the button's first span, before its chevron.
 */
const rowTextOf = (choice: HTMLElement): readonly (string | null)[] =>
  [...(rowOf(choice).querySelector('div > button > span')?.children ?? [])].map(
    (line) => line.textContent
  )

/** Pick `item` off the menu of the group of `resourceType`, within `group`. */
const chooseFromGroupMenu = async (
  group: HTMLElement,
  resourceType: string,
  item: string
): Promise<void> => {
  await userEvent.click(within(group).getByRole('button', { name: setEveryLabel(resourceType) }))
  await userEvent.click(within(group).getByRole('menuitem', { name: item }))
}

/** The JSON of the open sheet's record edited by `change` in its editor, and the edit kept. */
const editInOpenSheet = async (change: (json: string) => string): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: EDIT_JSON_LABEL }))
  const editor = screen.getByRole('dialog', { name: EDIT_TITLE })
  const text = within(editor).getByLabelText<HTMLTextAreaElement>(RECORD_JSON_LABEL)
  const edited = change(text.value)
  await userEvent.clear(text)
  await userEvent.click(text)
  await userEvent.paste(edited)
  await userEvent.click(within(editor).getByRole('button', { name: KEEP_EDIT_LABEL }))
}

/** The Needs a decision card titled `title`, once the plan is up. */
const findManualInspectionRecordCard = (title: string): Promise<HTMLElement> =>
  screen.findByRole('region', { name: title })

/** The title of every card under Needs a decision, once the plan is up. */
const openCardTitles = async (): Promise<readonly string[]> => {
  await screen.findByRole('region', { name: SUMMARY_LABEL })
  return screen
    .getAllByRole('region', { name: /^Select an? /u })
    .map((card) => within(card).getByRole('heading').textContent)
}

/** Just enough of a written resource to read its `subject`. */
const SubjectWire = Schema.Struct({
  subject: Schema.Struct({
    reference: Schema.optional(Schema.String),
    display: Schema.optional(Schema.String),
    type: Schema.optional(Schema.String),
    identifier: Schema.optional(Schema.Struct({ system: Schema.String, value: Schema.String })),
  }),
})

/** The `subject` of each written Observation of `written`, in order. */
const subjectsOf = (
  written: readonly RecordedRequest[]
): readonly (typeof SubjectWire.Type)['subject'][] =>
  written
    .filter((write) => write.url.includes('/Observation/'))
    .map((write) => Schema.decodeUnknownSync(SubjectWire)(JSON.parse(write.body)).subject)

/**
 * The `subject` an Observation of Tyra Banks's capture off `server` is
 * written with once it lands on `reference`: her name, the identifier the
 * capture names her by, and the literal reference.
 */
const subjectNaming = (
  server: CapturedServer,
  reference: string
): (typeof SubjectWire.Type)['subject'] => ({
  reference,
  display: 'Tyra Banks',
  type: 'Patient',
  identifier: { system: `${server.baseUrl}/Patient`, value: server.patientId },
})

/** The stored resources of `resourceType` written so far, each its id and identifiers. */
const resourceWrites = (resourceType: string): readonly ReturnType<typeof writtenResourceOf>[] =>
  writes()
    .filter((write) => write.url.includes(`/${resourceType}/`))
    .map((write) => writtenResourceOf(JSON.parse(write.body)))

/** The summary card's counts: each label beside the texts under it, the number first. */
const countsIn = (summary: HTMLElement): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    within(summary)
      .getAllByRole('term')
      .map((term) => [
        term.textContent,
        [...(term.parentElement?.querySelectorAll('dd') ?? [])].map((dd) => dd.textContent),
      ])
  )

/** The summary card's file lines, each its title and its line. */
const fileLinesIn = (summary: HTMLElement): readonly (readonly string[])[] =>
  within(summary)
    .getAllByRole('listitem')
    .map((item) => [...item.children].map((child) => child.textContent))

/** The names of the files staged from this device, by their Remove buttons. */
const stagedFileNames = (): readonly string[] =>
  screen
    .getAllByRole('button', { name: /^Remove / })
    .map((remove) => remove.getAttribute('aria-label')?.replace(/^Remove /, '') ?? '')

/** The write bar's text beside Import: what the write holds, or that the files are read again; or the sentence in its place. */
const statusLine = (): string | null =>
  within(screen.getByRole('region', { name: IMPORT_PLAN_LABEL })).getByRole('status').textContent

/** The Import button, once the plan is up. */
const findWriteButton = (): Promise<HTMLButtonElement> =>
  screen.findByRole<HTMLButtonElement>('button', { name: 'Import' })

/** Confirms the stored Patient the page's one Patient card offers. */
const chooseStoredPatient = async (): Promise<void> => {
  const card = await screen.findByRole('region', { name: /^Select a Patient /u })
  await userEvent.click(within(card).getByRole('radio', { name: USE_EXISTING_LABEL }))
}

/** The Import button. */
const writeButton = (): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Import' })

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
