import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type FileSetRecord,
  type ImportPlan,
  RecordChoice,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  importFileSetRecordsWithSuggestions,
  UndecidedRecords,
} from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
} from '@wildflowerhealthio/importer-core/planning'
import { detached, fileSetRecordOf } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Effect, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { routingServer } from './screen-server.test-helpers.ts'

/**
 * Covers each two people an import tells apart, takes for one or asks about
 * on the in-process server: in one import, and with one of them on
 * the server already, each way round.
 */

const LAB = 'https://lab.example/id'
const PHARMACY = 'https://pharmacy.example/id'
const HEALTH_CARD = 'https://health.example/card'

const BORN = '1990-01-02'
const BORN_EARLIER = '1961-05-06'

type PersonType = 'Patient' | 'Practitioner'

/** What a source says of a person beside the identifier it keys them by. */
interface PersonSaid {
  readonly family: string
  readonly given?: readonly string[]
  readonly birthDate?: string
  readonly healthCard?: string
  readonly phone?: string
}

/** The record a source keyed by `system` holds of a person, from a file of its own. */
const personFrom = (
  system: string,
  resourceType: PersonType,
  { family, given = [], birthDate, healthCard, phone }: PersonSaid
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType,
      identifier: [
        { system, value: 'person' },
        ...(healthCard === undefined ? [] : [{ system: HEALTH_CARD, value: healthCard }]),
      ],
      name: [{ family, given }],
      ...(birthDate === undefined ? {} : { birthDate }),
      ...(phone === undefined ? {} : { telecom: [{ system: 'phone', value: phone }] }),
    }),
    'person',
    `${new URL(system).hostname}.har`
  )

const planOnServer = (
  runSmart: RunSmart,
  records: readonly FileSetRecord.Type[]
): Promise<ImportPlan.Type> =>
  runSmart(
    planImport(
      records,
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    )
  )

/** `records` imported with every suggestion taken and written: the resources written, or nothing when a record is undecided. */
const importOnServer = async (
  runSmart: RunSmart,
  records: readonly FileSetRecord.Type[]
): Promise<Option.Option<readonly FhirResourceWithId[]>> => {
  const imported = await runSmart(
    importFileSetRecordsWithSuggestions(
      records,
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    ).pipe(
      Effect.map(({ resources }) => Either.right(resources)),
      Effect.catchIf(
        (error) => error instanceof UndecidedRecords,
        (undecided) => Effect.succeed(Either.left(undecided))
      )
    )
  )
  const resources = Option.getOrElse(Either.getRight(imported), () => [])
  if (Arr.isNonEmptyReadonlyArray(resources)) await runSmart(persistTransactionBundle(resources))
  return Either.getRight(imported)
}

/** What is suggested for the last record of `plan`: whether it is asked about, and what is chosen. */
const suggestedForLast = (plan: ImportPlan.Type): Suggested => {
  const entry = Option.getOrThrow(Arr.last(plan.entries))
  return {
    isAsked: RecordReviewed.isAskedOfReviewer(entry),
    chosen: Option.match(RecordReviewed.effectiveChoiceOf(entry), {
      onNone: () => 'nothing',
      onSome: (choice) => (RecordChoice.isMerge(choice) ? 'merge' : 'save as new'),
    }),
  }
}

interface Suggested {
  readonly isAsked: boolean
  readonly chosen: 'nothing' | 'merge' | 'save as new'
}

const MERGED: Suggested = { isAsked: false, chosen: 'merge' }
const ASKED: Suggested = { isAsked: true, chosen: 'nothing' }
const LEFT_ALONE: Suggested = { isAsked: false, chosen: 'save as new' }

const TYRA: PersonSaid = { family: 'Ashford', given: ['Tyra'], birthDate: BORN }

interface TwoPeople {
  readonly two: string
  /** `Patient` when left out. */
  readonly resourceType?: PersonType
  readonly people: readonly [PersonSaid, PersonSaid]
  readonly suggested: Suggested
}

