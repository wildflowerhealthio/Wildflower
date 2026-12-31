import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { BINARY_URL } from '../../review/resolve/generated-import.test-helpers.ts'
import {
  fileSetRecordOf,
  detached,
  drBrown,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  tyraA as tyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf } from '../../testing/resolve-plan.test-helpers.ts'
import type * as ImportPlan from '../plan/import-plan.ts'
import * as FileSetRecord from './file-set-record.ts'
import * as RecordKeyIndex from './record-key-index.ts'
import type * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * Covers which records of a plan a resource can reach, and which record
 * each of its references names: one test per thing a resource can name a
 * record by, and what names none.
 */

const keyOf = RecordKeyed.keyOf

/** The record key index of `plan`'s records and the records it names by identifier. */
const indexOf = (plan: ImportPlan.Type): RecordKeyIndex.Type =>
  RecordKeyIndex.make({
    records: plan.entries.map(({ record }) => record),
    named: plan.recordReferences.named,
    shared: plan.recordReferences.shared,
  })

/** A Practitioner keyed by the identifier Tyra's Patient is keyed by. */
const practitionerKeyedLikeTyra = fileSetRecordOf(
  detached({
    resourceType: 'Practitioner',
    identifier: [{ system: SOURCE, value: 'tyra' }],
    name: [{ text: 'Dr. Tyra' }],
  }),
  'pr-tyra'
)

/** A Binary a source served at {@link BINARY_URL}. */
const binary = fileSetRecordOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'b-1',
  'a.har',
  {
    sourceUrl: Option.some(new URL(BINARY_URL)),
  }
)

/** A source file Place filed under a derived id, with no identifier. */
const sourceFile = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    status: 'current',
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  'source-file',
  'a.har',
  { provisionalId: { _tag: 'Derived', id: 'source-file-id' } }
)

const SOURCE_FILE_LITERAL = 'DocumentReference/source-file-id'
const TYRA_LITERAL = FileSetRecord.provisionalLiteralOf(tyra)

/** An identifier two records carry beside the ones they are keyed by. */
const SHARED = { system: OTHER_SOURCE, value: 'shared' }

/** The index of a plan of Tyra, the Practitioner keyed like her, Dr. Brown, the Binary and the source file. */
const index = indexOf(planOf([tyra, practitionerKeyedLikeTyra, drBrown, binary, sourceFile]))

/** The keys of the records a resource of the wire `fields` can reach in {@link index}. */
const reachedBy = (fields: object): readonly RecordKey.Type[] =>
  RecordKeyIndex.reachableFrom(index, Option.none(), detached(fields))

/** A prescription's wire naming its requester by a name no record carries, with `fields` over it. */
const prescriptionNaming = (fields: object): object => ({
  ...prescriptionWire('rx-9', { system: NAMES, value: 'Dr. Nobody' }),
  subject: { display: 'Someone' },
  ...fields,
})

/** A document's wire, its one attachment `attachment`, with `fields` over it. */
const documentHolding = (attachment: object, fields: object = {}): object => ({
  resourceType: 'DocumentReference',
  status: 'current',
  content: [{ attachment: { contentType: 'text/plain', ...attachment } }],
  ...fields,
})

describe('RecordKeyIndex.make', () => {
  it('should throw on two records written under one provisional literal, a defect, as their import is planned', () => {
    // Arrange
    const sharingTheLiteral = fileSetRecordOf(sourceFile.resource, 'source-file', 'b.har', {
      provisionalId: sourceFile.provisionalId,
    })

    // Act
    const planning = (): ImportPlan.Type => planOf([sourceFile, sharingTheLiteral])

    // Assert
    expect(planning).toThrow(
      `Two records of the import share the provisional literal ${SOURCE_FILE_LITERAL}`
    )
  })
})

