// oxlint-disable import/max-dependencies
import { HttpClient, HttpClientResponse, type HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  DICOM_SOURCE_FILE_CODE,
  DICOM_SYSTEM,
} from '@wildflowerhealthio/dicom-importer-core/source-file'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  decodeFhirBaseUrl,
  RESOURCE_PAGE_SIZE,
  type RunSmart,
  SmartConnection,
  smartRuntimeFor,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  HAR_ARCHIVE_CODE,
  WEB_TRACE_CODE_SYSTEM,
} from '@wildflowerhealthio/har-importer-core/source-file'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import { type PickedFile, sha256Base64 } from '@wildflowerhealthio/importer-fundamentals'
import {
  LIFELABS_PDF_SOURCE_FILE_CODE,
  LIFELABS_SYSTEM,
} from '@wildflowerhealthio/lifelabs-pdf-importer-core/source-file'
import { DateTime, Effect, Layer, Option, Schema } from 'effect'
import { type JSX, type ReactNode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { SOURCE_FILES_CATEGORY_TOKEN } from '../../queries/source-files.ts'
import { formatRegistry } from '../../registry.ts'
import {
  CANCEL_IMPORT_LABEL,
  continueLabel,
  LOCAL_FILES_HEADING,
  NOT_RECOGNISED_LINE,
  NOTHING_TO_CONTINUE_LABEL,
  READING_LABEL,
  readFailedMessage,
  removeFileLabel,
  SERVER_READ_ERROR,
  SERVER_SOURCE_FILES_HEADING,
  skippedDuplicatesMessage,
  UNTITLED_LABEL,
} from '../sources-text.ts'
import * as StagedBatch from '../staged-batch.ts'
import { ImportFilePicker, ReadStatus } from './import-file-picker.tsx'

/**
 * The whole picker, driven over the real
 * query → runner → FHIR-client → `HttpClient` path with a stub transport. Only
 * the runner seams (`useRunAuthed`, `useRunSmart`) are replaced, the
 * `documents-panel.test.tsx` pattern, and the runner carries a bearer token via
 * `fhir-r4-react/smart` so the search's URL and its `Authorization` header can
 * both be asserted.
 *
 * The picker is driven as the screen drives it, holding its staged batch
 * above it ({@link StagingPicker}). The load-bearing observation is
 * convergence: a file dropped, a file chosen, and a server source file ticked
 * are staged into one batch, and Continue sends them together, each with
 * its own HAR text.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): FhirR4React.RunAuthed => currentRunAuthed }
})

vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4Smart>()
  return { ...actual, useRunSmart: (): RunSmart => currentRunAuthed }
})

const SERVER_URL = 'http://127.0.0.1:8080'
const ACCESS_TOKEN = 'tok-abc'

/**
 * A minimal but complete HAR 1.2 source file, its creator named
 * `creatorName`: files of different creators are different files.
 */
const harTextOf = (creatorName: string): string =>
  JSON.stringify({
    log: {
      version: '1.2',
      creator: { name: creatorName, version: '537.36' },
      entries: [
        {
          startedDateTime: '2026-08-13T10:00:00.000Z',
          request: { method: 'GET', url: 'https://portal.example.org/api/v2/patients' },
          response: { status: 200, content: { size: 0, mimeType: 'application/json' } },
        },
      ],
    },
  })

/** The HAR the server's source files carry. */
const VALID_HAR = harTextOf('WebInspector')

let currentRunAuthed: RunSmart
let sentRequests: HttpClientRequest.HttpClientRequest[] = []
let queryClient: QueryClient

beforeEach(() => {
  sentRequests = []
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // jsdom has no `IntersectionObserver`; the end of the server list, which
  // loads the next page as it scrolls into view, builds one. Quiet by default, so only the paging test pages.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    }
  )
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * Replace the quiet stub with one that hands each observer's callback back,
 * so a test can simulate the end of the list entering the viewport.
 */
const captureIntersectionObservers = (): readonly { readonly trigger: () => void }[] => {
  const observers: { readonly trigger: () => void }[] = []
  class MockIntersectionObserver {
    constructor(callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
      observers.push({
        trigger: () => {
          callback([{ isIntersecting: true }])
        },
      })
    }
    observe(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)
  return observers
}

describe('ImportFilePicker', () => {
  it('should send a dropped file, a chosen file, and a ticked server source file as one batch, each with its own HAR text', async () => {
    // Arrange — one source file on the server
    serveArchives({
      pages: [{ sourceFiles: [{ id: 'archive-1', fileName: 'portal-session.har' }] }],
      harTextById: { 'archive-1': VALID_HAR },
    })
    const sent = renderPicker()
    await screen.findByRole('checkbox', { name: 'Select portal-session.har' })

    // Act — chosen through the OS picker, dropped on the zone, then ticked on the server
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('chosen.har'))
    fireEvent.drop(zone(), { dataTransfer: dataTransferOf(harFile('dropped.har')) })
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select portal-session.har' }))
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(3) }))

    // Assert — one batch: the files from this device in the order staged, then
    // the server's, named by what the fetch read back off the source file
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
    expect(sent[0]?.map(({ fileName, bytes }) => [fileName, decode(bytes)])).toEqual([
      ['chosen.har', harTextOf('chosen.har')],
      ['dropped.har', harTextOf('dropped.har')],
      ['archive-1.har', VALID_HAR],
    ])
  })

  it('should send the batch only once Continue is painted busy, in a task after the next frame', async () => {
    // Arrange — frames held until the test runs them
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback): number => {
      frames.push(frame)
      return frames.length
    })
    const sent = renderPicker()
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('chosen.har'))

    // Act
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))
    const beforeFrame = {
      busy: screen.getByRole('button', { name: READING_LABEL }).getAttribute('aria-busy'),
      sent: sent.length,
    }
    await waitFor(() => {
      expect(frames).toHaveLength(1)
    })
    act(() => {
      for (const frame of frames) frame(performance.now())
    })

    // Assert
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(beforeFrame).toEqual({ busy: 'true', sent: 0 })
  })

  it('should list server source files by title and date, and fetch the ticked one over an authed search', async () => {
    // Arrange
    const uploadedAt = '2026-08-13'
    serveArchives({
      pages: [
        { sourceFiles: [{ id: 'archive-1', fileName: 'portal-session.har', date: uploadedAt }] },
      ],
      harTextById: { 'archive-1': VALID_HAR },
    })
    const sent = renderPicker()

    // Assert — the row shows the title and the upload date
    await waitFor(() => {
      expect(screen.getByText('portal-session.har')).toBeDefined()
    })
    expect(screen.getByText(uploadedAt)).toBeDefined()

    // …the search went out filtered by the comma-joined source file category
    // covering every registered format, sized, and authed
    expect(paramsOf(0)['category']).toBe(SOURCE_FILES_CATEGORY_TOKEN)
    expect(SOURCE_FILES_CATEGORY_TOKEN).toBe(
      `${WEB_TRACE_CODE_SYSTEM}|${HAR_ARCHIVE_CODE},${LIFELABS_SYSTEM}|${LIFELABS_PDF_SOURCE_FILE_CODE},${DICOM_SYSTEM}|${DICOM_SOURCE_FILE_CODE}`
    )
    expect(paramsOf(0)['_count']).toBe(String(RESOURCE_PAGE_SIZE))
    expect(sentRequests[0]?.headers['authorization']).toBe(`Bearer ${ACCESS_TOKEN}`)

    // Act — tick the row and continue
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select portal-session.har' }))
    await userEvent.click(screen.getByRole('button', { name: continueLabel(1) }))

    // Assert — the ticked source file is fetched and sent as bytes
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(new TextDecoder().decode(sent[0]?.[0]?.bytes ?? new Uint8Array())).toBe(VALID_HAR)
    // The fetch was a second, authed request
    expect(sentRequests[1]?.headers['authorization']).toBe(`Bearer ${ACCESS_TOKEN}`)
  })

  it('should page the server list with the cursor from the bundle next link', async () => {
    // Arrange — page one carries a next cursor, page two does not
    const observers = captureIntersectionObservers()
    serveArchives({
      pages: [
        { sourceFiles: [{ id: 'archive-1', fileName: 'first.har' }], nextCursor: 'cursor-2' },
        { sourceFiles: [{ id: 'archive-2', fileName: 'second.har' }] },
      ],
      harTextById: {},
    })
    renderPicker()
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: 'Select first.har' })).toBeDefined()
    })

    // Act — the end of the list scrolls into view
    await waitFor(() => {
      expect(observers.length).toBeGreaterThan(0)
    })
    act(() => {
      observers.at(-1)?.trigger()
    })

    // Assert — the second search carried the cursor, and both pages are listed
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: 'Select second.har' })).toBeDefined()
    })
    expect(paramsOf(0)['_cursor']).toBeUndefined()
    expect(paramsOf(1)['_cursor']).toBe('cursor-2')
  })

  it('should expose the drop zone as a labeled button and the file input as a named control', () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()

    // Assert — a real button (so keyboard-activatable) with an accessible name,
    // inside a labeled region, and a named file input drop is an enhancement over
    const region = screen.getByRole('region', { name: 'File source' })
    const button = screen.getByRole('button', { name: /Choose files, or drop them here/ })
    expect(region).toBeDefined()
    expect(button.tagName).toBe('BUTTON')
    expect(screen.getByLabelText('Import file')).toBeDefined()
  })

  it("should head the lists from this device and on the server one level under the page's heading", async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()

    // Act
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('one.har'))
    await screen.findByRole('button', { name: continueLabel(1) })

    // Assert — the page's heading is its `<h1>`, so the step's are `<h2>`s, in order
    expect(
      screen.getAllByRole('heading').map((heading) => [heading.tagName, heading.textContent])
    ).toEqual([
      ['H2', LOCAL_FILES_HEADING],
      ['H2', SERVER_SOURCE_FILES_HEADING],
    ])
  })

  it('should keep the hidden file and folder inputs out of the tab order, since the buttons open them', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()
    const hiddenInputs = [
      screen.getByLabelText('Import file'),
      screen.getByLabelText('Import folder'),
    ]
    act(() => {
      screen.getByRole('button', { name: 'Choose a folder' }).focus()
    })

    // Act — tab on from the last button before the inputs
    await userEvent.tab()
    const focusedAfterOneTab = document.activeElement
    await userEvent.tab()
    const focusedAfterTwoTabs = document.activeElement

    // Assert
    expect(hiddenInputs).not.toContain(focusedAfterOneTab)
    expect(hiddenInputs).not.toContain(focusedAfterTwoTabs)
  })

  it('should stage files over two picks, skip a file already added and say so, and send each file once in the order staged', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    const sent = renderPicker()

    // Act — two files in one dialog, then the first again and a renamed copy of it in a second
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('one.har'),
      harFile('two.har'),
    ])
    await screen.findByRole('button', { name: continueLabel(2) })
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('one.har'),
      harFile('one (1).har', 'one.har'),
    ])
    const skipped = await screen.findByRole('status')
    await userEvent.click(screen.getByRole('button', { name: continueLabel(2) }))

    // Assert — the second dialog's files are skipped and named, and the batch sent holds each once
    expect(skipped.textContent).toContain(skippedDuplicatesMessage(['one.har', 'one (1).har']))
    expect(stagedNames()).toEqual(['one.har', 'two.har'])
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(sent[0]?.map(({ fileName }) => fileName)).toEqual(['one.har', 'two.har'])
  })

  it('should take away only the file whose Remove is pressed', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    const sent = renderPicker()
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('one.har'),
      harFile('two.har'),
    ])
    await screen.findByRole('button', { name: continueLabel(2) })

    // Act
    await userEvent.click(screen.getByRole('button', { name: removeFileLabel('one.har') }))
    await userEvent.click(screen.getByRole('button', { name: continueLabel(1) }))

    // Assert
    expect(stagedNames()).toEqual(['two.har'])
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(sent[0]?.map(({ fileName }) => fileName)).toEqual(['two.har'])
  })

  it('should move focus from a Remove to the next file’s, else the previous one’s, else the drop zone', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('a.har'),
      harFile('b.har'),
      harFile('c.har'),
    ])
    await screen.findByRole('button', { name: continueLabel(3) })
    const removeByKeyboard = async (fileName: string): Promise<string> => {
      screen.getByRole('button', { name: removeFileLabel(fileName) }).focus()
      await userEvent.keyboard('{Enter}')
      return document.activeElement?.getAttribute('aria-label') ?? ''
    }

    // Act
    const afterMiddle = await removeByKeyboard('b.har')
    const afterLast = await removeByKeyboard('c.har')
    await removeByKeyboard('a.har')

    // Assert
    expect({ afterMiddle, afterLast, afterOnly: document.activeElement }).toEqual({
      afterMiddle: removeFileLabel('c.har'),
      afterLast: removeFileLabel('a.har'),
      afterOnly: zone(),
    })
  })

  it('should keep the batch as it was sent while it is read, every way to change it disabled and a drop staging nothing', async () => {
    // Arrange — a file staged and a source file on the server
    serveArchives({
      pages: [{ sourceFiles: [{ id: 'archive-1', fileName: 'portal-session.har' }] }],
      harTextById: { 'archive-1': VALID_HAR },
    })
    const { rerender } = renderPickerAt(ReadStatus.NotAsked())
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('one.har'))
    await screen.findByRole('button', { name: continueLabel(1) })
    const row = await screen.findByRole('checkbox', { name: 'Select portal-session.har' })

    // Act — the batch is being read, and a file is dropped on the zone
    rerender(<StagingPicker readStatus={ReadStatus.Reading()} onContinue={() => undefined} />)
    fireEvent.drop(zone(), { dataTransfer: dataTransferOf(harFile('dropped.har')) })

    // Assert — the zone, Choose a folder, Remove and the row are disabled
    const isUnavailable = (control: HTMLElement): boolean =>
      control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true'
    const controls = (): readonly HTMLElement[] => [
      zone(),
      screen.getByRole('button', { name: 'Choose a folder' }),
      screen.getByRole('button', { name: removeFileLabel('one.har') }),
      row,
    ]
    expect(controls().map(isUnavailable)).toEqual([true, true, true, true])

    // Act — the read failed, and a file is chosen
    rerender(
      <StagingPicker
        readStatus={ReadStatus.Failed({ failure: PlanningFailure.FilesNotRead() })}
        onContinue={() => undefined}
      />
    )
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('chosen.har'))
    await screen.findByRole('button', { name: continueLabel(2) })

    // Assert — the batch can change again, and holds the file chosen, never the one dropped
    expect(controls().map(isUnavailable)).toEqual([false, false, false, false])
    expect(stagedNames()).toEqual(['one.har', 'chosen.har'])
  })

  it('should stage a whole folder through a directory input', async () => {
    // Arrange — a study arrives as a directory, not as files chosen by hand
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()

    // The input the folder button opens is a directory input from its first
    // paint — a file input would silently pick one file at a time.
    const folderInput = screen.getByLabelText('Import folder')
    expect(folderInput.hasAttribute('webkitdirectory')).toBe(true)

    // Act
    await userEvent.upload(folderInput, [harFile('one.har'), harFile('two.har')])

    // Assert — staged as a multi-file pick is
    await screen.findByRole('button', { name: continueLabel(2) })
    expect(stagedNames()).toEqual(['one.har', 'two.har'])
  })

  it('should leave a server row unticked and say so when it is the same file as one staged from this device', async () => {
    // Arrange — the server's source file carries the hash of the file chosen
    const chosenHar = harTextOf('chosen.har')
    const chosenHash = await Effect.runPromise(sha256Base64(new TextEncoder().encode(chosenHar)))
    serveArchives({
      pages: [{ sourceFiles: [{ id: 'archive-1', fileName: 'uploaded.har', hash: chosenHash }] }],
      harTextById: { 'archive-1': chosenHar },
    })
    const sent = renderPicker()
    const row = await screen.findByRole('checkbox', { name: 'Select uploaded.har' })
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('chosen.har'))
    await screen.findByRole('button', { name: continueLabel(1) })

    // Act
    await userEvent.click(row)
    const skipped = await screen.findByRole('status')
    await userEvent.click(screen.getByRole('button', { name: continueLabel(1) }))

    // Assert
    expect(skipped.textContent).toContain(skippedDuplicatesMessage(['uploaded.har']))
    expect(row).toHaveProperty('checked', false)
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(sent[0]?.map(({ fileName }) => fileName)).toEqual(['chosen.har'])
  })

  it('should name a skipped server row with no title as the list does, and say nothing skipped after a Remove', async () => {
    // Arrange — the server's source file has no title, and the hash of the file chosen
    const chosenHar = harTextOf('chosen.har')
    const chosenHash = await Effect.runPromise(sha256Base64(new TextEncoder().encode(chosenHar)))
    serveArchives({
      pages: [{ sourceFiles: [{ id: 'archive-1', hash: chosenHash }] }],
      harTextById: { 'archive-1': chosenHar },
    })
    renderPicker()
    const row = await screen.findByRole('checkbox', { name: `Select ${UNTITLED_LABEL}` })
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('chosen.har'),
      harFile('other.har'),
    ])
    await screen.findByRole('button', { name: continueLabel(2) })

    // Act
    await userEvent.click(row)
    const skipped = await screen.findByRole('status')
    const skippedText = skipped.textContent
    await userEvent.click(screen.getByRole('button', { name: removeFileLabel('other.har') }))

    // Assert
    expect(skippedText).toContain(skippedDuplicatesMessage([UNTITLED_LABEL]))
    expect(stagedNames()).toEqual(['chosen.har'])
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('should send every server row ticked in the one batch', async () => {
    // Arrange
    serveArchives({
      pages: [
        {
          sourceFiles: [
            { id: 'archive-1', fileName: 'first.har' },
            { id: 'archive-2', fileName: 'second.har' },
          ],
        },
      ],
      harTextById: { 'archive-1': VALID_HAR, 'archive-2': VALID_HAR },
    })
    const sent = renderPicker()
    await screen.findByRole('checkbox', { name: 'Select first.har' })

    // Act
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select first.har' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select second.har' }))
    await userEvent.click(screen.getByRole('button', { name: continueLabel(2) }))

    // Assert — one batch carrying both rows, what lets a re-picked study decode
    // as one. The names are the fetched source files' own: the list's rows are
    // titled by the search result, the batch by what the fetch read back.
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(sent[0]?.map(({ fileName }) => fileName).toSorted()).toEqual([
      'archive-1.har',
      'archive-2.har',
    ])
  })

  it('should list a file no format recognises as not recognised, leave it out of Continue’s count, and never send it', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    const sent = renderPicker()

    // Act — one real HAR and one text file, dropped together
    fireEvent.drop(zone(), {
      dataTransfer: dataTransferOf(
        harFile('good.har'),
        new File(['not a har'], 'notes.txt', { type: 'text/plain' })
      ),
    })
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))

    // Assert — both are listed, the HAR titled by its format and the text file
    // by its name, said to be not recognised; only the HAR is sent
    expect(stagedNames()).toEqual(['good.har', 'notes.txt'])
    expect(rowText(stagedRow('good.har'))).toEqual([formatRegistry.har.display.title, 'good.har'])
    expect(rowText(stagedRow('notes.txt'))).toEqual(['notes.txt', NOT_RECOGNISED_LINE])
    await waitFor(() => {
      expect(sent).toHaveLength(1)
    })
    expect(sent[0]?.map(({ fileName }) => fileName)).toEqual(['good.har'])
  })

  it('should disable Continue while it would send nothing', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()
    const nothingYet = screen.getByRole('button', { name: NOTHING_TO_CONTINUE_LABEL })

    // Act — a file no format recognises is all that is staged
    fireEvent.drop(zone(), {
      dataTransfer: dataTransferOf(new File(['not a har'], 'notes.txt', { type: 'text/plain' })),
    })
    await screen.findByText('notes.txt')

    // Assert
    expect(nothingYet).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: NOTHING_TO_CONTINUE_LABEL })).toHaveProperty(
      'disabled',
      true
    )
  })

  it('should hold Continue at the width of every label it can show, its count at the widest of as many digits', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    renderPicker()

    // Act
    await userEvent.upload(screen.getByLabelText('Import file'), [
      harFile('one.har'),
      harFile('two.har'),
    ])
    const continueButton = await screen.findByRole('button', { name: continueLabel(2) })

    // Assert
    expect({
      shown: continueButton.textContent,
      labels: continueButton.dataset['widestLabels']?.split('\n'),
      busyLabel: continueButton.dataset['widestBusyLabel'],
    }).toEqual({
      shown: continueLabel(2),
      labels: [NOTHING_TO_CONTINUE_LABEL, continueLabel(1), continueLabel(8)],
      busyLabel: READING_LABEL,
    })
  })

  it('should keep focus on Continue, busy and sending nothing, while the batch is read, then keep the batch and say so when the read fails', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    const sent: (readonly PickedFile.NamedBytes[])[] = []
    const send = (picks: readonly PickedFile.NamedBytes[]): void => {
      sent.push(picks)
    }
    const { rerender } = renderPickerAt(ReadStatus.NotAsked())
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('one.har'))
    const continueButton = await screen.findByRole('button', { name: continueLabel(1) })
    continueButton.focus()
    await userEvent.keyboard('{Enter}')

    // Act — the batch is being read, and Continue is pressed again
    rerender(<StagingPicker readStatus={ReadStatus.Reading()} onContinue={send} />)
    await userEvent.keyboard('{Enter}')

    // Assert — Continue is busy, says it is unavailable but is not disabled, keeps focus and sends nothing
    const reading = screen.getByRole<HTMLButtonElement>('button', { name: READING_LABEL })
    expect({
      busy: reading.getAttribute('aria-busy'),
      unavailable: reading.getAttribute('aria-disabled'),
      disabled: reading.disabled,
      focused: document.activeElement === reading,
      sent: sent.length,
    }).toEqual({ busy: 'true', unavailable: 'true', disabled: false, focused: true, sent: 0 })

    // Act — the read failed
    rerender(
      <StagingPicker
        readStatus={ReadStatus.Failed({ failure: PlanningFailure.FilesNotRead() })}
        onContinue={send}
      />
    )

    // Assert — the failure is said, the batch is still there, and Continue, still focused, sends it again
    expect(screen.getByRole('alert').textContent).toContain(
      readFailedMessage(PlanningFailure.FilesNotRead())
    )
    expect(stagedNames()).toEqual(['one.har'])
    // Continue stays busy until the batch it sent goes out, after the next paint.
    const again = await screen.findByRole('button', { name: continueLabel(1) })
    expect({
      busy: again.getAttribute('aria-busy'),
      unavailable: again.getAttribute('aria-disabled'),
      focused: document.activeElement === again,
    }).toEqual({ busy: 'false', unavailable: 'false', focused: true })
  })

  it('should offer Cancel import only while the batch is read, and move focus to Continue when the read is left', async () => {
    // Arrange
    serveArchives({ pages: [{ sourceFiles: [] }], harTextById: {} })
    let cancelled = 0
    const cancelImport = (): void => {
      cancelled += 1
    }
    const { rerender } = render(
      <StagingPicker
        readStatus={ReadStatus.NotAsked()}
        onContinue={() => undefined}
        onCancelImport={cancelImport}
      />,
      { wrapper: withQueryClient }
    )
    await userEvent.upload(screen.getByLabelText('Import file'), harFile('one.har'))
    await screen.findByRole('button', { name: continueLabel(1) })
    const offeredBeforeReading = screen.queryByRole('button', { name: CANCEL_IMPORT_LABEL })
    rerender(
      <StagingPicker
        readStatus={ReadStatus.Reading()}
        onContinue={() => undefined}
        onCancelImport={cancelImport}
      />
    )

    // Act
    await userEvent.click(screen.getByRole('button', { name: CANCEL_IMPORT_LABEL }))
    rerender(
      <StagingPicker
        readStatus={ReadStatus.NotAsked()}
        onContinue={() => undefined}
        onCancelImport={cancelImport}
      />
    )

    // Assert — Cancel import is gone, and focus is on Continue, the batch still there to send
    expect({
      offeredBeforeReading,
      cancelled,
      offeredAfter: screen.queryByRole('button', { name: CANCEL_IMPORT_LABEL }),
      focused: document.activeElement === screen.getByRole('button', { name: continueLabel(1) }),
      staged: stagedNames(),
    }).toEqual({
      offeredBeforeReading: null,
      cancelled: 1,
      offeredAfter: null,
      focused: true,
      staged: ['one.har'],
    })
  })

  it('should keep the batch, send nothing, and say so where the list does when a ticked source file cannot be fetched', async () => {
    // Arrange
    serveArchives({
      pages: [{ sourceFiles: [{ id: 'archive-1', fileName: 'portal-session.har' }] }],
      harTextById: {},
      unreadableIds: ['archive-1'],
    })
    const sent = renderPicker()
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Select portal-session.har' })
    )

    // Act
    screen.getByRole('button', { name: continueLabel(1) }).focus()
    await userEvent.keyboard('{Enter}')

    // Assert — the failure is said, and Continue keeps focus throughout the fetch
    expect((await screen.findByRole('alert')).textContent).toBe(SERVER_READ_ERROR)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: continueLabel(1) }))
    expect(screen.getByRole('checkbox', { name: 'Select portal-session.har' })).toHaveProperty(
      'checked',
      true
    )
    expect(screen.getByRole('button', { name: continueLabel(1) })).toHaveProperty('disabled', false)
    expect(sent).toHaveLength(0)
  })
})

