import { describe, expect, it } from 'vite-plus/test'

import { formatKinds, formatRegistry } from '../../formats/index.ts'
import { detached } from '../../testing/import-plan.test-helpers.ts'
import { namesNoPatient } from './names-no-patient.ts'

/** Covers that a source file, which names no patient, is never one the reviewer is asked about. */

describe('namesNoPatient', () => {
  it('should never ask about a source file, of any format', () => {
    // Arrange
    const sourceFiles = formatKinds.map((kind) =>
      detached({
        resourceType: 'DocumentReference',
        status: 'current',
        category: [{ coding: [formatRegistry[kind].sourceFileFormat.coding] }],
        content: [],
      })
    )

    // Act / Assert
    expect(sourceFiles.map(namesNoPatient)).toEqual(formatKinds.map(() => false))
  })
})
