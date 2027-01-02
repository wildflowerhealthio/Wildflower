import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import {
  LogicalReference,
  ResourceReferences,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, FastCheck as fc, HashMap, Option, Order } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type IncomingRecord,
  IncomingResource,
  FileSetMember,
  FileSetRecord,
  type RecordKey,
  RecordKeyIndex,
  RecordKeyed,
  RecordReferences,
} from '../../domain/index.ts'
import {
  fileSetRecordOf,
  detached,
  drBrownWire,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'

const prescription = fileSetRecordOf(
  detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' })),
  'rx-1'
)
const drBrown = fileSetRecordOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', {
  isImplied: true,
})

const HCN = 'https://health-card.example/hcn'
const hcn = { system: HCN, value: '3648223849' }

/** Tyra's Patient as `fileName` holds her under `batchScopedKey`, carrying `identifier`. */
const tyraCarrying = (
  identifier: readonly object[],
  batchScopedKey: string,
  fileName: string,
  fields: object = {}
): FileSetRecord.Type =>
  fileSetRecordOf(detached(tyraWire('tyra', { identifier, ...fields })), batchScopedKey, fileName)

/** The lab file's Observation, its `subject` Tyra by her health card number alone. */
const labObservation = fileSetRecordOf(
  detached({
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value: 'a1c-1' }],
    status: 'final',
    code: { text: 'A1c' },
    subject: { type: 'Patient', identifier: hcn, display: 'Tyra Ashford' },
  }),
  'a1c-1',
  'lab.pdf'
)

/** The EHR file's Tyra: keyed in the source's system, carrying her health card number too. */
const ehrTyra = tyraCarrying([{ system: SOURCE, value: 'tyra' }, hcn], 'tyra', 'ehr.har')

/** What `fileSetRecords` reference: the batch-scoped keys of the referenced records' first file-set records, and how many references are external. */
const referencesOf = (
  fileSetRecords: readonly FileSetRecord.Type[]
): { readonly referenced: readonly string[]; readonly external: number } => {
  const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)
  return {
    referenced: records
      .filter(({ key }) => RecordReferences.isReferenced(references, key))
      .map(({ batchScopedKeys: [first] }) => first),
    external: references.external.length,
  }
}