// Helpers

/** Text as base64, the way the source file codec stores the file's bytes. */
const base64 = Schema.encodeSync(Schema.StringFromBase64)

/**
 * A real HAR `File`, for the OS-picker (`upload`) and drop paths, its HAR
 * created by `creatorName`, by default its name: files of different names
 * are different files unless they share a creator.
 */
const harFile = (name: string, creatorName: string = name): File =>
  new File([harTextOf(creatorName)], name, { type: 'application/json' })

/**
 * The picker as the screen holds it: the staged batch in state above it, at
 * `readStatus`, sending
 * Continue's batch to `onContinue`.
 */
const StagingPicker = ({
  readStatus,
  onContinue,
  onCancelImport = () => undefined,
}: {
  readonly readStatus: ReadStatus
  readonly onContinue: (picks: readonly PickedFile.NamedBytes[]) => void
  readonly onCancelImport?: () => void
}): JSX.Element => {
  const [batch, setBatch] = useState(StagedBatch.empty)
  return (
    <ImportFilePicker
      batch={batch}
      applyBatchChange={setBatch}
      readStatus={readStatus}
      onContinue={onContinue}
      onCancelImport={onCancelImport}
    />
  )
}

/** Renders the picker at `readStatus`, sending Continue's batches nowhere. */
const renderPickerAt = (readStatus: ReadStatus): ReturnType<typeof render> =>
  render(<StagingPicker readStatus={readStatus} onContinue={() => undefined} />, {
    wrapper: withQueryClient,
  })

