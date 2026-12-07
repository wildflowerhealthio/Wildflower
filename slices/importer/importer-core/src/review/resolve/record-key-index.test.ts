import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PlacedResource, type RecordKey } from '../../domain/index.ts'
import {
  copyOf,
  detached,
  drBrown,
  NAMES,
  prescriptionWire,
  SOURCE,
  tyraA as tyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf } from '../../testing/resolve-plan.test-helpers.ts'
import { BINARY_URL } from './generated-import.test-helpers.ts'
import * as RecordKeyIndex from './record-key-index.ts'

/**
 * Covers which records of a plan a resource can reach: one test per thing
 * a resource can name a record by, and what names none.
 */

const keyOf = PlacedResource.recordKeyOf

/** A Practitioner keyed by the identifier Tyra's Patient is keyed by. */
const practitionerKeyedLikeTyra = copyOf(
  detached({
    resourceType: 'Practitioner',
    identifier: [{ system: SOURCE, value: 'tyra' }],
    name: [{ text: 'Dr. Tyra' }],
  }),
  'pr-tyra'
)

/** A Binary a source served at {@link BINARY_URL}. */
const binary = copyOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'b-1',
  'a.har',
  {
    sourceUrl: Option.some(new URL(BINARY_URL)),
  }
)

/** A source file Place filed under a derived id, with no identifier. */
const sourceFile = copyOf(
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
const TYRA_LITERAL = PlacedResource.provisionalLiteralOf(tyra)

/** The index of a plan of Tyra, the Practitioner keyed like her, Dr. Brown, the Binary and the source file. */
const index = RecordKeyIndex.fromPlan(
  planOf([tyra, practitionerKeyedLikeTyra, drBrown, binary, sourceFile])
)

/** The keys of the records a resource of the wire `fields` can reach in {@link index}. */
const reachedBy = (fields: object): readonly RecordKey.Type[] =>
  RecordKeyIndex.reachableFrom(index, detached(fields))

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

describe('RecordKeyIndex.reachableFrom', () => {
  it('should reach the record a reference names by its provisional literal', () => {
    // Act
    const reached = reachedBy(prescriptionNaming({ subject: { reference: SOURCE_FILE_LITERAL } }))

    // Assert
    expect(reached).toEqual([keyOf(sourceFile)])
  })

  it('should reach, beside the record a provisional literal names, the records its key identifier names, whatever their type', () => {
    // Act
    const reached = reachedBy(prescriptionNaming({ subject: { reference: TYRA_LITERAL } }))

    // Assert
    expect(reached).toEqual([keyOf(tyra), keyOf(practitionerKeyedLikeTyra)])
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