describe('groupFileSetRecords, the references between records', () => {
  it('should find the records another record references and the references that name no record', () => {
    // Arrange
    const fileSetRecords = [prescription, drBrown]
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DecodedResource.firstIdentifierOf(detached(tyraWire('tyra'))))
    )

    // Act
    const references = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect({
      referenced: [...HashMap.keys(references.referrers)],
      external: references.external.map(LogicalReference.key),
    }).toEqual({
      referenced: [RecordKeyed.keyOf(drBrown)],
      external: [LogicalReference.key(tyraReference)],
    })
  })

  it('should find a record referenced by an identifier other than its key', () => {
    // Arrange
    const brownByLicence = fileSetRecordOf(
      detached({
        ...drBrownWire,
        identifier: [...drBrownWire.identifier, { system: SOURCE, value: 'licence-7' }],
      }),
      'brown'
    )
    const byLicence = fileSetRecordOf(
      detached(prescriptionWire('rx-2', { system: SOURCE, value: 'licence-7' })),
      'rx-2'
    )

    // Act
    const references = groupFileSetRecords([byLicence, brownByLicence]).recordReferences

    // Assert
    expect([...HashMap.keys(references.referrers)]).toEqual([RecordKeyed.keyOf(brownByLicence)])
  })

  it('should hold the record key index the referrers were read through, which names the record a reference names', () => {
    // Arrange
    const fileSetRecords = [prescription, drBrown]

    // Act
    const references = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect([
      ...HashMap.values(
        RecordKeyIndex.namedRecordKeysIn(references.recordKeyIndex, prescription.resource)
      ),
    ]).toEqual([RecordKeyed.keyOf(drBrown)])
  })

  it('should name the person a reference’s own file set only names, not the one another file set holds under the same identifier', () => {
    // Arrange
    const impliedTyra = fileSetRecordOf(
      detached({ resourceType: 'Patient', identifier: [hcn], name: [{ text: 'Tyra Ashford' }] }),
      'a1c-1#placeholder',
      'lab.pdf',
      { isImplied: true }
    )

    // Act
    const references = referencesOf([ehrTyra, labObservation, impliedTyra])

    // Assert
    expect(references).toEqual({ referenced: ['lab.pdf/a1c-1#placeholder'], external: 0 })
  })

  it('should name the decoded record carrying a reference’s identifier over the implied record the reference names, when they are no person’s', () => {
    // Arrange
    const byNumber = { system: SOURCE, value: 'org-7' }
    const pharmacyHeld = fileSetRecordOf(
      detached({
        resourceType: 'Organization',
        name: 'Rexall',
        identifier: [{ system: OTHER_SOURCE, value: 'rexall' }, byNumber],
      }),
      'org',
      'ehr.har'
    )
    const pharmacyImplied = fileSetRecordOf(
      detached({ resourceType: 'Organization', identifier: [byNumber] }),
      'branch#placeholder',
      'lab.pdf',
      { isImplied: true }
    )
    const branch = fileSetRecordOf(
      detached({
        resourceType: 'Organization',
        identifier: [{ system: SOURCE, value: 'branch' }],
        partOf: { type: 'Organization', identifier: byNumber },
      }),
      'branch',
      'lab.pdf'
    )

    // Act
    const references = referencesOf([pharmacyHeld, pharmacyImplied, branch])

    // Assert
    expect(references).toEqual({ referenced: ['ehr.har/org'], external: 0 })
  })

  it('should name, of several decoded records carrying a reference’s identifier, the one the reference’s own file set holds', () => {
    // Arrange
    const pharmacyTyra = tyraCarrying(
      [{ system: OTHER_SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'pharmacy.har'
    )
    const labTyra = tyraCarrying([hcn], 'patient', 'lab.pdf')
    const bySourceTyra = observationAbout('in-import', { system: SOURCE, value: 'tyra' })

    // Act
    const references = referencesOf([ehrTyra, pharmacyTyra, labTyra, labObservation, bySourceTyra])

    // Assert
    expect(references).toEqual({
      referenced: ['ehr.har/tyra', 'lab.pdf/patient'],
      external: 0,
    })
  })

  it('should name none of several decoded records when a reference’s own file set holds none of them, and not count it as external', () => {
    // Arrange
    const pharmacyTyra = tyraCarrying(
      [{ system: OTHER_SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'pharmacy.har'
    )

    // Act
    const references = referencesOf([ehrTyra, pharmacyTyra, labObservation])

    // Assert
    expect(references).toEqual({ referenced: [], external: 0 })
  })

  it('should not count a record naming itself by an identifier it shares as referenced by itself', () => {
    // Arrange
    const selfNamingEhrTyra = tyraCarrying(
      [{ system: SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'ehr.har',
      {
        link: [{ type: 'seealso', other: { type: 'Patient', identifier: hcn } }],
      }
    )
    const impliedTyra = fileSetRecordOf(
      detached({ resourceType: 'Patient', identifier: [hcn], name: [{ text: 'Tyra Ashford' }] }),
      'a1c-1#placeholder',
      'lab.pdf',
      { isImplied: true }
    )
    const fileSetRecords = [selfNamingEhrTyra, labObservation, impliedTyra]

    // Act
    const references = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect(
      [selfNamingEhrTyra, impliedTyra].map((fileSetRecord) =>
        RecordReferences.referrersOf(references, RecordKeyed.keyOf(fileSetRecord))
      )
    ).toEqual([[], [RecordKeyed.keyOf(labObservation)]])
  })

  it('should name each record by every qualified identifier only it carries, and neither record by one both carry', () => {
    // Arrange
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra')
    const twin = fileSetRecordOf(
      detached(
        tyraWire('twin', {
          identifier: [
            { system: OTHER_SOURCE, value: 'twin' },
            { system: SOURCE, value: 'tyra' },
            hcn,
          ],
        })
      ),
      'twin'
    )

    // Act
    const references = groupFileSetRecords([tyra, twin]).recordReferences

    // Assert
    expect(
      references.named.map(({ logicalReference, key }) => ({
        value: logicalReference.identifier[0].value,
        key,
      }))
    ).toEqual([
      { value: 'twin', key: RecordKeyed.keyOf(twin) },
      { value: hcn.value, key: RecordKeyed.keyOf(twin) },
    ])
  })

  it('should not count a record naming itself as referenced', () => {
    // Arrange
    const selfNaming = fileSetRecordOf(
      detached(
        tyraWire('tyra', {
          link: [
            {
              type: 'seealso',
              other: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
            },
          ],
        })
      ),
      'tyra'
    )

    // Act
    const references = groupFileSetRecords([selfNaming]).recordReferences

    // Assert
    expect({
      referenced: HashMap.size(references.referrers),
      external: references.external.length,
    }).toEqual({ referenced: 0, external: 0 })
  })
})

/** An Observation keyed by `value`, its `subject` the Patient keyed by `subject` under the source's system. */
const observationAbout = (value: string, subject: object, fileName = 'a.har'): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value }],
      status: 'final',
      code: { text: 'A1c' },
      subject: { type: 'Patient', identifier: subject },
    }),
    value,
    fileName
  )

