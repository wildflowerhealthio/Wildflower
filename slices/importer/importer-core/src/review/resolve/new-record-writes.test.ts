import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { RecordKeyed } from '../../domain/index.ts'
import { fromLab } from '../../testing/combined-records.test-helpers.ts'
import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as NewRecordWrites from './new-record-writes.ts'

/**
 * Covers what is written for a record saved as new once other incoming
 * records are combined into it: its own new record carrying their
 * identifiers too, and nothing else of them.
 */

const THIRD_SOURCE = 'https://third.example/id'

/** Tyra saved as new under `p-new`, keyed by `lab-tyra`. */
const newTyra = stored({ ...tyraWire('lab-tyra', { gender: 'female' }), id: 'p-new' })

/** The identifiers `resource` carries, each as its system and value. */
const identifiersOf = (resource: FhirResourceWithId): readonly unknown[] =>
  resource.resourceType === 'Patient'
    ? resource.identifier.map(({ system, value }) => [system?.href, value])
    : []

describe('NewRecordWrites.withIdentifiersOf', () => {
  it('should add each qualified identifier the records combined in carry and it lacks, its own first, then theirs in merge order, once each', () => {
    // Arrange — the pharmacy's Tyra brings its own identifier and the lab's again, the clinic's its own and one with no system
    const combinedIn = [
      detached({
        ...tyraWire('rx-tyra', { telecom: [{ system: 'phone', value: '555-0100' }] }, OTHER_SOURCE),
        identifier: [
          { system: OTHER_SOURCE, value: 'rx-tyra' },
          { system: SOURCE, value: 'lab-tyra' },
        ],
      }),
      detached({
        ...tyraWire('clinic-tyra', {}, THIRD_SOURCE),
        identifier: [{ system: THIRD_SOURCE, value: 'clinic-tyra' }, { value: 'no-system' }],
      }),
    ]

    // Act
    const written = NewRecordWrites.withIdentifiersOf(newTyra, combinedIn)

    // Assert
    expect({ ...written, identifier: identifiersOf(written) }).toEqual({
      ...newTyra,
      identifier: [
        [SOURCE, 'lab-tyra'],
        [OTHER_SOURCE, 'rx-tyra'],
        [THIRD_SOURCE, 'clinic-tyra'],
      ],
    })
  })

  it('should give back the new record itself when the records combined in add no identifier, and for a type with no identifier element', () => {
    // Arrange
    const binary = stored({ resourceType: 'Binary', id: 'b-new', contentType: 'text/plain' })
    const otherBinary = detached({ resourceType: 'Binary', contentType: 'text/csv' })

    // Act
    const written = [
      NewRecordWrites.withIdentifiersOf(newTyra, []),
      NewRecordWrites.withIdentifiersOf(newTyra, [
        detached(tyraWire('lab-tyra', { gender: 'other' })),
      ]),
      NewRecordWrites.withIdentifiersOf(binary, [otherBinary]),
    ]

    // Assert
    expect(
      written.map((resource, index) => resource === [newTyra, newTyra, binary][index])
    ).toEqual([true, true, true])
  })
})

describe('NewRecordWrites.writeOf and writtenResourceFor', () => {
  it('should hold the new record with the identifiers added, beside the references it then holds, and nothing when none is added', () => {
    // Arrange — the pharmacy's identifier names its assigner
    const assigner = { reference: 'Organization/rexall', type: 'Organization' }
    const assignedByRexall = detached({
      ...tyraWire('rx-tyra', {}, OTHER_SOURCE),
      identifier: [{ system: OTHER_SOURCE, value: 'rx-tyra', assigner }],
    })

    // Act
    const writes = [
      NewRecordWrites.writeOf(newTyra, [assignedByRexall]),
      NewRecordWrites.writeOf(newTyra, [detached(tyraWire('lab-tyra'))]),
    ]

    // Assert
    expect(
      writes.map((write) =>
        Option.map(write, ({ written, references }) => ({
          identifiers: identifiersOf(written),
          references: references.map(({ path, reference }) => [path, reference.reference]),
        }))
      )
    ).toEqual([
      Option.some({
        identifiers: [
          [SOURCE, 'lab-tyra'],
          [OTHER_SOURCE, 'rx-tyra'],
        ],
        references: [['identifier[1].assigner', 'Organization/rexall']],
      }),
      Option.none(),
    ])
  })

  it('should read what is written for a record by its key, and nothing for a record it holds no write for', () => {
    // Arrange
    const write = Option.getOrThrow(
      NewRecordWrites.writeOf(newTyra, [detached(tyraWire('rx-tyra', {}, OTHER_SOURCE))])
    )
    const writes: NewRecordWrites.Type = HashMap.make([RecordKeyed.keyOf(fromLab), write])

    // Act
    const read = [
      NewRecordWrites.writtenResourceFor(writes, RecordKeyed.keyOf(fromLab)),
      NewRecordWrites.writtenResourceFor(NewRecordWrites.empty, RecordKeyed.keyOf(fromLab)),
    ]

    // Assert
    expect({ read, values: NewRecordWrites.toValues(writes) }).toEqual({
      read: [Option.some(write.written), Option.none()],
      values: [write],
    })
  })
})
