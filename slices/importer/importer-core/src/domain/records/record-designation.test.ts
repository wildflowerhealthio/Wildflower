import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  fileSetRecordOf,
  detached,
  entryOf,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as Suggestion from '../plan/suggestion.ts'
import * as RecordDesignation from './record-designation.ts'

/**
 * Covers the designation of a record, asked of a file-set record of it and of a value
 * that holds the record.
 */

describe('RecordDesignation.designationOf', () => {
  it('should give a file-set record its own designation, and a plan entry that of the file-set record that prevails', () => {
    // Arrange — an implied file-set record, then the decoded file-set record, which prevails
    const implied = fileSetRecordOf(detached(tyraWire('tyra')), 'rx-1#placeholder', 'a.har', {
      isImplied: true,
      designation: 'Patient (a.har/rx-1#placeholder)',
    })
    const decoded = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf', {
      designation: 'Patient/p',
    })
    const entry = entryOf([implied, decoded], () =>
      Suggestion.make(Option.none(), Suggestion.NoMatch())
    )

    // Act
    const designations = [implied, decoded, entry.record, entry].map(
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