/** A lab file's Patient with no source record id, as LifeLabs writes one: named by her health card number alone. */
const labPatientOf = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({ resourceType: 'Patient', identifier: [hcn], name: [{ text: 'Tyra Ashford' }] }),
    'patient',
    fileName,
    { sourceRecordId: Option.none() }
  )

/** A lab file's result, under its own Lab No, naming its Patient by her health card number alone. */
const labResultOf = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: `a1c-${fileName}` }],
      status: 'final',
      code: { text: 'A1c' },
      subject: { type: 'Patient', identifier: hcn },
    }),
    'a1c',
    fileName
  )

describe('groupFileSetRecords, the references to a Patient with no source record id', () => {
  it('should land a reference by her health card number on the one Patient carrying it, keyed by her batch-scoped key', () => {
    // Arrange
    const patient = labPatientOf('lab.pdf')

    // Act
    const references = referencesOf([patient, labResultOf('lab.pdf')])

    // Assert
    expect({ key: RecordKeyed.keyOf(patient)._tag, references }).toEqual({
      key: 'ByBatchScopedKey',
      references: { referenced: ['lab.pdf/patient'], external: 0 },
    })
  })

  it('should keep two such Patients of one number apart, each file’s result on its own file’s Patient, in either pick order', () => {
    // Arrange
    const fileSetRecords = ['a.pdf', 'b.pdf'].flatMap((fileName) => [
      labPatientOf(fileName),
      labResultOf(fileName),
    ])

    /** Each Patient's first file-set record, beside those of the records that reference it. */
    const referrersByPatientOf = (
      inPickOrder: readonly FileSetRecord.Type[]
    ): readonly (readonly [string, readonly string[]])[] => {
      const { records, recordReferences } = groupFileSetRecords(inPickOrder)
      const firstBatchScopedKeyOf = (key: RecordKey.Type): string =>
        Option.getOrThrow(Arr.findFirst(records, (record) => Equal.equals(record.key, key)))
          .batchScopedKeys[0]
      return records
        .filter(({ resource }) => resource.resourceType === 'Patient')
        .map(
          ({ key }) =>
            [
              firstBatchScopedKeyOf(key),
              RecordReferences.referrersOf(recordReferences, key).map(firstBatchScopedKeyOf),
            ] as const
        )
        .toSorted(([left], [right]) => left.localeCompare(right))
    }

    // Act
    const [inPickOrder, reversed] = [fileSetRecords, fileSetRecords.toReversed()].map(
      referrersByPatientOf
    )

    // Assert
    expect(inPickOrder).toEqual([
      ['a.pdf/patient', ['a.pdf/a1c']],
      ['b.pdf/patient', ['b.pdf/a1c']],
    ])
    expect(reversed).toEqual(inPickOrder)
  })
})

