import { HttpClient, HttpClientResponse, type HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  decodeFhirBaseUrl,
  type RunSmart,
  SmartConnection,
  smartRuntimeFor,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect, Layer, Option, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  REFERENTS_HEADING,
  SEARCH_AGAIN_LABEL,
  SEARCH_ERROR_MESSAGE,
} from './identity/referent-text.ts'
import { CHECKING_SERVER_MESSAGE, ImporterScreen } from './importer-screen.tsx'
import { formatRegistry } from './registry.ts'
import {
  BACK_TO_REVIEW_LABEL,
  FAILED_HEADING,
  SKIPPED_HEADING,
  UNANSWERED_HEADING,
} from './results/import-results.tsx'
import {
  dicomFile,
  ID_LESS_OBSERVATIONS_HAR,
  NAMED_NO_SUBJECT_HAR,
  NAMED_PATIENT_HAR,
  NO_SUBJECT_HAR,
  RECOGNIZED_HAR,
  storedSourceFile,
  type StoredSourceFile,
} from './screen-fixtures.ts'

/**
 * The whole preview-then-confirm flow, driven end-to-end over the real
 * screen → hooks → FHIR-client → `HttpClient` path with a recording stub
 * transport. Only the runner seams (`useRunAuthed`, `useRunSmart`) are
 * replaced — the `documents-panel.test.tsx` pattern — so every request the flow
 * issues lands in one ordered log the tests read.
 *
 * The load-bearing assertions are the opt-in seam itself:
 *
 * - **the preview issues no writes** — reaching a preview touches the server only
 *   for the source list; the source-file source file and every resource write appear
 *   only after an explicit confirm;
 * - **the source-file source file is a reviewed resource** — a local pick shows it in
 *   its own "Source file" section, and it is written in the *same* batch as the
 *   resources it stamps (its entry first in the bundle), each resource body
 *   carrying `meta.source` naming that source file (a server-sourced HAR shows no
 *   source file section, uploads nothing, and links to the document it was fetched
 *   from);
 * - **skipping the source file keeps `meta.source`** — unticking the "Source file"
 *   row writes no `DocumentReference`, and the resources still name it (the
 *   format stamped them at decode; the id is deterministic in the file, so a
 *   later upload of the same file resolves the link);
 * - **the batch is one transaction** — a rejected entry refuses the whole
 *   submission, nothing lands, and the results say so under the one cause;
 *   and **cancel discards with no writes**.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunAuthed => currentRunAuthed }
})

vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4Smart>()
  return { ...actual, useRunSmart: (): RunSmart => currentRunAuthed }
})

let currentRunAuthed: RunSmart
let recorded: RecordedRequest[]
let queryClient: QueryClient

/**
 * jsdom's `TextEncoder` hands back a `Uint8Array` from a realm the source file codec's
 * `Uint8ArrayFromSelf` schema rejects on `instanceof` — a purely jsdom artifact,
 * since a browser has one realm and a real capture's bytes always satisfy the
 * check. Re-wrapping the encoder's output through the ambient `Uint8Array` (the
 * one the schema is checked against, per `upload-har.test`) reproduces the
 * single-realm behaviour the confirm step's local-upload encode has in a browser.
 */
const AmbientTextEncoder = globalThis.TextEncoder
class RealmSafeTextEncoder extends AmbientTextEncoder {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(super.encode(input))
  }
}

// jsdom doesn't implement the native <dialog> element that `react-tundraish`'s
// Dialog reaches for. Patch the two methods per-test and restore the original
// descriptors after so the patches don't leak across files.
const originalShowModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'showModal'
)
const originalCloseDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'close'
)
const restoreDialogMethod = (
  key: 'showModal' | 'close',
  descriptor: PropertyDescriptor | undefined
): void => {
  if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
}

beforeEach(() => {
  recorded = []
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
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
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  restoreDialogMethod('showModal', originalShowModalDescriptor)
  restoreDialogMethod('close', originalCloseDescriptor)
})