/** Renders the picker before any read, and gives every batch Continue sends, in order. */
const renderPicker = (): (readonly PickedFile.NamedBytes[])[] => {
  const sent: (readonly PickedFile.NamedBytes[])[] = []
  render(
    <StagingPicker readStatus={ReadStatus.NotAsked()} onContinue={(picks) => sent.push(picks)} />,
    {
      wrapper: withQueryClient,
    }
  )
  return sent
}

/** The names of the files staged from this device, in the order listed. */
const stagedNames = (): readonly string[] =>
  screen
    .queryAllByRole('button', { name: /^Remove / })
    .map((remove) => remove.getAttribute('aria-label')?.replace(/^Remove /, '') ?? '')

/** What a staged row says, line by line, before its Remove. */
const rowText = (row: HTMLElement): readonly (string | null)[] =>
  Array.from(row.firstElementChild?.children ?? [], (line) => line.textContent)

/** The staged row of the file named `fileName`. */
const stagedRow = (fileName: string): HTMLElement => {
  const row = screen.getByRole('button', { name: removeFileLabel(fileName) }).closest('li')
  if (row === null) throw new Error(`no staged row for ${fileName}`)
  return row
}

/** The drop-and-pick zone button. */
const zone = (): HTMLElement =>
  screen.getByRole('button', { name: /Choose files, or drop them here/ })