describe('groupFileSetRecords, the references between records, by outcome', () => {
  it('should link a reference in the import, leave an ambiguous one alone, and ask about an external one', () => {
    // Arrange
    const pharmacyTyra = tyraCarrying(
      [{ system: OTHER_SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'pharmacy.har'
    )
    const fileSetRecords = [
      ehrTyra,
      pharmacyTyra,
      observationAbout('in-import', { system: SOURCE, value: 'tyra' }),
      observationAbout('ambiguous', hcn),
      observationAbout('not-in-import', { system: SOURCE, value: 'someone-else' }),
    ]

    // Act
    const references = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect({
      referenced: [...HashMap.keys(references.referrers)],
      external: references.external.map(({ identifier: [{ value }] }) => value),
    }).toEqual({ referenced: [RecordKeyed.keyOf(ehrTyra)], external: ['someone-else'] })
  })
})

describe('groupFileSetRecords, the references between records, its rules', () => {
  it('should list each external reference once, in record order of its first holder', () => {
    // Arrange
    const fileSetRecords = [
      observationAbout('first', { system: SOURCE, value: 'b' }),
      observationAbout('second', { system: SOURCE, value: 'a' }),
      observationAbout('third', { system: SOURCE, value: 'b' }),
    ]

    // Act
    const { external } = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect(external.map(({ identifier: [{ value }] }) => value)).toEqual(['b', 'a'])
  })

  it('should count a record named by itself and by another record as referenced', () => {
    // Arrange
    const selfNaming = fileSetRecordOf(
      detached(
        tyraWire('tyra', {
          link: [
            {
              type: 'seealso',
              other: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
            },
          ],
        })
      ),
      'tyra'
    )
    const fileSetRecords = [
      selfNaming,
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
    ]

    // Act
    const references = referencesOf(fileSetRecords)

    // Assert
    expect(references).toEqual({ referenced: ['a.har/tyra'], external: 0 })
  })

  it('should keep the first-seen value of a reference several records hold', () => {
    // Arrange
    const fileSetRecords = [
      observationAbout('first', { system: SOURCE, value: 'someone', use: 'official' }),
      observationAbout('second', { system: SOURCE, value: 'someone', use: 'secondary' }),
    ]

    // Act
    const { external } = groupFileSetRecords(fileSetRecords).recordReferences

    // Assert
    expect(external.map(({ identifier: [{ value, use }] }) => ({ value, use }))).toEqual([
      { value: 'someone', use: 'official' },
    ])
  })
})

/** Pat's Patient, keyed by no identifier, read from `sourceUrl` when given. */
const patFrom = (sourceUrl: Option.Option<URL> = Option.none()): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({ resourceType: 'Patient', name: [{ family: 'Park', given: ['Pat'] }] }),
    'pat',
    'a.har',
    { sourceUrl }
  )

/** An Observation `value`, its `subject` the reference `subject`. */
const observationReferencing = (value: string, subject: object): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value }],
      status: 'final',
      code: { text: 'Weight' },
      subject,
    }),
    value
  )