describe('ImporterScreen', () => {
  it('issues zero writes to reach a preview, and only writes after an explicit confirm', async () => {
    // Arrange — an empty server list; the HAR is picked from a local file
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick a recognized HAR through the OS picker
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))

    // Assert — the preview is up, and NOT ONE write went out to reach it
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })
    // The preview blocked on the server diff: badges are already resolved the
    // instant it paints (all four probes 404 → New), never popping in later.
    expect(screen.getAllByText('New').length).toBeGreaterThan(0)
    expect(writes()).toHaveLength(0)
    // The two recognized responses are named in the interactive review (per URL).
    expect(screen.getByText(/\/Patient\/pat-7/)).toBeDefined()
    expect(screen.getByText(/\/Observation\?/)).toBeDefined()
    // The source file is its own reviewable section, above the extracted rows.
    expect(screen.getByRole('checkbox', { name: 'Include all in Source file' })).toBeDefined()

    // Act — confirm (one Patient + two Observations + the source-file source file)
    await userEvent.click(screen.getByRole('button', { name: /Import 4 resources/ }))

    // Assert — writes appear only now
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })
    expect(writes().length).toBeGreaterThan(0)
    // The results name only the formats that claimed a file. The batch has one
    // HAR and nothing else, so the "nothing to import" section must be absent
    // entirely — a confirm that planned a write per *registered* format instead
    // reported one titleless skipped row per unused format.
    expect(screen.queryByRole('heading', { name: SKIPPED_HEADING })).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/Wrote 4 of 4 resources/)
  })

  it('writes the source-file source file in the same batch, first, and stamps every resource with it', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick locally, then confirm
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })
    await userEvent.click(screen.getByRole('button', { name: /Import 4 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — one HAR-source file write, its entry first in the batch (the "Source
    // file" section is prepended), ahead of the first resource write
    const sourceFileCreate = writes().findIndex((write) =>
      write.url.includes('/DocumentReference/')
    )
    const firstResource = writes().findIndex((write) => isResourceWrite(write))
    expect(sourceFileCreate).toBeGreaterThanOrEqual(0)
    expect(firstResource).toBeGreaterThan(sourceFileCreate)

    // …and every resource write points its `meta.source` at that fresh source file
    const sourceFileId = idFromUrl(writes()[sourceFileCreate]?.url ?? '')
    const expectedSource = `DocumentReference/${sourceFileId}`
    const resourceWrites = writes().filter(isResourceWrite)
    expect(resourceWrites).toHaveLength(3)
    for (const write of resourceWrites) {
      expect(JSON.parse(write.body)).toMatchObject({ meta: { source: expectedSource } })
    }
  })

  it('lists a re-picked server source file as a pre-excluded row and uploads nothing', async () => {
    // Arrange — one source file already on the server, minted from the recognized
    // HAR exactly as the import stage would mint it
    const stored = await storedSourceFile(
      formatRegistry.har.sourceFileFormat,
      'server-session.har',
      RECOGNIZED_HAR
    )
    currentRunAuthed = routingServer({ sourceFiles: [stored] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — select it in the server list and pick it as the batch's source
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Select server-session.har' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Use selected as source' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })

    // Assert — the source file is a reviewed row like any other, but the server
    // already holds exactly it, so the diff reads `unchanged` and the initial
    // selection leaves it out: three of the four rows are selected.
    const sourceFileRow = screen.getByRole('checkbox', { name: /Include DocumentReference/ })
    expect(sourceFileRow.hasAttribute('checked')).toBe(false)
    expect(screen.getByRole('button', { name: /Import 3 resources/ })).toBeDefined()

    // Act — confirm
    await userEvent.click(screen.getByRole('button', { name: /Import 3 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — no DocumentReference write (the source file is already there), and
    // every resource links to the source file the re-pick minted, which is the one
    // it came from.
    expect(writes().some((write) => write.url.includes('/DocumentReference/'))).toBe(false)
    const resourceWrites = writes().filter(isResourceWrite)
    expect(resourceWrites).toHaveLength(3)
    for (const write of resourceWrites) {
      expect(metaSourceOf(write.body)).toBe(`DocumentReference/${stored.id}`)
    }
  })

  it('lands nothing when the server rejects one entry: the batch is one transaction, refused as a whole', async () => {
    // Arrange — the store rejects the source file `DocumentReference` entry.
    // It rides the same transaction as the resources it names, so the whole
    // submission is refused: no resource lands without its source file.
    currentRunAuthed = routingServer({
      failWrite: (request) => request.url.includes('/DocumentReference/'),
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick locally, then confirm
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })
    await userEvent.click(screen.getByRole('button', { name: /Import 4 resources/ }))

    // Assert — nothing imported: every entry is reported under the server's
    // refusal, its status and its reason, and the server holds none of them.
    await waitFor(
      () => {
        expect(screen.getByRole('heading', { name: /Nothing was imported/ })).toBeDefined()
      },
      { timeout: 6000 }
    )
    expect(screen.getByText(/400 Bad Request · 4 resources/)).toBeDefined()
    expect(screen.getAllByText(/Transaction failed at entry/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/DocumentReference\//).length).toBeGreaterThan(0)
    expect(screen.getByRole('status').textContent).toMatch(/Wrote 0 of 4/)
    expect(writes().filter(isResourceWrite)).toHaveLength(0)
  })

  it('offers no import while the search for stored records has failed, and links to the stored Patient once searched again', async () => {
    // Arrange — the device holds Tyra, and the server is down as the file is picked
    let serverIsDown = true
    currentRunAuthed = routingServer({ stored: [STORED_TYRA], failSearches: () => serverIsDown })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), namedPatientHar('a.har'))

    // Assert — the failure is said, and there is nothing to confirm
    expect((await screen.findByRole('alert')).textContent).toBe(SEARCH_ERROR_MESSAGE)
    expect(screen.queryByRole('button', { name: /^Import \d/ })).toBeNull()

    // Act — the server is back
    serverIsDown = false
    await userEvent.click(screen.getByRole('button', { name: SEARCH_AGAIN_LABEL }))

    // Assert — she is linked to her stored record, and that is the Patient written
    const person = await screen.findByRole<HTMLSelectElement>('combobox', { name: TYRA })
    expect(person.value).toBe('stored:Patient/s-1')
    await userEvent.click(await screen.findByRole('button', { name: /Import 4 resources/ }))
    await screen.findByRole('heading', { name: /Import complete/ })
    expect(
      writes()
        .map(({ url }) => url)
        .filter((url) => url.includes('/Patient/'))
    ).toEqual(['/Patient/s-1'])
  })

  it('goes back from a refused import to the review as it was left', async () => {
    // Arrange — one Observation left out, and a server that refuses the import once
    let refuses = true
    currentRunAuthed = routingServer({ failWrite: () => refuses })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    const [observation] = await screen.findAllByRole('checkbox', { name: /Include Observation/ })
    if (observation === undefined) throw new Error('unreachable: the capture holds Observations')
    await userEvent.click(observation)
    await userEvent.click(screen.getByRole('button', { name: /Import 3 resources/ }))
    await screen.findByRole('heading', { name: FAILED_HEADING })

    // Act
    refuses = false
    await userEvent.click(screen.getByRole('button', { name: BACK_TO_REVIEW_LABEL }))

    // Assert — the Observation is still left out, and the import can be sent again
    await userEvent.click(screen.getByRole('button', { name: 'Import 3 resources (1 excluded)' }))
    expect(await screen.findByRole('heading', { name: /Import complete/ })).toBeDefined()
    expect(writes().filter(isResourceWrite)).toHaveLength(2)
  })

  it('says an import with no answer may have been written, even once a retry is refused, and writes the same records again', async () => {
    // Arrange — Observations with no id of their own; the import lands and its answer is lost
    let answer: 'lost' | 'refused' | 'given' = 'lost'
    currentRunAuthed = routingServer({
      loseAnswer: () => answer === 'lost',
      failWrite: () => answer === 'refused',
    })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(
      screen.getByLabelText('Import file'),
      new File([ID_LESS_OBSERVATIONS_HAR], 'a.har', { type: 'application/json' })
    )
    const importAgain = async (): Promise<void> => {
      await userEvent.click(await screen.findByRole('button', { name: /Import 4 resources/ }))
    }
    await importAgain()

    // Assert
    expect(await screen.findByRole('heading', { name: UNANSWERED_HEADING })).toBeDefined()
    expect(screen.queryByText(/Wrote 0/)).toBeNull()
    const firstWrites = writes().map(({ url }) => url)
    expect(firstWrites).toHaveLength(4)

    // Act — the retry is refused, which says nothing of the first attempt
    answer = 'refused'
    await userEvent.click(screen.getByRole('button', { name: BACK_TO_REVIEW_LABEL }))
    await importAgain()

    // Assert
    expect(await screen.findByText(/400 Bad Request/)).toBeDefined()
    expect(screen.getByRole('heading', { name: UNANSWERED_HEADING })).toBeDefined()
    expect(screen.queryByRole('heading', { name: FAILED_HEADING })).toBeNull()

    // Act — and the next one is answered
    answer = 'given'
    recorded = []
    await userEvent.click(screen.getByRole('button', { name: BACK_TO_REVIEW_LABEL }))
    await importAgain()

    // Assert — the same four records, none under a new id
    await screen.findByRole('heading', { name: /Import complete/ })
    expect(writes().map(({ url }) => url)).toEqual(firstWrites)
  })

  it('imports several files at once as one batch, each stamped with its own source file', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — choose two recognized HARs in one dialog, preview them together
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('session-a.har'),
      harFile('session-b.har'),
    ])
    await waitFor(() => {
      // Two source files and the three resources both files hold under the
      // same ids, each counted once, under one confirm.
      expect(screen.getByRole('button', { name: /Import 5 resources/ })).toBeDefined()
    })
    expect(writes()).toHaveLength(0)

    // Confirm the whole batch
    await userEvent.click(screen.getByRole('button', { name: /Import 5 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — one source file per file. The two files hold the same three
    // resources under the same ids, so each is written once, pointing at one
    // of the two fresh source files.
    const sourceFileIds = writes()
      .filter((write) => write.url.includes('/DocumentReference/'))
      .map((write) => idFromUrl(write.url))
    expect(new Set(sourceFileIds).size).toBe(2)
    const sources = writes()
      .filter(isResourceWrite)
      .map((write) => metaSourceOf(write.body))
    expect(sources).toHaveLength(3)
    for (const source of sources) {
      expect(sourceFileIds.map((id) => `DocumentReference/${id}`)).toContain(source)
    }
  })

  it('imports a DICOM study of several files as one ImagingStudy with a source file per file', async () => {
    // Arrange — three files of one study: two instances of one series, one of
    // another. Decoded per file, this would be three ImagingStudys sharing an
    // id, each overwriting the last's series list.
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick the study's files together, as a folder pick yields them
    await userEvent.upload(screen.getByLabelText('Import file'), [
      dicomFile('I1.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I1' }),
      dicomFile('I2.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I2' }),
      dicomFile('I3.dcm', { SeriesInstanceUID: 'S2', SeriesNumber: 2, SOPInstanceUID: 'I3' }),
    ])
    // Three source files + one Patient + one ServiceRequest + one ImagingStudy.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Import 6 resources/ })).toBeDefined()
    })
    await userEvent.click(screen.getByRole('button', { name: /Import 6 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — one ImagingStudy carrying all three instances, and one source file
    // per file, each named by the instance it stores
    const studies = writes().filter((write) => write.url.includes('/ImagingStudy/'))
    expect(studies).toHaveLength(1)
    const study = Schema.decodeUnknownSync(ImagingStudyWire)(JSON.parse(studies[0].body))
    expect(study.numberOfSeries).toBe(2)
    expect(study.numberOfInstances).toBe(3)

    const sourceFileIds = writes()
      .filter((write) => write.url.includes('/DocumentReference/'))
      .map((write) => idFromUrl(write.url))
    expect(new Set(sourceFileIds).size).toBe(3)
    const instanceFileIds = study.series.flatMap((series) =>
      series.instance.map((instance) => instance.extension[0]?.valueString)
    )
    expect(new Set(instanceFileIds)).toEqual(new Set(sourceFileIds))
  })

  it('excludes an unchecked resource from the write set — the reviewer opt-out is honoured on the wire', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick locally so the preview parses to 1 Patient + 2 Observations
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })
    // Untick one Observation before confirm — the confirm count drops to 2.
    const obsBoxes = screen.getAllByRole('checkbox', { name: /Include Observation/ })
    expect(obsBoxes.length).toBeGreaterThanOrEqual(2)
    const [first] = obsBoxes
    if (first === undefined) throw new Error('unreachable: obsBoxes has at least two entries')
    await userEvent.click(first)
    await waitFor(() => {
      // 1 Patient + 1 Observation + the source-file source file remain.
      expect(screen.getByRole('button', { name: /Import 3 resources/ })).toBeDefined()
    })
    await userEvent.click(screen.getByRole('button', { name: /Import 3 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — only two resource writes on the wire (one Patient + one Observation),
    // the opted-out Observation never left the browser.
    expect(writes().filter(isResourceWrite)).toHaveLength(2)
  })

  it('writes an edited resource verbatim — the inline JSON edit is what reaches the wire', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick locally so the preview parses to 1 Patient + 2 Observations
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })

    // Open the editor for the Patient row, add a `gender` field to the
    // parsed JSON (keeping the adopted id and resourceType), and Keep. The
    // adopted id lives in the textarea already, so read the current text
    // and edit in place rather than typing over it — an id change would be
    // refused (and would in any case not travel across resource adoption).
    const editButtons = screen.getAllByRole('button', { name: /Edit Patient/ })
    expect(editButtons.length).toBeGreaterThanOrEqual(1)
    const [editPatient] = editButtons
    if (editPatient === undefined) throw new Error('unreachable: no Patient edit button')
    await userEvent.click(editPatient)
    const textarea = await screen.findByLabelText<HTMLTextAreaElement>('Resource JSON')
    const originalParsed = Schema.decodeUnknownSync(
      Schema.Record({ key: Schema.String, value: Schema.Unknown })
    )(JSON.parse(textarea.value))
    const edited = { ...originalParsed, gender: 'female' }
    await userEvent.clear(textarea)
    await userEvent.click(textarea)
    await userEvent.paste(JSON.stringify(edited))
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await waitFor(() => {
      // The row now advertises its edit.
      expect(screen.getByText('Edited')).toBeDefined()
    })

    // Confirm — the edit rides through as the value the wire carries
    await userEvent.click(screen.getByRole('button', { name: /Import 4 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — the Patient write body reflects the edit (gender: female),
    // not the parsed original from the HAR (no gender at all).
    const patientWrites = writes().filter((write) => write.url.includes('/Patient/'))
    expect(patientWrites).toHaveLength(1)
    const [patientWrite] = patientWrites
    if (patientWrite === undefined) throw new Error('unreachable: exactly one Patient write')
    const body: unknown = JSON.parse(patientWrite.body)
    expect(body).toMatchObject({ resourceType: 'Patient', gender: 'female' })
  })

  it('skips the source-file source file when unticked — resources still write with meta.source', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — pick locally (1 Patient + 2 Observations + the source-file source file)
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })
    // Untick the whole "Source file" section, dropping the source file from the batch.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Include all in Source file' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Import 3 resources/ })).toBeDefined()
    })
    await userEvent.click(screen.getByRole('button', { name: /Import 3 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — no source file `DocumentReference` write, and the three resources
    // still name the sourceFile: the format stamped `meta.source` at decode, and
    // skipping the row changes what is written, not what was decoded.
    expect(writes().some((write) => write.url.includes('/DocumentReference/'))).toBe(false)
    const resourceWrites = writes().filter(isResourceWrite)
    expect(resourceWrites).toHaveLength(3)
    for (const write of resourceWrites) {
      expect(metaSourceOf(write.body)).toMatch(/^DocumentReference\/.+/)
    }
  })

  it('discards the preview with no writes when the user cancels', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })

    // Act — cancel
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    // Assert — back at the source picker, and nothing was written
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'File source' })).toBeDefined()
    })
    expect(writes()).toHaveLength(0)
  })

  it('keeps the preview painted and the settings control focused across a settings change', async () => {
    // Arrange — reach a preview over a local DICOM pick
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(
      screen.getByLabelText('Import file'),
      dicomFile('I1.dcm', { SeriesInstanceUID: 'S1', SeriesNumber: 1, SOPInstanceUID: 'I1' })
    )
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })

    // Act — commit a new equipment time zone, which re-decodes and re-classifies
    const zoneInput = screen.getByLabelText('Equipment time zone')
    await userEvent.clear(zoneInput)
    await userEvent.type(zoneInput, 'Pacific/Chatham{Enter}')

    // Assert — the re-classification resolves *underneath* the panel. Blocking
    // the preview on it would unmount the whole panel, dropping the focus of
    // whatever settings control the reviewer was using — which is what made
    // the time-zone text field eject the cursor on every keystroke.
    expect(screen.queryByText(CHECKING_SERVER_MESSAGE)).toBeNull()
    expect(screen.getByRole('heading', { name: /to import/i })).toBeDefined()
    expect(document.activeElement).toBe(zoneInput)

    await waitFor(() => {
      expect(screen.getByLabelText('Equipment time zone')).toBe(zoneInput)
    })
    expect(document.activeElement).toBe(zoneInput)
  })

  it('reads only the source list, one identifier search per type, the stored list and the by-id bundle to reach a review', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('portal-session.har'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ready to import/ })).toBeDefined()
    })

    // Assert — no writes; the reads are the picker's source list, the
    // match's one identifier search per type, one by-id bundle reading every
    // row without a stored copy (the source file, which carries no
    // identifier, and the Patient and Observations nothing was found for), and, once the review
    // has painted, the first page of stored Patients its select offers. The
    // Patient states no birth date, so the match sends no birth date search
    // to grade it by name.
    expect(writes()).toHaveLength(0)
    await waitFor(() => {
      expect(reads()).toContain('search Patient?_count')
    })
    expect(reads().toSorted()).toEqual(
      [
        'search DocumentReference?_count&_sort&category',
        'search Patient?_count&identifier',
        'search Observation?_count&identifier',
        'read DocumentReference',
        'read Patient',
        'read Observation',
        'read Observation',
        'search Patient?_count',
      ].toSorted()
    )
  })

  it('links the Patient to the one stored resource her name and birth date match: the stored one is written, with every subject pointing at it', async () => {
    // Arrange — the device already holds Tyra, under its own id and
    // identifier, with her name and birth date
    currentRunAuthed = routingServer({ stored: [STORED_TYRA] })
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — the match finds her by her birth date, grades her probable and
    // pre-selects her; confirm
    await userEvent.upload(screen.getByLabelText('Import file'), namedPatientHar('a.har'))
    const person = await screen.findByRole<HTMLSelectElement>('combobox', { name: TYRA })
    expect(person.value).toBe('stored:Patient/s-1')
    expect(reads()).toContain('search Patient?_count&birthdate')
    expect(screen.getByText(/1 record on the server, 0 records from this import/)).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: /Import 4 resources/ }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })

    // Assert — one Patient write, the stored one, carrying the source's
    // identifier beside its own; no source Patient; every subject on it
    const patientWrites = writes().filter((write) => write.url.includes('/Patient/'))
    expect(patientWrites.map((write) => write.url)).toEqual(['/Patient/s-1'])
    const identifiers = heldWireOf(JSON.parse(patientWrites[0]?.body ?? '')).identifier.map(
      ({ system, value }) => `${system}|${value}`
    )
    expect(identifiers).toEqual([`${DEVICE}|s-1`, 'https://r4.example.org/baseR4/Patient|pat-7'])
    const subjects = writes()
      .filter((write) => write.url.includes('/Observation/'))
      .map((write) => subjectOf(write.body))
    expect(subjects).toEqual(['Patient/s-1', 'Patient/s-1'])
  })

  it('shows a re-import as unchanged and pre-excluded, the Patient written over the copy it stored', async () => {
    // Arrange — import the file once
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), namedPatientHar('a.har'))
    await userEvent.click(await screen.findByRole('button', { name: /Import 4 resources/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Import another archive' }))
    const written = writes().length

    // Act — pick the same file again
    await userEvent.upload(screen.getByLabelText('Import file'), namedPatientHar('a.har'))

    // Assert — the search finds the Patient the first import wrote under the
    // decoded id, so the decode is written over it; every row is unchanged and
    // left out, and nothing is written
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nothing to import/ })).toBeDefined()
    })
    const person = screen.getByRole<HTMLSelectElement>('combobox', { name: TYRA })
    expect(person.value).toMatch(/^update:Patient\//)
    expect(screen.getAllByText('Already on server')).toHaveLength(4)
    for (const box of screen.getAllByRole<HTMLInputElement>('checkbox', { name: /^Include / })) {
      expect(box.checked).toBe(false)
    }
    expect(writes()).toHaveLength(written)
  })

  // Nothing names an Observation the server sent with no id, so each is
  // stored under an id of its own, and a re-import of it is a new record.
  it('writes Observations a server sent with no id under fresh ids, and writes them again on a re-import', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    const idLessHar = (): File =>
      new File([ID_LESS_OBSERVATIONS_HAR], 'a.har', { type: 'application/json' })

    // Act — import the capture once
    await userEvent.upload(screen.getByLabelText('Import file'), idLessHar())
    await userEvent.click(await screen.findByRole('button', { name: /Import 4 resources/ }))
    await screen.findByRole('heading', { name: /Import complete/ })

    // Assert — each Observation was written under an id minted for it, one apiece
    const observationIdsOf = (): readonly string[] =>
      writes()
        .filter((write) => write.url.includes('/Observation/'))
        .map((write) => idFromUrl(write.url))
    const firstIds = observationIdsOf()
    expect(firstIds).toHaveLength(2)
    expect(new Set(firstIds).size).toBe(2)
    for (const id of firstIds) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    }

    // Act — pick the same capture again, and import it
    await userEvent.click(screen.getByRole('button', { name: 'Import another archive' }))
    await userEvent.upload(screen.getByLabelText('Import file'), idLessHar())
    await userEvent.click(await screen.findByRole('button', { name: /Import 2 resources/ }))
    await screen.findByRole('heading', { name: /Import complete/ })

    // Assert — the keyed Patient and the source file are found unchanged, and
    // the two Observations are written again, under ids of their own
    const allIds = observationIdsOf()
    expect(allIds).toHaveLength(4)
    expect(new Set(allIds).size).toBe(4)
  })

  it("drops an edit made on a Patient's row when the Patient is linked to another record", async () => {
    // Arrange — the device holds a resource the match grades only possible,
    // so the Patient starts as new and the stored one is offered, not chosen
    currentRunAuthed = routingServer({ stored: [POSSIBLE_TYRA] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), namedPatientHar('a.har'))
    const person = await screen.findByRole<HTMLSelectElement>('combobox', { name: TYRA })
    expect(person.value).toBe('create')
    await within(person).findByRole('option', { name: POSSIBLE_TYRA_LABEL })

    // Act — edit the source Patient's row, then link it to the stored one
    await userEvent.click(screen.getByRole('button', { name: /^Edit Patient/ }))
    const textarea = await screen.findByLabelText<HTMLTextAreaElement>('Resource JSON')
    const source = Schema.decodeUnknownSync(
      Schema.Record({ key: Schema.String, value: Schema.Unknown })
    )(JSON.parse(textarea.value))
    await userEvent.clear(textarea)
    await userEvent.click(textarea)
    await userEvent.paste(JSON.stringify({ ...source, gender: 'female' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(await screen.findByText('Edited')).toBeDefined()
    await userEvent.selectOptions(person, 'stored:Patient/s-1')

    // Assert — the edit is gone, and the stored Patient is written as stored
    await waitFor(() => {
      expect(screen.queryByText('Edited')).toBeNull()
    })
    const confirm = await screen.findByRole<HTMLButtonElement>('button', {
      name: /Import 4 resources/,
    })
    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })
    await userEvent.click(confirm)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })
    const patientWrites = writes().filter((write) => write.url.includes('/Patient/'))
    expect(patientWrites.map((write) => write.url)).toEqual(['/Patient/s-1'])
    expect(JSON.parse(patientWrites[0]?.body ?? '{}')).not.toHaveProperty('gender')
  })

  it("drops an edit made on another file's copy of a Patient when the Patient is linked to another record", async () => {
    // Arrange — two files decode one Patient, one referent with two rows
    currentRunAuthed = routingServer({ stored: [POSSIBLE_TYRA] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), [
      namedPatientHar('a.har'),
      namedPatientHar('b.har'),
    ])
    const person = await screen.findByRole<HTMLSelectElement>('combobox', { name: TYRA })
    await within(person).findByRole('option', { name: POSSIBLE_TYRA_LABEL })

    // Act — edit the second file's copy, then link the Patient to the stored one
    const edits = screen.getAllByRole('button', { name: /^Edit Patient/ })
    expect(edits).toHaveLength(2)
    const [, secondCopy] = edits
    if (secondCopy === undefined) throw new Error('unreachable: each file has a Patient row')
    await userEvent.click(secondCopy)
    const textarea = await screen.findByLabelText<HTMLTextAreaElement>('Resource JSON')
    const source = Schema.decodeUnknownSync(
      Schema.Record({ key: Schema.String, value: Schema.Unknown })
    )(JSON.parse(textarea.value))
    await userEvent.clear(textarea)
    await userEvent.click(textarea)
    await userEvent.paste(JSON.stringify({ ...source, gender: 'female' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(await screen.findByText('Edited')).toBeDefined()
    await userEvent.selectOptions(person, 'stored:Patient/s-1')

    // Assert — the edit is gone from the copy it was made on
    await waitFor(() => {
      expect(screen.queryByText('Edited')).toBeNull()
    })
  })

  it('leaves out a resource that names no patient until one is assigned', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act — two Observations that name no one, beside the Patient they came with
    await userEvent.upload(
      screen.getByLabelText('Import file'),
      new File([NO_SUBJECT_HAR], 'a.har', { type: 'application/json' })
    )

    // Assert — both listed and left out; the source file is not listed
    // The heading is `preview-text.ts`' NEEDS_A_PATIENT_HEADING, spelled out to
    // keep this file under its dependency cap.
    const group = await screen.findByRole('region', { name: 'Needs a patient' })
    const [first] = within(group).getAllByRole<HTMLSelectElement>('combobox')
    expect(within(group).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Import 2 resources (2 excluded)' })).toBeDefined()

    // Act — assign the Patient, the one record offered, to one of them
    if (first === undefined) throw new Error('unreachable: each listed row has a subject select')
    const [patient] = within(first).getAllByRole<HTMLOptionElement>('option')
    if (patient === undefined) throw new Error('unreachable: the Patient is offered')
    await userEvent.selectOptions(first, patient)

    // Assert — it is back in
    expect(screen.getByRole('button', { name: 'Import 3 resources (1 excluded)' })).toBeDefined()
  })

  it('redirects a subject picked onto the Patient to the stored record the Patient is later linked to', async () => {
    // Arrange — the device holds a resource the match grades only possible,
    // so the Patient starts as new and the stored one is offered, not chosen
    currentRunAuthed = routingServer({ stored: [POSSIBLE_TYRA] })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(
      screen.getByLabelText('Import file'),
      new File([NAMED_NO_SUBJECT_HAR], 'a.har', { type: 'application/json' })
    )
    const person = await screen.findByRole<HTMLSelectElement>('combobox', { name: TYRA })
    await within(person).findByRole('option', { name: POSSIBLE_TYRA_LABEL })
    const group = screen.getByRole('region', { name: 'Needs a patient' })
    const [first] = within(group).getAllByRole<HTMLSelectElement>('combobox')
    if (first === undefined) throw new Error('unreachable: each listed row has a subject select')

    // Act — pick the Patient for one Observation, then link the Patient to the stored one
    await userEvent.selectOptions(first, TYRA)
    expect(screen.queryByText('Edited')).toBeNull()
    await userEvent.selectOptions(person, 'stored:Patient/s-1')

    // Assert — the pick followed the Patient: the subject is the stored record
    await waitFor(() => {
      expect(first.value).toBe('stored:Patient/s-1')
    })
    const confirm = await screen.findByRole<HTMLButtonElement>('button', {
      name: /Import 3 resources/,
    })
    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })
    await userEvent.click(confirm)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Import complete/ })).toBeDefined()
    })
    const subjects = writes()
      .filter((write) => write.url.includes('/Observation/'))
      .map((write) => subjectOf(write.body))
    expect(subjects).toEqual(['Patient/s-1'])
  })

  it('shows one referent for one identity two files name', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })

    // Act
    await userEvent.upload(screen.getByLabelText('Import file'), [
      namedPatientHar('a.har'),
      namedPatientHar('b.har'),
    ])

    // Assert
    const referents = await screen.findByRole('region', { name: REFERENTS_HEADING })
    expect(within(referents).getAllByRole('combobox')).toHaveLength(1)
    expect(within(referents).getByRole('combobox', { name: TYRA })).toBeDefined()
  })
})