/**
 * A `DataTransfer`-like carrying one or more files, enough for a synthesized
 * `drop`.
 *
 * @remarks
 * jsdom's `DataTransfer` does not populate `files` from `items.add`, so the drop
 * handler is fed a plain object whose `files` is the array `Array.from` reads —
 * a real drop of several files reaches the batch path the same way.
 */
const dataTransferOf = (...files: readonly File[]): { readonly files: readonly File[] } => ({
  files,
})

/** One source file `DocumentReference` wire, decodable and rowable. */
const sourceFileWire = (fields: {
  readonly id: string
  readonly fileName?: string
  readonly date?: string
  readonly harText?: string
  readonly hash?: string
}): unknown => {
  const coding = [{ system: WEB_TRACE_CODE_SYSTEM, code: HAR_ARCHIVE_CODE }]
  const iso = DateTime.formatIso(
    DateTime.unsafeFromDate(new Date(`${fields.date ?? '2026-08-13'}T10:00:00.000Z`))
  )
  return {
    resourceType: 'DocumentReference',
    id: fields.id,
    status: 'current',
    type: { coding },
    category: [{ coding }],
    meta: { lastUpdated: iso },
    content: [
      {
        attachment: {
          contentType: 'application/json',
          data: base64(fields.harText ?? '{"log":{"version":"1.2","entries":[]}}'),
          ...(fields.fileName === undefined ? {} : { title: fields.fileName }),
          ...(fields.hash === undefined ? {} : { hash: fields.hash }),
        },
      },
    ],
  }
}