describe('groupFileSetRecords, the references between records, by every kind of reference', () => {
  it('should count a record referenced by its provisional literal alone', () => {
    // Arrange
    const pat = patFrom()
    const weight = observationReferencing('weight', {
      reference: FileSetRecord.provisionalLiteralOf(pat),
    })

    // Act
    const references = referencesOf([pat, weight])

    // Assert
    expect(references).toEqual({ referenced: ['a.har/pat'], external: 0 })
  })

  it('should count a record referenced by the source URL it was read from', () => {
    // Arrange
    const patUrl = 'https://ehr.example/fhir/Patient/pat'
    const pat = patFrom(Option.some(new URL(patUrl)))
    const weight = observationReferencing('weight', { reference: patUrl })

    // Act
    const references = referencesOf([pat, weight])

    // Assert
    expect(references).toEqual({ referenced: ['a.har/pat'], external: 0 })
  })

  it('should not count a record referencing itself by its provisional literal', () => {
    // Arrange — Pat links to herself by the provisional literal Place gives her
    const selfReferencing = fileSetRecordOf(
      detached({
        resourceType: 'Patient',
        name: [{ family: 'Park', given: ['Pat'] }],
        link: [
          {
            type: 'seealso',
            other: { reference: FileSetRecord.provisionalLiteralOf(patFrom()) },
          },
        ],
      }),
      'pat'
    )

    // Act
    const references = referencesOf([selfReferencing])

    // Assert
    expect(references).toEqual({ referenced: [], external: 0 })
  })
})

describe('groupFileSetRecords, the references between records, from the copy that prevails', () => {
  it('should read neither a referrer nor an external reference off a copy of a record that does not prevail', () => {
    // Arrange — a.har's a1c-1 names Tyra and someone outside the import; b.har's, which prevails, names neither
    const dropped = fileSetRecordOf(
      detached({
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'a1c-1' }],
        status: 'final',
        code: { text: 'A1c' },
        subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
        performer: [{ type: 'Practitioner', identifier: { system: SOURCE, value: 'dr-gone' } }],
      }),
      'a1c-1'
    )
    const prevailing = fileSetRecordOf(
      detached({
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'a1c-1' }],
        status: 'final',
        code: { text: 'A1c' },
      }),
      'a1c-1',
      'b.har'
    )

    // Act
    const references = referencesOf([ehrTyra, dropped, prevailing])

    // Assert
    expect(references).toEqual({ referenced: [], external: 0 })
  })

  it('should read a referrer and an external reference off the copy that prevails', () => {
    // Arrange — the same two copies, b.har's naming Tyra and someone outside the import
    const dropped = fileSetRecordOf(
      detached({
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'a1c-1' }],
        status: 'final',
        code: { text: 'A1c' },
      }),
      'a1c-1'
    )
    const prevailing = fileSetRecordOf(
      detached({
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'a1c-1' }],
        status: 'final',
        code: { text: 'A1c' },
        subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
        performer: [{ type: 'Practitioner', identifier: { system: SOURCE, value: 'dr-gone' } }],
      }),
      'a1c-1',
      'b.har'
    )

    // Act
    const references = referencesOf([ehrTyra, dropped, prevailing])

    // Assert
    expect(references).toEqual({ referenced: ['ehr.har/tyra'], external: 1 })
  })
})

/** Tyra naming herself by her own first identifier, in a `link`. */
const selfNamingTyra = fileSetRecordOf(
  detached(
    tyraWire('tyra', {
      link: [
        {
          type: 'seealso',
          other: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
        },
      ],
    })
  ),
  'tyra'
)

/** The resources of those of `fileSetRecords` that are `record`: the ones under its key. */
const resourcesOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  record: IncomingRecord.Type
): readonly FhirResourceWithoutId[] =>
  fileSetRecords
    .filter((fileSetRecord) =>
      Equal.equals(RecordKeyed.keyOf(fileSetRecord), RecordKeyed.keyOf(record))
    )
    .map(({ resource }) => resource)

/** Each qualified identifier a file-set record of `record` carries, under its type, as a `LogicalReference.key`. */
const carriedKeysOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  record: IncomingRecord.Type
): ReadonlySet<string> =>
  new Set(
    resourcesOf(fileSetRecords, record).flatMap((resource) =>
      MatchQuery.qualifiedIdentifiersOf(resource).map((identifier) =>
        LogicalReference.key(LogicalReference.make(resource.resourceType, identifier))
      )
    )
  )