// Helpers

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(body === null ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const decodeBody = (body: HttpClientRequest.HttpClientRequest['body']): string =>
  body._tag === 'Uint8Array' ? new TextDecoder().decode(body.body) : ''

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

/** The Patient {@link NAMED_PATIENT_HAR} reads, as its referent line is labelled. */
const TYRA = 'Tyra Banks · 1990-01-02'

/** The system the stored Patient's own identifier is under. */
const DEVICE = 'https://device.example/id'

/** Tyra as the server already holds her: her own id under the server's own system, her name and birth date. */
const STORED_TYRA = {
  resourceType: 'Patient',
  id: 's-1',
  identifier: [{ system: DEVICE, value: 's-1' }],
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
}

/**
 * A stored resource that may be Tyra: her family name and birth date with only
 * an initial for a given name, under no identifier the import carries, so the
 * match grades it `possible` and the referent defaults to New.
 */
const POSSIBLE_TYRA = {
  resourceType: 'Patient',
  id: 's-1',
  name: [{ family: 'Banks', given: ['T'] }],
  birthDate: '1990-01-02',
}

/** {@link POSSIBLE_TYRA} as the stored option is labelled. */
const POSSIBLE_TYRA_LABEL = 'T Banks · 1990-01-02'

/** A {@link NAMED_PATIENT_HAR} `File`, for the OS-picker path. */
const namedPatientHar = (name: string): File =>
  new File([NAMED_PATIENT_HAR], name, { type: 'application/json' })

/**
 * The read requests recorded so far, each as `read <Type>` or
 * `search <Type>?<sorted parameter names>`.
 */
const reads = (): readonly string[] =>
  recorded
    .filter((request) => request.method === 'GET' || request.method === 'SEARCH')
    .map((request) => {
      const [path = '', query] = request.url.split('?')
      const segments = path.split('/').filter((segment) => segment !== '' && segment !== '_search')
      if (query === undefined) return `read ${segments.at(-2) ?? ''}`
      const names = [...new URLSearchParams(query).keys()].toSorted().join('&')
      return `search ${segments.at(-1) ?? ''}?${names}`
    })

/** The `subject.reference` a written resource carries. */
const SubjectWire = Schema.Struct({ subject: Schema.Struct({ reference: Schema.String }) })
const subjectOf = (body: string): string =>
  Schema.decodeUnknownSync(SubjectWire)(JSON.parse(body)).subject.reference

/** A recognized-HAR `File`, for the OS-picker (`upload`) path. */
const harFile = (name: string): File =>
  new File([RECOGNIZED_HAR], name, { type: 'application/json' })

/** One request the stub server saw: method, url, and decoded body. */
interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly body: string
}