const searchset = (resources: readonly unknown[], nextCursor?: string): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  entry: resources.map((resource) => ({ resource })),
  link:
    nextCursor === undefined
      ? []
      : [
          {
            relation: 'next',
            url: `${SERVER_URL}/DocumentReference?category=har-archive&_cursor=${nextCursor}`,
          },
        ],
})

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

/** The last path segment of a request URL — a resource's logical id on a GetById. */
const idFromUrl = (url: string): string => {
  const path = url.split('?')[0] ?? url
  const segments = path.split('/')
  return segments[segments.length - 1] ?? ''
}

/** A page the search returns: its source files and an optional next cursor. */
interface ArchivePageSpec {
  readonly sourceFiles: ReadonlyArray<{
    readonly id: string
    /** The attachment's `title`, when the source file carries one. */
    readonly fileName?: string
    readonly date?: string
    /** The attachment's `hash`, when the source file carries one. */
    readonly hash?: string
  }>
  readonly nextCursor?: string
}

/**
 * Serves the source file search and the per-id fetch off one stateless routing rule:
 * a request with a `category` param is a search (answered by page, keyed by
 * `_cursor` → page index), anything else is a GetById (answered by id, or
 * refused for an id in `unreadableIds`). The
 * runner carries the bearer token so the wire can be asserted.
 */