/**
 * Each reference by an identifier `record`'s own resource holds, the one
 * that prevails among its file-set records, as a `LogicalReference.key`:
 * whether or not Group settled it on a record
 * (`settleSharedIdentifierReferences`).
 */
const heldKeysOf = (record: IncomingRecord.Type): readonly string[] =>
  Arr.filterMap(ResourceReferences.collect(IncomingResource.resourceOf(record)), ({ reference }) =>
    Option.map(
      LogicalReference.tryFromReference({ ...reference, reference: null }),
      LogicalReference.key
    )
  )

/**
 * Whether `holder` holds an unlinked reference whose identifier, under its
 * type, a file-set record of `named` carries: what naming a record takes,
 * read without the naming rule.
 */
const holdsReferenceTo = (
  fileSetRecords: readonly FileSetRecord.Type[],
  holder: IncomingRecord.Type,
  named: IncomingRecord.Type
): boolean => {
  const carried = carriedKeysOf(fileSetRecords, named)
  return heldKeysOf(holder).some((key) => carried.has(key))
}

/**
 * Whether `holder` holds a reference whose identifier `named` carries, and
 * no other of `records` does, or `named` alone of those `holder`'s own file
 * set holds: so it names `named`.
 */
const holdsUnambiguousReferenceTo = (
  fileSetRecords: readonly FileSetRecord.Type[],
  records: readonly IncomingRecord.Type[],
  holder: IncomingRecord.Type,
  named: IncomingRecord.Type
): boolean => {
  const carried = carriedKeysOf(fileSetRecords, named)
  const isHeldBesideHolder = (record: IncomingRecord.Type): boolean =>
    FileSetMember.heldBy(record).includes(FileSetMember.takenFrom(holder))
  const carriedByOthers = new Set(
    records
      .filter((record) => !RecordKeyed.sameKey(record, named.key))
      .filter((other) => !isHeldBesideHolder(named) || isHeldBesideHolder(other))
      .flatMap((record) => [...carriedKeysOf(fileSetRecords, record)])
  )
  return heldKeysOf(holder).some((key) => carried.has(key) && !carriedByOthers.has(key))
}

/**
 * File-set records an import may hold: Tyra naming herself, results, a prescription
 * and the implied Dr. Brown it names, and a lab Tyra keyed by the health
 * card number the EHR's Tyra carries too. No implied record carries an
 * identifier a decoded record carries.
 */
const REFERRING_FILE_SET_RECORDS: readonly FileSetRecord.Type[] = [
  selfNamingTyra,
  observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
  observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }, 'b.har'),
  observationAbout('a1c-2', { system: SOURCE, value: 'tyra' }, 'b.har'),
  observationAbout('other', { system: SOURCE, value: 'someone-else' }),
  prescription,
  drBrown,
  labObservation,
  ehrTyra,
  tyraCarrying([hcn], 'patient', 'lab.pdf'),
]