/** The write requests recorded so far, in order. */
const writes = (): readonly RecordedRequest[] =>
  recorded.filter((request) => request.method === 'PUT' || request.method === 'POST')

/** Whether a write is a FHIR resource write (a Patient or Observation), not the source file. */
const isResourceWrite = (write: RecordedRequest): boolean =>
  write.url.includes('/Patient/') || write.url.includes('/Observation/')

/** The `meta.source` a written resource carries, decoded rather than read off `any`. */
const MetaSourceWire = Schema.Struct({ meta: Schema.Struct({ source: Schema.String }) })
const metaSourceOf = (body: string): string =>
  Schema.decodeUnknownSync(MetaSourceWire)(JSON.parse(body)).meta.source

/** The last path segment of a request URL — a resource's logical id on a PUT/GetById. */
const idFromUrl = (url: string): string => {
  const path = url.split('?')[0] ?? url
  const segments = path.split('/')
  return segments[segments.length - 1] ?? ''
}

/** Just enough of a held resource to key it and search it by identifier, birth date and name. */
const HeldWire = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.String,
  identifier: Schema.optionalWith(
    Schema.Array(Schema.Struct({ system: Schema.String, value: Schema.String })),
    { default: () => [] }
  ),
  birthDate: Schema.optional(Schema.String),
  name: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        family: Schema.optional(Schema.String),
        given: Schema.optionalWith(Schema.Array(Schema.String), { default: () => [] }),
        text: Schema.optional(Schema.String),
      })
    ),
    { default: () => [] }
  ),
})
const heldWireOf = Schema.decodeUnknownSync(HeldWire)