describe('RecordKeyIndex.reachableFrom', () => {
  it('should reach the record a reference names by its provisional literal', () => {
    // Act
    const reached = reachedBy(prescriptionNaming({ subject: { reference: SOURCE_FILE_LITERAL } }))

    // Assert
    expect(reached).toEqual([keyOf(sourceFile)])
  })

  it('should reach the record a provisional literal names, and none its key identifier names', () => {
    // Act
    const reached = reachedBy(prescriptionNaming({ subject: { reference: TYRA_LITERAL } }))

    // Assert
    expect(reached).toEqual([keyOf(tyra)])
  })

  it('should reach the record a reference names by its source URL, however the URL is spelt', () => {
    // Act
    const reached = [BINARY_URL, 'HTTPS://SOURCE.example:443/fhir/Binary/b-1'].map((literal) =>
      reachedBy(prescriptionNaming({ supportingInformation: [{ reference: literal }] }))
    )

    // Assert
    expect(reached).toEqual([[keyOf(binary)], [keyOf(binary)]])
  })

  it('should reach every record a reference’s qualified identifier names, whatever type the reference states', () => {
    // Act
    const reached = reachedBy(
      prescriptionNaming({
        subject: { type: 'Group', identifier: { system: SOURCE, value: 'tyra' } },
      })
    )

    // Assert
    expect(reached).toEqual([keyOf(tyra), keyOf(practitionerKeyedLikeTyra)])
  })

  it('should reach nothing by an identifier with no system', () => {
    // Act
    const reached = reachedBy(
      prescriptionNaming({ subject: { type: 'Patient', identifier: { value: 'tyra' } } })
    )

    // Assert
    expect(reached).toEqual([])
  })

  it('should reach the record an attachment’s URL names by its source URL', () => {
    // Act
    const reached = reachedBy(documentHolding({ url: BINARY_URL }))

    // Assert
    expect(reached).toEqual([keyOf(binary)])
  })

  it('should reach the record `meta.source` names by its provisional literal', () => {
    // Act
    const reached = reachedBy({ ...tyraWire('someone'), meta: { source: SOURCE_FILE_LITERAL } })

    // Assert
    expect(reached).toEqual([keyOf(sourceFile)])
  })

  it('should reach nothing from a resource that names no record of the plan', () => {
    // Act
    const reached = reachedBy(
      prescriptionNaming({
        subject: { reference: 'Patient/elsewhere' },
        supportingInformation: [{ reference: 'https://source.example/fhir/Binary/other' }],
      })
    )

    // Assert
    expect(reached).toEqual([])
  })

  it('should give a record reached in several ways once', () => {
    // Act
    const reached = reachedBy(
      documentHolding(
        { url: BINARY_URL },
        {
          subject: { reference: TYRA_LITERAL },
          author: [{ type: 'Practitioner', identifier: { system: SOURCE, value: 'tyra' } }],
          context: { related: [{ reference: BINARY_URL }] },
        }
      )
    )

    // Assert
    expect(reached).toEqual([keyOf(tyra), keyOf(practitionerKeyedLikeTyra), keyOf(binary)])
  })
})

/** Two Patients keyed apart that both carry one more identifier, which the plan names neither by. */
const twinsSharing = [
  fileSetRecordOf(
    detached(tyraWire('ann', { identifier: [{ system: SOURCE, value: 'ann' }, SHARED] })),
    'ann'
  ),
  fileSetRecordOf(
    detached(tyraWire('bea', { identifier: [{ system: SOURCE, value: 'bea' }, SHARED] })),
    'bea'
  ),
]

/** The key of the record each reference of a resource of the wire `fields` names in `recordKeyIndex`, by its path. */
const namedBy = (
  fields: object,
  recordKeyIndex: RecordKeyIndex.Type = index,
  holder: RecordKeyIndex.Holder = Option.none()
): Readonly<Record<string, RecordKey.Type>> =>
  Object.fromEntries(RecordKeyIndex.namedRecordKeysIn(recordKeyIndex, holder, detached(fields)))