describe('groupFileSetRecords, the references between records, referrers', () => {
  it('should give each record’s referrers in plan order, each once, and never the record itself', () => {
    // Arrange
    const fileSetRecords = [
      observationAbout('a1c-2', { system: SOURCE, value: 'tyra' }, 'b.har'),
      selfNamingTyra,
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
      prescription,
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }, 'c.har'),
    ]

    // Act
    const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)

    // Assert
    expect(records.map(({ key }) => RecordReferences.referrersOf(references, key))).toEqual([
      [],
      [records[0]?.key, records[2]?.key, records[3]?.key],
      [],
      [],
    ])
  })

  it('should give a referrer once however many of its references, in however many file-set records, name the record', () => {
    // Arrange — a1c-2 names Tyra as its subject and its performer, in two files
    const tyraTwice = (fileName: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Observation',
          identifier: [{ system: SOURCE, value: 'a1c-2' }],
          status: 'final',
          code: { text: 'A1c' },
          subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
          performer: [{ type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } }],
        }),
        'a1c-2',
        fileName
      )
    const fileSetRecords = [
      tyraTwice('a.har'),
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
      selfNamingTyra,
      tyraTwice('b.har'),
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }, 'c.har'),
    ]

    // Act
    const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)

    // Assert
    expect(records.map(({ key }) => RecordReferences.referrersOf(references, key))).toEqual([
      [],
      [],
      [records[0]?.key, records[1]?.key],
    ])
  })

  it('should make every referrer another record holding a reference that names the record, and a record referenced exactly when it has one', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([...REFERRING_FILE_SET_RECORDS]), (fileSetRecords) => {
        // Act
        const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)

        // Assert
        const planIndexOf = (key: RecordKey.Type): number =>
          records.findIndex((record) => RecordKeyed.sameKey(record, key))
        expect(
          records.map((record) => {
            const referrers = RecordReferences.referrersOf(references, RecordKeyed.keyOf(record))
            const indices = referrers.map(planIndexOf)
            return {
              isReferenced: RecordReferences.isReferenced(references, RecordKeyed.keyOf(record)),
              selfReferring: referrers.some((key) => RecordKeyed.sameKey(key, record)),
              indices,
              holdingAReferenceToIt: Arr.filterMap(indices, (index) =>
                Option.fromNullable(records[index])
              ).filter((referrer) => holdsReferenceTo(fileSetRecords, referrer, record)).length,
            }
          })
        ).toEqual(
          records.map((record) => {
            const indices = RecordReferences.referrersOf(references, RecordKeyed.keyOf(record)).map(
              planIndexOf
            )
            return {
              isReferenced: indices.length > 0,
              selfReferring: false,
              indices: Arr.sort(Arr.dedupe(indices), Order.number),
              holdingAReferenceToIt: indices.length,
            }
          })
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should make a record’s referrers exactly the other records holding a reference that names it unambiguously, in plan order', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([...REFERRING_FILE_SET_RECORDS]), (fileSetRecords) => {
        // Act
        const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)

        // Assert
        expect(
          records.map((record) =>
            RecordReferences.referrersOf(references, RecordKeyed.keyOf(record))
          )
        ).toEqual(
          records.map((record) =>
            records
              .filter(
                (holder) =>
                  !RecordKeyed.sameKey(holder.key, record) &&
                  holdsUnambiguousReferenceTo(fileSetRecords, records, holder, record)
              )
              .map(({ key }) => key)
          )
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

/** Each qualified identifier `record`'s own resource carries, under its type, as a `LogicalReference.key`, sorted. */
const resourceCarriedKeysOf = (record: IncomingRecord.Type): readonly string[] => {
  const resource = IncomingResource.resourceOf(record)
  return Arr.sort(
    Arr.dedupe(
      MatchQuery.qualifiedIdentifiersOf(resource).map((identifier) =>
        LogicalReference.key(LogicalReference.make(resource.resourceType, identifier))
      )
    ),
    Order.string
  )
}

/** Each qualified identifier a file-set record of `record` carries ({@link carriedKeysOf}), sorted. */
const fileSetRecordsCarriedKeysOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  record: IncomingRecord.Type
): readonly string[] => Arr.sort([...carriedKeysOf(fileSetRecords, record)], Order.string)

const tyraKeyIdentifier = { system: SOURCE, value: 'tyra' }

/** Tyra as a reference to her implies her from `fileName`: her first identifier alone, as Place builds an implied record. */
const impliedTyraFrom = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'Patient',
      identifier: [tyraKeyIdentifier],
      name: [{ text: 'Tyra Ashford' }],
    }),
    'a1c-1#placeholder',
    fileName,
    { isImplied: true }
  )