/** `text` as HFS indexes a name part: lower-cased, without diacritics. */
const folded = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()

/**
 * Whether `wire` passes a typed search's `form` as HFS answers it: carrying
 * any of its `identifier` tokens, born on any of its `birthdate` dates, and
 * with a name part (family, a given name or text) starting with any of its
 * `name` values, case and accents folded; a parameter the form leaves out
 * filters nothing.
 */
const passesSearch = (wire: unknown, form: URLSearchParams): boolean => {
  const { identifier, birthDate, name } = heldWireOf(wire)
  const tokens = form.get('identifier')?.split(',')
  const birthDates = form.get('birthdate')?.split(',')
  const names = form.get('name')?.split(',')
  return (
    (tokens === undefined ||
      identifier.some(({ system, value }) => tokens.includes(`${system}|${value}`))) &&
    (birthDates === undefined || (birthDate !== undefined && birthDates.includes(birthDate))) &&
    (names === undefined ||
      name
        .flatMap(({ family, given, text }) => [family, ...given, text])
        .filter((part) => part !== undefined)
        .some((part) => names.some((value) => folded(part).startsWith(folded(value)))))
  )
}

/** A request URL with its search parameters, as the log records it. */
const urlWithParams = (request: HttpClientRequest.HttpClientRequest): string => {
  const params = new URLSearchParams(
    request.urlParams.map(([key, value]) => [key, value])
  ).toString()
  if (params === '') return request.url
  return `${request.url}${request.url.includes('?') ? '&' : '?'}${params}`
}

