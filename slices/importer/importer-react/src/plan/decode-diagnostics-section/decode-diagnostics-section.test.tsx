import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { DecodeDiagnostics, DecodeDiagnosticsText } from '@wildflowerhealthio/importer-core/domain'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { emptyPickedFile, readUnderDefaultSettings } from '../plan.test-helpers.ts'
import {
  COPIED_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_REFUSED,
  DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
  DECODE_DIAGNOSTICS_PURPOSE,
  DECODE_DIAGNOSTICS_TITLE,
} from '../wording/plan-text.ts'
import { DecodeDiagnosticsSection } from './decode-diagnostics-section.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** A question answered with two `yes`, expecting nothing. */
const ANSWERED_FILLS_AGREE = DecodeDiagnosticQuestion.ask(
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'test/fills-agree',
      asks: 'Does each fill agree across the two feeds?',
      tells: 'Whether the merge keeps the right fill.',
    }),
    () => new Map([[DecodeDiagnosticQuestion.YES, 2]])
  ),
  null
)

/** A capture whose decode answered one question: {@link ANSWERED_FILLS_AGREE}. */
const ANSWERED_CAPTURE = readUnderDefaultSettings(
  { format: 'har', pickedFiles: [emptyPickedFile(0, 'a.har')] },
  [],
  [],
  [ANSWERED_FILLS_AGREE]
)

/** The text the section shows and copies for {@link ANSWERED_CAPTURE}. */
const EXPECTED_TEXT = DecodeDiagnosticsText.of(
  DecodeDiagnostics.of({ fileSets: [ANSWERED_CAPTURE], unreadableFiles: [] })
)

describe('DecodeDiagnosticsSection', () => {
  it('folds the diagnostics under their title, and once unfolded says what they are for above Copy, which copies their text and then reads Copied', async () => {
    // Arrange
    const writeText = vi.fn(async (_text: string): Promise<void> => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(
      <DecodeDiagnosticsSection batch={{ fileSets: [ANSWERED_CAPTURE], unreadableFiles: [] }} />
    )
    const foldLine = screen.getByRole('button', { name: new RegExp(DECODE_DIAGNOSTICS_TITLE) })
    const whileFolded = {
      expanded: foldLine.getAttribute('aria-expanded'),
      copyShown: screen.queryByRole('button', { name: COPY_DECODE_DIAGNOSTICS_LABEL }) !== null,
    }

    // Act
    await userEvent.click(foldLine)
    const purpose = screen.getByText(DECODE_DIAGNOSTICS_PURPOSE)
    const copy = screen.getByRole('button', { name: COPY_DECODE_DIAGNOSTICS_LABEL })
    await userEvent.click(copy)
    await screen.findByText(DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT)

    // Assert
    expect({
      whileFolded,
      expanded: foldLine.getAttribute('aria-expanded'),
      purposeAboveCopy: Boolean(
        purpose.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
      shown: screen.getByText(/test\/fills-agree/).textContent,
      copied: writeText.mock.calls,
      copyLabel: copy.textContent,
      announced: screen.getByRole('status').textContent,
      refusedShown: screen.queryByText(COPY_DECODE_DIAGNOSTICS_REFUSED) !== null,
    }).toEqual({
      whileFolded: { expanded: 'false', copyShown: false },
      expanded: 'true',
      purposeAboveCopy: true,
      shown: EXPECTED_TEXT,
      copied: [[EXPECTED_TEXT]],
      copyLabel: COPIED_DECODE_DIAGNOSTICS_LABEL,
      announced: DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
      refusedShown: false,
    })
  })

  it('highlights the unexpected answers and nothing else, in the text it copies', async () => {
    // Arrange
    const asked = DecodeDiagnosticQuestion.make({
      id: 'test/dates-read',
      asks: 'Does each date read?',
      tells: 'Whether a date is lost.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    })
    const capture = readUnderDefaultSettings(
      { format: 'har', pickedFiles: [emptyPickedFile(0, 'a.har')] },
      [],
      [],
      [
        ANSWERED_FILLS_AGREE,
        DecodeDiagnosticQuestion.ask(
          DecodeDiagnosticQuestion.answerable(
            asked,
            () =>
              new Map([
                [DecodeDiagnosticQuestion.YES, 5],
                [DecodeDiagnosticQuestion.NO, 3],
              ])
          ),
          null
        ),
      ]
    )
    render(<DecodeDiagnosticsSection batch={{ fileSets: [capture], unreadableFiles: [] }} />)

    // Act
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(DECODE_DIAGNOSTICS_TITLE) })
    )
    const highlighted = screen.getByText(/test\/dates-read/)

    // Assert
    expect({
      element: highlighted.tagName,
      highlighted: highlighted.textContent,
      shown: highlighted.parentElement?.textContent,
    }).toEqual({
      element: 'MARK',
      highlighted: [
        '1 unexpected answer',
        '',
        'test/dates-read (har)',
        '  Does each date read?',
        '  unexpected: no 3',
        '  expected: yes 5',
      ].join('\n'),
      shown: DecodeDiagnosticsText.of(
        DecodeDiagnostics.of({ fileSets: [capture], unreadableFiles: [] })
      ),
    })
  })

  it('says above Copy that the copy failed when the clipboard refuses, and keeps Copy as it was', async () => {
    // Arrange
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (): Promise<void> => Promise.reject(new Error('refused')) },
    })
    render(
      <DecodeDiagnosticsSection batch={{ fileSets: [ANSWERED_CAPTURE], unreadableFiles: [] }} />
    )
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(DECODE_DIAGNOSTICS_TITLE) })
    )
    const copy = screen.getByRole('button', { name: COPY_DECODE_DIAGNOSTICS_LABEL })

    // Act
    await userEvent.click(copy)
    const refused = await screen.findByText(COPY_DECODE_DIAGNOSTICS_REFUSED)

    // Assert
    expect({
      refusedAboveCopy: Boolean(
        refused.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
      alerted: screen.getByRole('alert').textContent?.includes(COPY_DECODE_DIAGNOSTICS_REFUSED),
      copyLabel: copy.textContent,
      announced: screen.getByRole('status').textContent,
    }).toEqual({
      refusedAboveCopy: true,
      alerted: true,
      copyLabel: COPY_DECODE_DIAGNOSTICS_LABEL,
      announced: '',
    })
  })
})