const serveArchives = (config: {
  readonly pages: readonly ArchivePageSpec[]
  readonly harTextById: Readonly<Record<string, string>>
  /** The ids whose GetById the server answers with a 500. */
  readonly unreadableIds?: readonly string[]
}): void => {
  const pageIndexOf = (token: string | undefined): number =>
    token === undefined ? 0 : Number(token.replace('cursor-', '')) - 1

  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      sentRequests.push(request)
      const params = Object.fromEntries(new URL(request.url).searchParams)
      if (params['category'] !== undefined) {
        const page = config.pages[pageIndexOf(params['_cursor'])]
        const wires = (page?.sourceFiles ?? []).map((one) => sourceFileWire(one))
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, jsonResponse(searchset(wires, page?.nextCursor)))
        )
      }
      const id = idFromUrl(request.url)
      if (config.unreadableIds?.includes(id) === true) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response('unavailable', { status: 500 }))
        )
      }
      const wire = sourceFileWire({ id, fileName: `${id}.har`, harText: config.harTextById[id] })
      return Effect.succeed(HttpClientResponse.fromWeb(request, jsonResponse(wire)))
    })
  )
  currentRunAuthed = smartRuntimeFor(
    new SmartConnection({
      fhirBaseUrl: decodeFhirBaseUrl(SERVER_URL),
      accessToken: Option.some(ACCESS_TOKEN),
      launchPatientId: Option.none(),
      grantedScopes: [],
    }),
    httpLayer
  ).runSmart
}

/** The search parameters of the nth recorded request, as a plain lookup. */
const paramsOf = (index: number): Readonly<Record<string, string | undefined>> => {
  const request = sentRequests[index]
  if (request === undefined) throw new Error(`no request recorded at index ${index}`)
  return Object.fromEntries(new URL(request.url).searchParams)
}

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