/** A `Binary` the source served `fileName` at one URL: keyed by that URL, carrying no identifier. */
const binaryFrom = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({ resourceType: 'Binary', contentType: 'text/plain' }),
    'b-1',
    fileName,
    {
      sourceUrl: Option.some(new URL('https://source.example/fhir/Binary/b-1')),
    }
  )

/**
 * File-set records several file sets bring of the same records: Tyra
 * decoded with other identifiers in each (one twice, one twice with
 * another `use`, one with no system), Tyra and Dr. Brown implied from
 * several file sets, and a `Binary` by its source URL. Every implied one
 * carries its first identifier alone, as Place builds it.
 */
const FILE_SET_RECORDS_OF_SHARED_RECORDS: readonly FileSetRecord.Type[] = [
  ehrTyra,
  tyraCarrying(
    [tyraKeyIdentifier, { system: OTHER_SOURCE, value: 'tyra-at-other' }, { value: 'chart-7' }],
    'tyra',
    'b.har'
  ),
  tyraCarrying([tyraKeyIdentifier, hcn, { ...hcn, use: 'official' }], 'tyra', 'c.har'),
  tyraCarrying(
    [tyraKeyIdentifier, { system: OTHER_SOURCE, value: 'tyra-at-other' }, tyraKeyIdentifier],
    'tyra',
    'd.har'
  ),
  impliedTyraFrom('lab.pdf'),
  impliedTyraFrom('other-lab.pdf'),
  drBrown,
  fileSetRecordOf(detached(drBrownWire), 'rx-2#placeholder', 'b.har', { isImplied: true }),
  prescription,
  labObservation,
  binaryFrom('a.har'),
  binaryFrom('b.har'),
]

describe('groupFileSetRecords, the identifiers a record’s resource carries beside those its file-set records carry', () => {
  it('should give each record a resource carrying exactly the qualified identifiers its file-set records carry, when every implied one carries its reference’s identifier alone', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...FILE_SET_RECORDS_OF_SHARED_RECORDS]),
        (fileSetRecords) => {
          // Act
          const { records } = groupFileSetRecords(fileSetRecords)

          // Assert
          expect(records.map(resourceCarriedKeysOf)).toEqual(
            records.map((record) => fileSetRecordsCarriedKeysOf(fileSetRecords, record))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should not name a record by an identifier only an implied file-set record of it carries, which its resource does not carry, and count a reference by it as external', () => {
    // Arrange
    const fromAReference = { system: 'https://implied.example/id', value: 'from-a-reference' }
    const impliedTyraWithAnotherIdentifier = fileSetRecordOf(
      detached({
        resourceType: 'Patient',
        identifier: [tyraKeyIdentifier, fromAReference],
        name: [{ text: 'Tyra Ashford' }],
      }),
      'a1c-1#placeholder',
      'lab.pdf',
      { isImplied: true }
    )
    const fileSetRecords = [
      ehrTyra,
      impliedTyraWithAnotherIdentifier,
      observationAbout('a1c-9', fromAReference, 'lab.pdf'),
    ]

    // Act
    const { records, recordReferences: references } = groupFileSetRecords(fileSetRecords)

    // Assert
    const tyra = Option.getOrThrow(Arr.head(records))
    expect({
      resourceCarries: MatchQuery.qualifiedIdentifiersOf(IncomingResource.resourceOf(tyra)).map(
        ({ value }) => value
      ),
      named: references.named.map(({ logicalReference, key }) => ({
        value: logicalReference.identifier[0].value,
        isTyra: RecordKeyed.sameKey(tyra, key),
      })),
      referrers: RecordReferences.referrersOf(references, RecordKeyed.keyOf(tyra)).length,
      external: references.external.length,
    }).toEqual({
      resourceCarries: ['tyra', hcn.value],
      named: [
        { value: 'tyra', isTyra: true },
        { value: hcn.value, isTyra: true },
        { value: 'a1c-9', isTyra: false },
      ],
      referrers: 0,
      external: 1,
    })
  })
})