describe('RecordKeyIndex.namedRecordKeysIn', () => {
  it('should name the record written under a provisional literal, and none its key identifier names', () => {
    // Act
    const named = namedBy(prescriptionNaming({ subject: { reference: TYRA_LITERAL } }))

    // Assert
    expect(named).toEqual({ subject: keyOf(tyra) })
  })

  it('should name the record read from a source URL, however the URL is spelt', () => {
    // Act
    const named = namedBy(
      prescriptionNaming({
        supportingInformation: [
          { reference: BINARY_URL },
          { reference: 'HTTPS://SOURCE.example:443/fhir/Binary/b-1' },
        ],
      })
    )

    // Assert
    expect(named).toEqual({
      'supportingInformation[0]': keyOf(binary),
      'supportingInformation[1]': keyOf(binary),
    })
  })

  it('should name by a logical reference the one record of its type the plan names by it', () => {
    // Act
    const named = namedBy(
      documentHolding(
        {},
        {
          subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
          author: [{ type: 'Practitioner', identifier: { system: SOURCE, value: 'tyra' } }],
        }
      )
    )

    // Assert
    expect(named).toEqual({ subject: keyOf(tyra), 'author[0]': keyOf(practitionerKeyedLikeTyra) })
  })

  it('should name nothing by an identifier no record of its type carries, or that the plan names no record by', () => {
    // Arrange
    const twinsIndex = indexOf(planOf(twinsSharing))

    // Act
    const named = [
      namedBy(
        prescriptionNaming({
          subject: { type: 'Group', identifier: { system: SOURCE, value: 'tyra' } },
        })
      ),
      namedBy(prescriptionNaming({ subject: { type: 'Patient', identifier: SHARED } }), twinsIndex),
    ]

    // Assert
    expect(named).toEqual([{}, {}])
  })

  it('should name, by an identifier several records carry, the only one the holder’s own file set holds, and none when it holds several or none, or the holder’s own resource does not hold the reference', () => {
    // Arrange — the lab's Tyra is also in a second lab file, and one file holds two who share the number
    const carrying = (value: string, fileName: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached(tyraWire(value, { identifier: [{ system: SOURCE, value }, SHARED] })),
        value,
        fileName
      )
    const lab = carrying('lab-tyra', 'lab.pdf')
    const peopleIndex = indexOf(
      planOf([
        lab,
        carrying('lab-tyra', 'lab-again.pdf'),
        carrying('clinic-tyra', 'clinic.har'),
        carrying('twin', 'family.har'),
        carrying('other-twin', 'family.har'),
      ])
    )
    const naming = prescriptionNaming({ subject: { type: 'Patient', identifier: SHARED } })
    const heldIn = (fileName: string, resource: object = naming): RecordKeyIndex.Holder =>
      Option.some(fileSetRecordOf(detached(resource), 'rx-9', fileName))

    // Act
    const read = [
      heldIn('lab.pdf'),
      heldIn('lab-again.pdf'),
      heldIn('family.har'),
      heldIn('pharmacy.har'),
      heldIn('lab.pdf', prescriptionNaming({})),
      Option.none(),
    ].map((holder) => ({
      named: namedBy(naming, peopleIndex, holder),
      reached: RecordKeyIndex.reachableFrom(peopleIndex, holder, detached(naming)).length,
    }))

    // Assert
    const labNamed = { named: { subject: keyOf(lab) }, reached: 1 }
    const noneNamed = { named: {}, reached: 4 }
    expect(read).toEqual([labNamed, labNamed, noneNamed, noneNamed, noneNamed, noneNamed])
  })

  it('should name by a literal before an identifier the reference also states', () => {
    // Act
    const named = namedBy(
      documentHolding(
        {},
        {
          author: [
            {
              reference: SOURCE_FILE_LITERAL,
              type: 'Practitioner',
              identifier: { system: SOURCE, value: 'tyra' },
            },
          ],
        }
      )
    )

    // Assert
    expect(named).toEqual({ 'author[0]': keyOf(sourceFile) })
  })

  it('should name nothing by a literal no record is written under or read from', () => {
    // Act
    const named = namedBy(prescriptionNaming({ subject: { reference: 'Patient/elsewhere' } }))

    // Assert
    expect(named).toEqual({})
  })
})
