import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { copyOf, detached, entryOf, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as Suggestion from '../plan/suggestion.ts'
import * as RecordDesignation from './record-designation.ts'

/**
 * Covers the designation of a record, asked of a copy of it and of a value
 * that holds the record.
 */

describe('RecordDesignation.designationOf', () => {
  it('should give a copy its own designation, and a plan entry that of the copy that prevails', () => {
    // Arrange — a placeholder, then the decoded copy, which prevails
    const placeholder = copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', 'a.har', {
      isPlaceholder: true,
      designation: 'Patient (a.har/rx-1#placeholder)',
    })
    const decoded = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf', {
      designation: 'Patient/p',
    })
    const entry = entryOf(
      [decoded, placeholder],
      Suggestion.make(Option.none(), Suggestion.NoMatch())
    )

    // Act
    const designations = [placeholder, decoded, entry.record, entry].map(
      RecordDesignation.designationOf
    )

    // Assert
    expect(designations).toEqual([
      'Patient (a.har/rx-1#placeholder)',
      'Patient/p',
      'Patient/p',
      'Patient/p',
    ])
  })
})