const CASES: readonly TwoPeople[] = [
  {
    two: 'share an identifier and a name',
    people: [
      { family: 'Ashford', given: ['Tyra'], healthCard: '1' },
      { family: 'ASHFORD', given: ['TYRA', 'ANN'], birthDate: BORN, healthCard: '1' },
    ],
    suggested: MERGED,
  },
  {
    two: 'share an identifier and no name',
    people: [
      { ...TYRA, healthCard: '1' },
      { ...TYRA, given: ['Zoe'], healthCard: '1' },
    ],
    suggested: ASKED,
  },
  {
    two: 'are doctors who share an identifier, one named by an initial',
    resourceType: 'Practitioner',
    people: [
      { family: 'BHATT', given: ['S'], healthCard: '1' },
      { family: 'Bhatt', given: ['Sunita'], healthCard: '1' },
    ],
    suggested: MERGED,
  },
  {
    two: 'share an identifier and state different birth dates',
    people: [
      { ...TYRA, healthCard: '1' },
      { ...TYRA, birthDate: BORN_EARLIER, healthCard: '1' },
    ],
    suggested: ASKED,
  },
  {
    two: 'have the same name and birth date',
    people: [TYRA, { ...TYRA, family: 'ASHFORD', given: ['TYRA', 'ANN'] }],
    suggested: ASKED,
  },
  {
    two: 'have the same name, one with no birth date, as a parent and a child can',
    people: [TYRA, { family: 'Ashford', given: ['Tyra'] }],
    suggested: ASKED,
  },
  {
    two: 'have the same name, neither with a birth date',
    people: [
      { family: 'Ashford', given: ['Tyra'] },
      { family: 'Ashford', given: ['Tyra'] },
    ],
    suggested: ASKED,
  },
  {
    two: 'are twins: one surname and birth date, two given names',
    people: [TYRA, { ...TYRA, given: ['Tia'] }],
    suggested: ASKED,
  },
  {
    two: 'have one given name and birth date, and two surnames',
    people: [TYRA, { ...TYRA, family: 'Banks' }],
    suggested: ASKED,
  },
  {
    two: 'have the same name and different birth dates',
    people: [TYRA, { ...TYRA, birthDate: BORN_EARLIER }],
    suggested: LEFT_ALONE,
  },
  {
    two: 'have one surname, no birth date on one, and two given names',
    people: [TYRA, { family: 'Ashford', given: ['Warren'] }],
    suggested: LEFT_ALONE,
  },
  {
    two: 'share a phone number alone',
    people: [
      { ...TYRA, phone: '555-0100' },
      { family: 'Hartman', given: ['Beau'], birthDate: BORN, phone: '555-0100' },
    ],
    suggested: LEFT_ALONE,
  },
  {
    two: 'are doctors, one named by an initial',
    resourceType: 'Practitioner',
    people: [
      { family: 'BHATT', given: ['S'] },
      { family: 'Bhatt', given: ['Sunita'] },
    ],
    suggested: ASKED,
  },
  {
    two: 'are doctors, one named by surname alone',
    resourceType: 'Practitioner',
    people: [{ family: 'Bhatt' }, { family: 'Bhatt', given: ['Sunita'] }],
    suggested: ASKED,
  },
  {
    two: 'are doctors of one full name',
    resourceType: 'Practitioner',
    people: [
      { family: 'BHATT', given: ['SUNITA'] },
      { family: 'Bhatt', given: ['Sunita'] },
    ],
    suggested: ASKED,
  },
  {
    two: 'are doctors of one surname and two initials',
    resourceType: 'Practitioner',
    people: [
      { family: 'Bhatt', given: ['S'] },
      { family: 'Bhatt', given: ['Tara'] },
    ],
    suggested: LEFT_ALONE,
  },
]

describe('two people an import holds, or an import and the server', () => {
  describe.each(CASES)('who $two', ({ resourceType, people, suggested }) => {
    const personType: PersonType = resourceType ?? 'Patient'
    const [fromLab, fromPharmacy] = [
      personFrom(LAB, personType, people[0]),
      personFrom(PHARMACY, personType, people[1]),
    ]

    it.each([
      { order: 'as listed', first: fromLab, second: fromPharmacy },
      { order: 'the other way round', first: fromPharmacy, second: fromLab },
    ])('are suggested alike in one import and in two, $order', async ({ first, second }) => {
      // Arrange
      const emptyServer = routingServer({})
      const serverHoldingFirst = routingServer({})
      await importOnServer(serverHoldingFirst, [first])

      // Act
      const together = await planOnServer(emptyServer, [first, second])
      const afterFirst = await planOnServer(serverHoldingFirst, [second])

      // Assert
      expect({
        together: suggestedForLast(together),
        afterFirst: suggestedForLast(afterFirst),
      }).toEqual({ together: suggested, afterFirst: suggested })
    })
  })
})

describe('one person from three sources, one of which states no birth date', () => {
  const HOSPITAL = 'https://hospital.example/id'
  const dated = personFrom(LAB, 'Patient', { ...TYRA, healthCard: '1' })
  const datedAgain = personFrom(HOSPITAL, 'Patient', { ...TYRA, healthCard: '1' })
  const undated = personFrom(PHARMACY, 'Patient', { family: 'Ashford', given: ['Tyra'] })

  it('writes nobody while she is undecided', async () => {
    const imported = await importOnServer(routingServer({}), [dated, undated, datedAgain])

    expect(imported).toEqual(Option.none())
  })

  it('writes one Patient of the two dated ones, who share a health card, and asks nothing when they are imported again', async () => {
    // Arrange
    const runSmart = routingServer({})

    // Act
    const imported = await importOnServer(runSmart, [dated, datedAgain])
    const planned = await planOnServer(runSmart, [dated, datedAgain])
    const importedAgain = await importOnServer(runSmart, [dated, datedAgain])

    // Assert
    expect({
      written: Option.map(imported, (resources) =>
        resources.map((resource) =>
          'identifier' in resource && Array.isArray(resource.identifier)
            ? resource.identifier.length
            : 0
        )
      ),
      asked: planned.entries.filter(RecordReviewed.isAskedOfReviewer).length,
      writtenAgain: importedAgain,
    }).toEqual({ written: Option.some([3]), asked: 0, writtenAgain: Option.some([]) })
  })
})
