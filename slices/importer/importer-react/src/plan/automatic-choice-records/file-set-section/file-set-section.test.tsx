import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import { defaultFormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import { planOfEntries } from '../../plan.test-helpers.ts'
import { routineNotesLine } from '../../wording/plan-text.ts'
import type * as AutomaticChoiceSections from '../automatic-choice-sections.ts'
import { FileSetSection } from './file-set-section.tsx'

afterEach(cleanup)

/** A capture with no rows, whose decode noted a response it could not read and two pages no importer reads. */
const NOTED_CAPTURE: AutomaticChoiceSections.FileSet = {
  origin: FileSetOrigin.fromPickedFiles('har', [
    { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() },
  ]),
  format: 'har',
  rowsByResourceType: [],
  notes: [
    FileSetNote.routine('Matched no importer: https://example.test/sign-in'),
    FileSetNote.attentionNeeded('Could not be parsed and will not import: https://example.test/x'),
    FileSetNote.routine('Matched no importer: https://example.test/home'),
  ],
  formatFileSets: 1,
}

describe('FileSetSection', () => {
  it('shows a note that needs attention as a line, and folds its routine notes until unfolded', async () => {
    // Arrange
    renderInPlanContexts(
      <FileSetSection
        fileSet={NOTED_CAPTURE}
        settings={defaultFormatSettings}
        now={DateTime.unsafeMake('2026-12-09T12:00:00Z')}
        plan={planOfEntries([])}
      />
    )
    const section = screen.getByRole('region', { name: 'HAR archive a.har' })
    const listedNotes = (): readonly (string | null)[] =>
      within(section)
        .getAllByRole('listitem')
        .map((note) => note.textContent)
    const folded = listedNotes()

    // Act
    await userEvent.click(
      within(section).getByRole('button', { name: new RegExp(routineNotesLine(2), 'u') })
    )

    // Assert
    expect({ folded, unfolded: listedNotes() }).toEqual({
      folded: ['Could not be parsed and will not import: https://example.test/x'],
      unfolded: [
        'Could not be parsed and will not import: https://example.test/x',
        'Matched no importer: https://example.test/sign-in',
        'Matched no importer: https://example.test/home',
      ],
    })
  })
})
