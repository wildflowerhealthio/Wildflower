import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, HashMap, Option, Order } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import {
  type IncomingRecord,
  PlacedResource,
  type RecordKey,
  RecordKeyed,
  RecordReferences,
} from '../../domain/index.ts'
import {
  copyOf,
  detached,
  drBrownWire,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { groupPlacedResources } from './group-placed-resources.ts'

const prescription = copyOf(
  detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' })),
  'rx-1'
)
const drBrown = copyOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', { isPlaceholder: true })

const HCN = 'https://health-card.example/hcn'
const hcn = { system: HCN, value: '3648223849' }

/** Tyra's Patient as `fileName` holds her under `importerAssignedKey`, carrying `identifier`. */
const tyraCarrying = (
  identifier: readonly object[],
  importerAssignedKey: string,
  fileName: string,
  fields: object = {}
): PlacedResource.Type =>
  copyOf(detached(tyraWire('tyra', { identifier, ...fields })), importerAssignedKey, fileName)

/** The lab file's Observation, its `subject` Tyra by her health card number alone. */
const labObservation = copyOf(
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

/** What `copies` reference: the importer-assigned keys of the referenced records' first copies, and how many references are external. */
const referencesOf = (
  copies: readonly PlacedResource.Type[]
): { readonly referenced: readonly string[]; readonly external: number } => {
  const { records, recordReferences: references } = groupPlacedResources(copies)
  return {
    referenced: records
      .filter(({ key }) => RecordReferences.isReferenced(references, key))
      .map(({ importerAssignedKeys: [first] }) => first),
    external: references.external.length,
  }
}

describe('groupPlacedResources, the references between records', () => {
  it('should find the records another record references and the references that name no record', () => {
    // Arrange
    const placedResources = [prescription, drBrown]
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(tyraWire('tyra'))))
    )

    // Act
    const references = groupPlacedResources(placedResources).recordReferences

    // Assert
    expect({
      referenced: [...HashMap.keys(references.referrers)],
      external: references.external.map(LogicalReference.key),
    }).toEqual({
      referenced: [PlacedResource.recordKeyOf(drBrown)],
      external: [LogicalReference.key(tyraReference)],
    })
  })

  it('should find a record referenced by an identifier other than its key', () => {
    // Arrange
    const brownByLicence = copyOf(
      detached({
        ...drBrownWire,
        identifier: [...drBrownWire.identifier, { system: SOURCE, value: 'licence-7' }],
      }),
      'brown'
    )
    const byLicence = copyOf(
      detached(prescriptionWire('rx-2', { system: SOURCE, value: 'licence-7' })),
      'rx-2'
    )

    // Act
    const references = groupPlacedResources([byLicence, brownByLicence]).recordReferences

    // Assert
    expect([...HashMap.keys(references.referrers)]).toEqual([
      PlacedResource.recordKeyOf(brownByLicence),
    ])
  })

  it('should name neither of two decoded records carrying a reference’s identifier, though one is keyed by it, and not count it as external', () => {
    // Arrange
    const labTyra = tyraCarrying([hcn], 'patient', 'lab.pdf')
    const bySourceTyra = observationAbout('in-import', { system: SOURCE, value: 'tyra' })

    // Act
    const references = referencesOf([ehrTyra, labTyra, labObservation, bySourceTyra])

    // Assert
    expect(references).toEqual({ referenced: ['ehr.har/tyra'], external: 0 })
  })

  it('should name the decoded record carrying a reference’s identifier over the placeholder the reference names', () => {
    // Arrange
    const placeholderTyra = copyOf(
      detached({ resourceType: 'Patient', identifier: [hcn], name: [{ text: 'Tyra Ashford' }] }),
      'a1c-1#placeholder',
      'lab.pdf',
      { isPlaceholder: true }
    )

    // Act
    const references = referencesOf([ehrTyra, labObservation, placeholderTyra])

    // Assert
    expect(references).toEqual({ referenced: ['ehr.har/tyra'], external: 0 })
  })

  it('should name none of several decoded records carrying a reference’s identifier, though one is keyed by it', () => {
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
    expect(references).toEqual({ referenced: ['ehr.har/tyra'], external: 0 })
  })

  it('should name none of several decoded records carrying an identifier that is no record’s key, and not count it as external', () => {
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

  it('should not count a record as referenced by itself when the rule names it over a placeholder', () => {
    // Arrange
    const selfNamingEhrTyra = tyraCarrying(
      [{ system: SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'ehr.har',
      {
        link: [{ type: 'seealso', other: { type: 'Patient', identifier: hcn } }],
      }
    )
    const placeholderTyra = copyOf(
      detached({ resourceType: 'Patient', identifier: [hcn], name: [{ text: 'Tyra Ashford' }] }),
      'a1c-1#placeholder',
      'lab.pdf',
      { isPlaceholder: true }
    )
    const placedResources = [selfNamingEhrTyra, labObservation, placeholderTyra]

    // Act
    const references = groupPlacedResources(placedResources).recordReferences

    // Assert
    expect(
      RecordReferences.referrersOf(references, PlacedResource.recordKeyOf(selfNamingEhrTyra))
    ).toEqual([PlacedResource.recordKeyOf(labObservation)])
  })

  it('should name each record by every qualified identifier only it carries, and neither record by one both carry', () => {
    // Arrange
    const tyra = copyOf(detached(tyraWire('tyra')), 'tyra')
    const twin = copyOf(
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
    const references = groupPlacedResources([tyra, twin]).recordReferences

    // Assert
    expect(
      references.named.map(({ logicalReference, key }) => ({
        value: logicalReference.identifier[0].value,
        key,
      }))
    ).toEqual([
      { value: 'twin', key: PlacedResource.recordKeyOf(twin) },
      { value: hcn.value, key: PlacedResource.recordKeyOf(twin) },
    ])
  })

  it('should not count a record naming itself as referenced', () => {
    // Arrange
    const selfNaming = copyOf(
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
    const references = groupPlacedResources([selfNaming]).recordReferences

    // Assert
    expect({
      referenced: HashMap.size(references.referrers),
      external: references.external.length,
    }).toEqual({ referenced: 0, external: 0 })
  })
})

/** An Observation keyed by `value`, its `subject` the Patient keyed by `subject` under the source's system. */
const observationAbout = (
  value: string,
  subject: object,
  fileName = 'a.har'
): PlacedResource.Type =>
  copyOf(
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

describe('groupPlacedResources, the references between records, by outcome', () => {
  it('should link a reference in the import, leave an ambiguous one alone, and ask about an external one', () => {
    // Arrange
    const pharmacyTyra = tyraCarrying(
      [{ system: OTHER_SOURCE, value: 'tyra' }, hcn],
      'tyra',
      'pharmacy.har'
    )
    const copies = [
      ehrTyra,
      pharmacyTyra,
      observationAbout('in-import', { system: SOURCE, value: 'tyra' }),
      observationAbout('ambiguous', hcn),
      observationAbout('not-in-import', { system: SOURCE, value: 'someone-else' }),
    ]

    // Act
    const references = groupPlacedResources(copies).recordReferences

    // Assert
    expect({
      referenced: [...HashMap.keys(references.referrers)],
      external: references.external.map(({ identifier: [{ value }] }) => value),
    }).toEqual({ referenced: [PlacedResource.recordKeyOf(ehrTyra)], external: ['someone-else'] })
  })
})

describe('groupPlacedResources, the references between records, its rules', () => {
  it('should list each external reference once, in record order of its first holder', () => {
    // Arrange
    const copies = [
      observationAbout('first', { system: SOURCE, value: 'b' }),
      observationAbout('second', { system: SOURCE, value: 'a' }),
      observationAbout('third', { system: SOURCE, value: 'b' }),
    ]

    // Act
    const { external } = groupPlacedResources(copies).recordReferences

    // Assert
    expect(external.map(({ identifier: [{ value }] }) => value)).toEqual(['b', 'a'])
  })

  it('should count a record named by itself and by another record as referenced', () => {
    // Arrange
    const selfNaming = copyOf(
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
    const copies = [selfNaming, observationAbout('a1c-1', { system: SOURCE, value: 'tyra' })]

    // Act
    const references = referencesOf(copies)

    // Assert
    expect(references).toEqual({ referenced: ['a.har/tyra'], external: 0 })
  })

  it('should keep the first-seen value of a reference several records hold', () => {
    // Arrange
    const copies = [
      observationAbout('first', { system: SOURCE, value: 'someone', use: 'official' }),
      observationAbout('second', { system: SOURCE, value: 'someone', use: 'secondary' }),
    ]

    // Act
    const { external } = groupPlacedResources(copies).recordReferences

    // Assert
    expect(external.map(({ identifier: [{ value, use }] }) => ({ value, use }))).toEqual([
      { value: 'someone', use: 'official' },
    ])
  })
})

/** Tyra naming herself by her own key identifier, in a `link`. */
const selfNamingTyra = copyOf(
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

/** The resources of those of `placedResources` that are `record`: the ones under its key. */
const resourcesOf = (
  placedResources: readonly PlacedResource.Type[],
  record: IncomingRecord.Type
): readonly DetachedResource.Type[] =>
  placedResources
    .filter((placedResource) =>
      Equal.equals(PlacedResource.recordKeyOf(placedResource), RecordKeyed.keyOf(record))
    )
    .map(({ resource }) => resource)

/** Each qualified identifier a placed resource of `record` carries, under its type, as a `LogicalReference.key`. */
const carriedKeysOf = (
  placedResources: readonly PlacedResource.Type[],
  record: IncomingRecord.Type
): ReadonlySet<string> =>
  new Set(
    resourcesOf(placedResources, record).flatMap((resource) =>
      MatchQuery.qualifiedIdentifiersOf(resource).map((identifier) =>
        LogicalReference.key(LogicalReference.make(resource.resourceType, identifier))
      )
    )
  )

/** Each unlinked reference a placed resource of `record` holds, as a `LogicalReference.key`. */
const heldKeysOf = (
  placedResources: readonly PlacedResource.Type[],
  record: IncomingRecord.Type
): readonly string[] =>
  resourcesOf(placedResources, record).flatMap((resource) =>
    Arr.filterMap(ResourceReferences.collect(resource), ({ reference }) =>
      Option.map(LogicalReference.tryFromReference(reference), LogicalReference.key)
    )
  )

/**
 * Whether `holder` holds an unlinked reference whose identifier, under its
 * type, a placed resource of `named` carries: what naming a record takes,
 * read without the naming rule.
 */
const holdsReferenceTo = (
  placedResources: readonly PlacedResource.Type[],
  holder: IncomingRecord.Type,
  named: IncomingRecord.Type
): boolean => {
  const carried = carriedKeysOf(placedResources, named)
  return heldKeysOf(placedResources, holder).some((key) => carried.has(key))
}

/**
 * Whether `holder` holds an unlinked reference whose identifier `named`
 * carries and no other of `records` does, so it names `named`.
 */
const holdsUnambiguousReferenceTo = (
  placedResources: readonly PlacedResource.Type[],
  records: readonly IncomingRecord.Type[],
  holder: IncomingRecord.Type,
  named: IncomingRecord.Type
): boolean => {
  const carried = carriedKeysOf(placedResources, named)
  const carriedByOthers = new Set(
    records
      .filter((record) => !RecordKeyed.sameKey(record, named.key))
      .flatMap((record) => [...carriedKeysOf(placedResources, record)])
  )
  return heldKeysOf(placedResources, holder).some(
    (key) => carried.has(key) && !carriedByOthers.has(key)
  )
}

/**
 * Copies an import may hold: Tyra naming herself, results, a prescription
 * and the placeholder Dr. Brown it names, and a lab Tyra keyed by the health
 * card number the EHR's Tyra carries too. No placeholder carries an
 * identifier a decoded record carries.
 */
const REFERRING_COPIES: readonly PlacedResource.Type[] = [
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

describe('groupPlacedResources, the references between records, referrers', () => {
  it('should give each record’s referrers in plan order, each once, and never the record itself', () => {
    // Arrange
    const placedResources = [
      observationAbout('a1c-2', { system: SOURCE, value: 'tyra' }, 'b.har'),
      selfNamingTyra,
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
      prescription,
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }, 'c.har'),
    ]

    // Act
    const { records, recordReferences: references } = groupPlacedResources(placedResources)

    // Assert
    expect(records.map(({ key }) => RecordReferences.referrersOf(references, key))).toEqual([
      [],
      [records[0]?.key, records[2]?.key, records[3]?.key],
      [],
      [],
    ])
  })

  it('should give a referrer once however many of its references, in however many copies, name the record', () => {
    // Arrange — a1c-2 names Tyra as its subject and its performer, in two files
    const tyraTwice = (fileName: string): PlacedResource.Type =>
      copyOf(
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
    const placedResources = [
      tyraTwice('a.har'),
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }),
      selfNamingTyra,
      tyraTwice('b.har'),
      observationAbout('a1c-1', { system: SOURCE, value: 'tyra' }, 'c.har'),
    ]

    // Act
    const { records, recordReferences: references } = groupPlacedResources(placedResources)

    // Assert
    expect(records.map(({ key }) => RecordReferences.referrersOf(references, key))).toEqual([
      [],
      [],
      [records[0]?.key, records[1]?.key],
    ])
  })

  it('should make every referrer another record holding a reference that names the record, and a record referenced exactly when it has one', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([...REFERRING_COPIES]), (copies) => {
        // Act
        const { records, recordReferences: references } = groupPlacedResources(copies)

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
              ).filter((referrer) => holdsReferenceTo(copies, referrer, record)).length,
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
      fc.property(fc.shuffledSubarray([...REFERRING_COPIES]), (copies) => {
        // Act
        const { records, recordReferences: references } = groupPlacedResources(copies)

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
                  holdsUnambiguousReferenceTo(copies, records, holder, record)
              )
              .map(({ key }) => key)
          )
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