/**
 * A stub server that records every request and holds what it is given and
 * what is written to it: a `category` search answers with the configured
 * source files, a typed `POST <Type>/_search` with the held resources of its
 * type it finds as HFS would (`passesSearch`: by `identifier`, `birthdate` or
 * `name`; one with none of them, every held resource of its type), a `GET`
 * `identifier` search with the held resources of its type carrying any of
 * its `system|value` tokens, a `GET` `_count`-only search with every held
 * resource of its type, a read with the held resource, and a PUT
 * stores and echoes its body (or a 503 when `failWrite` says so). A
 * `transaction` bundle one of whose entries `failWrite` rejects is refused
 * as a whole, as HFS refuses one: a 400 with an OperationOutcome, nothing
 * stored and no entry recorded as written. While `loseAnswer` says so, a
 * `transaction` is applied and answered by a gateway's 504; while
 * `failSearches` says so, a typed search is answered 503. Enough to drive the whole flow
 * twice over and read the log back.
 */
const routingServer = (config: {
  readonly sourceFiles?: readonly StoredSourceFile[]
  readonly stored?: readonly unknown[]
  readonly failWrite?: (request: { readonly method: string; readonly url: string }) => boolean
  readonly failSearches?: () => boolean
  readonly loseAnswer?: () => boolean
}): RunSmart => {
  const sourceFiles = config.sourceFiles ?? []
  const held = new Map<string, unknown>([
    ...sourceFiles.map((one): [string, unknown] => [`DocumentReference/${one.id}`, one.wire]),
    ...(config.stored ?? []).map((wire): [string, unknown] => {
      const { resourceType, id } = heldWireOf(wire)
      return [`${resourceType}/${id}`, wire]
    }),
  ])
  const heldOfType = (resourceType: string): readonly unknown[] =>
    [...held.values()].filter((wire) => heldWireOf(wire).resourceType === resourceType)
  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const body = decodeBody(request.body)
      // The SMART reader's source list carries its search in the URL; the
      // typed client's requests carry theirs as `urlParams`.
      const [path = '', query = ''] = request.url.split('?')
      const params = {
        ...Object.fromEntries(new URLSearchParams(query)),
        ...Object.fromEntries(request.urlParams),
      }

      // A `POST /` at the FHIR base with a Bundle body is `fhir-r4`'s
      // bundle-submit — a batch of PUT entries (persistBatchBundle) or GET
      // entries (classifyAgainstServer). Unwrap it: record each entry as its
      // own request (method + url from `entry.request`), and mirror the
      // batch-response bundle. That keeps `writes()` / `isResourceWrite`
      // seeing one recorded request per resource operation.
      if (request.method === 'POST' && (request.url === '/' || request.url.endsWith('/'))) {
        const parsed = safeParseBundle(body)
        if (parsed !== undefined) {
          const entries = parsed.entry ?? []
          const refusedEntry = entries.find(
            (entry) =>
              entry.request?.method === 'PUT' &&
              config.failWrite?.({ method: 'PUT', url: `/${entry.request.url}` }) === true
          )
          if (parsed.type === 'transaction' && refusedEntry !== undefined) {
            recorded.push({ method: request.method, url: request.url, body })
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                jsonResponse(
                  {
                    resourceType: 'OperationOutcome',
                    issue: [
                      {
                        severity: 'error',
                        code: 'processing',
                        diagnostics: `Transaction failed at entry ${entries.indexOf(refusedEntry)}`,
                      },
                    ],
                  },
                  400
                )
              )
            )
          }
          const responseEntries: unknown[] = []
          for (const entry of entries) {
            const entryReq = entry.request
            if (entryReq === undefined) {
              responseEntries.push({ response: { status: '400 Bad Request' } })
              continue
            }
            const entryUrl = `/${entryReq.url}`
            const entryBody = entry.resource === undefined ? '' : JSON.stringify(entry.resource)
            recorded.push({ method: entryReq.method, url: entryUrl, body: entryBody })
            if (
              entryReq.method === 'PUT' &&
              config.failWrite?.({ method: entryReq.method, url: entryUrl }) === true
            ) {
              responseEntries.push({ response: { status: '503 Service Unavailable' } })
              continue
            }
            if (entryReq.method === 'GET') {
              const stored = held.get(entryReq.url)
              responseEntries.push(
                stored === undefined
                  ? { response: { status: '404 Not Found' } }
                  : { response: { status: '200 OK' }, resource: stored }
              )
              continue
            }
            if (entry.resource !== undefined) held.set(entryReq.url, entry.resource)
            responseEntries.push({
              response: { status: '200 OK' },
              ...(entry.resource !== undefined ? { resource: entry.resource } : {}),
            })
          }
          if (parsed.type === 'transaction' && config.loseAnswer?.() === true) {
            return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(null, 504)))
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              jsonResponse({
                resourceType: 'Bundle',
                type: 'batch-response',
                entry: responseEntries,
              })
            )
          )
        }
      }

      const segments = path.split('/').filter((segment) => segment !== '')
      // A `POST <Type>/_search` is the typed client's search, its parameters
      // a form body: the matcher's identifier and name-stage searches, and
      // the referent rows' stored lists. Recorded as a read, its parameters
      // in its URL.
      if (request.method === 'POST' && segments.at(-1) === '_search') {
        if (config.failSearches?.() === true) {
          return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(null, 503)))
        }
        const form = new URLSearchParams(body)
        recorded.push({ method: 'SEARCH', url: `${path}?${form.toString()}`, body: '' })
        const hits = heldOfType(segments.at(-2) ?? '').filter((wire) => passesSearch(wire, form))
        return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(searchset(hits))))
      }
      recorded.push({ method: request.method, url: urlWithParams(request), body })
      if (request.method === 'GET' && params['category'] !== undefined) {
        const wires = sourceFiles.map((one) => one.wire)
        return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(searchset(wires))))
      }
      if (request.method === 'GET' && params['_count'] !== undefined) {
        const tokens = params['identifier']?.split(',')
        const hits = heldOfType(segments.at(-1) ?? '').filter(
          (wire) =>
            tokens === undefined ||
            heldWireOf(wire).identifier.some(({ system, value }) =>
              tokens.includes(`${system}|${value}`)
            )
        )
        return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(searchset(hits))))
      }
      if (request.method === 'GET') {
        const stored = held.get(segments.slice(-2).join('/'))
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, jsonResponse(stored ?? null, stored ? 200 : 404))
        )
      }
      if (config.failWrite?.({ method: request.method, url: request.url }) === true) {
        return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(null, 503)))
      }
      // Echo the written wire back as a 200 so the client decodes it and succeeds.
      const written: unknown = body === '' ? {} : JSON.parse(body)
      return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(written)))
    })
  )
  // An empty FHIR base leaves every request the path it was made with, as the
  // log records it.
  return smartRuntimeFor(
    new SmartConnection({
      fhirBaseUrl: decodeFhirBaseUrl(''),
      accessToken: Option.none(),
      launchPatientId: Option.none(),
      grantedScopes: [],
    }),
    httpLayer
  ).runSmart
}

const searchset = (resources: readonly unknown[]): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  entry: resources.map((resource) => ({ resource })),
  link: [],
})

/** Minimal shape read from the request body of a `POST /` bundle. */
interface RecordedBundleShape {
  readonly type?: string
  readonly entry?: readonly {
    readonly request?: { readonly method: string; readonly url: string }
    readonly resource?: unknown
  }[]
}

/**
 * Best-effort parse of a `POST /` body as a batch Bundle — `undefined` when
 * the body isn't a bundle so a non-bundle POST at `/` falls through.
 */
const safeParseBundle = (body: string): RecordedBundleShape | undefined => {
  if (body === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const record = parsed as { readonly resourceType?: unknown }
  if (record.resourceType !== 'Bundle') return undefined
  return parsed
}

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
