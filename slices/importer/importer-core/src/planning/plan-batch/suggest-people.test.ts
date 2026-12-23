import { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  identifiersOf,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  IncomingResource,
  type PlanEntry,
  RecordChoice,
  RecordDesignation,
  RecordKeyed,
  RecordReviewed,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { chooseIncoming } from '../../review/choose-existing.ts'
import { possibleMergesOf, possibleMergesOfRecord } from '../../review/possible-merges.ts'
import {
  type CandidatesBy,
  countingMinter,
  detached,
  fileSetRecordOf,
  stored,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf } from '../../testing/resolve-plan.test-helpers.ts'

/**
 * Covers who a plan asks about among the people of one import and those on
 * the server: what each is offered and suggested when others match too, where
 * the others go, and what holds whatever order the files come in. Each pair
 * of people alone is covered on a server
 * (`importer-react`'s `suggest-people-on-server.test.ts`).
 */

const SYSTEM = 'https://source.example/id'

/** A person as a test states one: their record's name, and what a source says of them. */
interface PersonStated {
  /** Their record's designation, and the value of its key identifier. */
  readonly id: string
  readonly given?: string
  readonly born?: string
  /** Values of further identifiers, which others can share. */
  readonly alsoIdentifiedBy?: readonly string[]
}

/** The Patient wire of a person of the family Ashford, "Tyra" unless stated. */
const personWire = ({ id, given = 'Tyra', born, alsoIdentifiedBy = [] }: PersonStated): object => ({
  resourceType: 'Patient',
  identifier: [id, ...alsoIdentifiedBy].map((value) => ({ system: SYSTEM, value })),
  name: [{ family: 'Ashford', given: given.split(' ') }],
  ...(born === undefined ? {} : { birthDate: born }),
})

/** The person's record, from a file of its own. */
const personRecord = (person: PersonStated): FileSetRecord.Type =>
  fileSetRecordOf(detached(personWire(person)), person.id, `${person.id}.har`)

const sharesIdentifier = (first: FhirResource, second: FhirResource): boolean =>
  identifiersOf(first).some(({ value }) =>
    identifiersOf(second).some((identifier) => identifier.value === value)
  )

/** Find candidates on a server holding `people`: by identifier, else by name, as `ResourceMatch.search` finds them. */
const serverHoldingPeople =
  (people: readonly PersonStated[]): CandidatesBy =>
  (records) => {
    const storedPeople = people.map((person): FhirResourceWithId =>
      stored({ ...personWire(person), id: person.id })
    )
    return records.map((record) => {
      const resource = IncomingResource.resourceOf(record)
      const exact = storedPeople.filter((person) => sharesIdentifier(person, resource))
      const graded = Arr.filterMap(storedPeople, (person) =>
        Option.map(ResourceMatch.nameGradeBetween(resource, person), (grade) => ({
          resource: person,
          grade,
        }))
      )
      const fuzzy = Arr.sortWith(graded, ({ grade }) => grade, MatchGrade.bestFirst)
      const byName = Arr.isNonEmptyReadonlyArray(fuzzy)
        ? ResourceMatch.FuzzyMatches({ matches: fuzzy })
        : ResourceMatch.NothingFound()
      return RecordWithCandidates.make(countingMinter(), {
        record,
        searchResult: Arr.isNonEmptyReadonlyArray(exact)
          ? ResourceMatch.ExactMatches({ resources: exact })
          : byName,
        serverRecordUnderDerivedId: Option.none(),
      })
    })
  }

const planOfPeople = (
  people: readonly PersonStated[],
  onServer: readonly PersonStated[] = []
): ImportPlan.Type => planOf(people.map(personRecord), serverHoldingPeople(onServer))

/** The entry of `plan` of the person whose record is `id`. */
const entryOf = (plan: ImportPlan.Type, id: string): PlanEntry.Type =>
  Option.getOrThrow(
    Arr.findFirst(plan.entries, (entry) => RecordDesignation.designationOf(entry) === id)
  )

/** What a choice does, the record a merge goes into by its id. */
const choiceText = (plan: ImportPlan.Type, choice: RecordChoice.Type): string =>
  RecordChoice.match(choice, {
    MergeIntoExistingRecord: ({ existing }) => `into server ${existing.id}`,
    MergeIntoIncomingRecord: ({ into }) =>
      `into imported ${Option.match(ImportPlan.get(plan, into), {
        onNone: () => 'nobody',
        onSome: RecordDesignation.designationOf,
      })}`,
    SaveAsNewRecord: () => 'new',
    DontAdd: () => "don't add",
  })

/** `plan` once the reviewer merges the person `from` into the new record of `into`. */
const withMerged =
  (from: string, into: string) =>
  (plan: ImportPlan.Type): ImportPlan.Type =>
    Option.getOrThrow(
      chooseIncoming(
        plan,
        RecordKeyed.keyOf(entryOf(plan, from)),
        RecordKeyed.keyOf(entryOf(plan, into))
      )
    )

/** Each record of `plan` offered to the person `id`, first to last, with its grade. */
const offeredTo = (plan: ImportPlan.Type, id: string): readonly string[] =>
  possibleMergesOfRecord(possibleMergesOf(plan), RecordKeyed.keyOf(entryOf(plan, id))).map(
    ({ into, knownBy }) => {
      if (knownBy._tag === 'SavedAsNewByThisImport') {
        return `imported ${RecordDesignation.designationOf(knownBy.savedAsNew)} ${Option.getOrElse(knownBy.grade, () => 'picked')}`
      }
      return `server ${into.id} ${'grade' in knownBy ? knownBy.grade : knownBy._tag}`
    }
  )

/** Each person of `plan`: why, what is chosen, and what they are offered. */
const saidOfEach = (plan: ImportPlan.Type): Readonly<Record<string, readonly unknown[]>> =>
  Object.fromEntries(
    plan.entries.map((entry) => {
      const id = RecordDesignation.designationOf(entry)
      return [
        id,
        [
          entry.suggestion.reason._tag,
          Option.match(RecordReviewed.effectiveChoiceOf(entry), {
            onNone: () => 'nothing chosen',
            onSome: (choice) => choiceText(plan, choice),
          }),
          offeredTo(plan, id),
        ],
      ]
    })
  )

const BORN = '1990-01-02'
const BORN_EARLIER = '1961-05-06'

describe('suggestPlan, one person from three sources', () => {
  it('should ask about each after the first, with nothing chosen, one with no birth date a possible match', () => {
    expect(
      saidOfEach(
        planOfPeople([{ id: 'lab', born: BORN }, { id: 'shoppers' }, { id: 'clinic', born: BORN }])
      )
    ).toEqual({
      lab: ['NoMatch', 'new', []],
      shoppers: ['NameMatch', 'nothing chosen', ['imported lab possible']],
      clinic: ['NameMatch', 'nothing chosen', ['imported lab probable']],
    })
  })

  it('should offer both once they are one record as one, at the better grade', () => {
    // Arrange — the clinic's Tyra merged into the lab's by the reviewer
    const plan = withMerged(
      'clinic',
      'lab'
    )(
      planOfPeople([
        { id: 'lab', born: BORN },
        { id: 'clinic', born: BORN },
        { id: 'hospital', born: BORN },
      ])
    )

    // Act / Assert
    expect(offeredTo(plan, 'hospital')).toEqual(['imported lab probable'])
  })

  it('should choose nothing for a probable match of two who may be two people', () => {
    expect(
      saidOfEach(
        planOfPeople([
          { id: 'tyra', born: BORN },
          { id: 'ann', born: BORN, given: 'Ann' },
          { id: 'both', born: BORN, given: 'Tyra Ann' },
        ])
      )
    ).toEqual({
      tyra: ['NoMatch', 'new', []],
      ann: ['NameMatch', 'nothing chosen', ['imported tyra possible']],
      both: ['NameMatch', 'nothing chosen', ['imported tyra probable']],
    })
  })

  it.each([
    ['Tyra', 'Tyra Ann', 'Ann'],
    ['Tyra', 'Ann', 'Tyra Ann'],
    ['Ann', 'Tyra', 'Tyra Ann'],
    ['Ann', 'Tyra Ann', 'Tyra'],
    ['Tyra Ann', 'Tyra', 'Ann'],
    ['Tyra Ann', 'Ann', 'Tyra'],
  ])(
    'should never choose one record for two who may be two people, through a third like each: %s, %s, %s',
    (...givenNames) => {
      // Arrange
      const plan = planOfPeople(givenNames.map((given) => ({ id: given, given, born: BORN })))

      // Act
      const recordOf = (id: string): string =>
        Option.match(RecordReviewed.effectiveChoiceOf(entryOf(plan, id)), {
          onNone: () => `nothing chosen for ${id}`,
          onSome: (choice) =>
            RecordChoice.is('SaveAsNewRecord')(choice)
              ? `into imported ${id}`
              : choiceText(plan, choice),
        })

      // Assert
      expect(recordOf('Tyra')).not.toEqual(recordOf('Ann'))
    }
  )

  it('should choose nothing for doctors alike by name', () => {
    // Arrange
    const doctorRecord = (given: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Practitioner',
          identifier: [{ system: SYSTEM, value: given }],
          name: [{ family: 'Lee', given: given.split(' ') }],
        }),
        given,
        `${given}.har`
      )

    // Act
    const plan = planOf(['David', 'David Michael', 'Michael'].map(doctorRecord))

    // Assert
    expect(saidOfEach(plan)).toEqual({
      David: ['NoMatch', 'new', []],
      'David Michael': ['NameMatch', 'nothing chosen', ['imported David probable']],
      Michael: ['NameMatch', 'nothing chosen', []],
    })
  })

  it('should fill a gap from the first of two merged into one record, and not from the second', () => {
    // Arrange — both share a card with the first, and state a phone number she lacks
    const withPhone = (id: string, value: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          ...personWire({ id, born: BORN, alsoIdentifiedBy: ['card-1'] }),
          telecom: [{ system: 'phone', value }],
        }),
        id,
        `${id}.har`
      )
    const plan = planOf([
      personRecord({ id: 'lab', born: BORN, alsoIdentifiedBy: ['card-1'] }),
      withPhone('clinic', '555-0100'),
      withPhone('hospital', '555-0199'),
    ])

    // Act
    const fieldsTaken = ['clinic', 'hospital'].map((id) =>
      Option.map(RecordReviewed.effectiveChoiceIfMerge(entryOf(plan, id)), (merge) => [
        ...merge.fieldsTaken,
      ])
    )

    // Assert
    expect(fieldsTaken).toEqual([Option.some(['telecom']), Option.some([])])
  })
})

describe('suggestPlan, a person of the import who goes into a server record', () => {
  const storedAsT = { id: 'stored', given: 'T', born: BORN }

  it.each([
    {
      order: 'before',
      people: [
        { id: 'stored', born: BORN },
        { id: 'clinic', born: BORN },
      ],
    },
    {
      order: 'after',
      people: [
        { id: 'clinic', born: BORN },
        { id: 'stored', born: BORN },
      ],
    },
  ])(
    'should offer one like her that server record at the better grade, choosing nothing, when she comes $order it',
    ({ people }) => {
      // Act — the server's own name for her, "T", makes it only a possible match of the clinic's
      const plan = planOfPeople(people, [storedAsT])

      // Assert
      expect(saidOfEach(plan)['clinic']).toEqual([
        'NameMatch',
        'nothing chosen',
        ['server stored probable'],
      ])
    }
  )

  it('should offer her new record too once the reviewer saves her as new, the server record at its own grade', () => {
    // Arrange
    const plan = planOfPeople(
      [
        { id: 'stored', born: BORN },
        { id: 'clinic', born: BORN },
      ],
      [storedAsT]
    )

    // Act
    const savedApart = ImportPlan.choose(
      plan,
      [RecordKeyed.keyOf(entryOf(plan, 'stored'))],
      RecordChoice.SaveAsNewRecord()
    )

    // Assert
    expect(offeredTo(savedApart, 'clinic')).toEqual([
      'server stored possible',
      'imported stored probable',
    ])
  })

  it('should not match one born on another day than the server record says', () => {
    expect(
      saidOfEach(
        planOfPeople(
          [{ id: 'stored' }, { id: 'clinic', born: BORN_EARLIER }],
          [{ id: 'stored', born: BORN }]
        )
      )['clinic']
    ).toEqual(['NoMatch', 'new', []])
  })
})

describe('suggestPlan, a person like one nothing is chosen for', () => {
  it('should ask, choosing nothing, and offer where that one goes once the reviewer chooses', () => {
    // Arrange — Tyra with no birth date is asked about; the clinic's, born another day than the lab's, is like her alone
    const plan = planOfPeople([
      { id: 'lab', born: BORN },
      { id: 'shoppers' },
      { id: 'clinic', born: BORN_EARLIER },
    ])
    const shoppers = RecordKeyed.keyOf(entryOf(plan, 'shoppers'))

    // Act
    const savedAsNew = ImportPlan.choose(plan, [shoppers], RecordChoice.SaveAsNewRecord())

    // Assert
    expect(saidOfEach(plan)['clinic']).toEqual(['NameMatch', 'nothing chosen', []])
    expect(offeredTo(savedAsNew, 'clinic')).toEqual(['imported shoppers possible'])
  })
})

describe('suggestPlan, people who share an identifier', () => {
  const shared = { alsoIdentifiedBy: ['card-1'] }

  it('should merge one through another who shares an identifier with each', () => {
    expect(
      saidOfEach(
        planOfPeople([
          { id: 'a', alsoIdentifiedBy: ['card-1'] },
          { id: 'b', alsoIdentifiedBy: ['card-2'] },
          { id: 'c', alsoIdentifiedBy: ['card-1', 'card-2'] },
        ])
      )
    ).toEqual({
      a: ['NoMatch', 'new', []],
      b: ['SharesIdentifierWithIncomingRecord', 'into imported a', ['imported a certain']],
      c: ['SharesIdentifierWithIncomingRecord', 'into imported a', ['imported a certain']],
    })
  })

  it('should ask about one with no name in common with the other, as a possible match', () => {
    expect(
      saidOfEach(
        planOfPeople([
          { id: 'ann', given: 'Ann', born: BORN, ...shared },
          { id: 'zoe', given: 'Zoe', born: BORN, ...shared },
        ])
      )
    ).toEqual({
      ann: ['NoMatch', 'new', []],
      zoe: ['IdentityMatchOfAnotherPerson', 'nothing chosen', ['imported ann possible']],
    })
  })

  it.each([
    ['Ann', 'Ann Zoe', 'Zoe'],
    ['Ann', 'Zoe', 'Ann Zoe'],
    ['Ann Zoe', 'Ann', 'Zoe'],
  ])(
    'should never put two with no name in common in one record through a third: %s, %s, %s',
    (...givenNames) => {
      // Act
      const said = saidOfEach(
        planOfPeople(givenNames.map((given) => ({ id: given, given, ...shared })))
      )

      // Assert — one of the two is left for the reviewer
      expect([said['Ann']?.[1], said['Zoe']?.[1]]).toContain('nothing chosen')
    }
  )

  it('should ask about one whose server record has no name in common with her, unless it holds all her identifiers already', () => {
    // Arrange
    const zoe = { id: 'zoe', given: 'Zoe', ...shared }
    const suggestedOnto = (alsoIdentifiedBy: readonly string[]): unknown =>
      saidOfEach(planOfPeople([zoe], [{ id: 'ann', given: 'Ann', alsoIdentifiedBy }]))['zoe']

    // Act / Assert
    expect({
      onAnn: suggestedOnto(['card-1']),
      onceMergedIntoAnn: suggestedOnto(['card-1', 'zoe']),
    }).toEqual({
      onAnn: ['IdentityMatchOfAnotherPerson', 'nothing chosen', ['server ann certain']],
      onceMergedIntoAnn: ['OneIdentityMatch', 'into server ann', ['server ann certain']],
    })
  })

  it('should ask about each after the first when any two of them are born on different days', () => {
    expect(
      saidOfEach(
        planOfPeople([
          { id: 'mother', born: BORN_EARLIER, ...shared },
          { id: 'undated', ...shared },
          { id: 'child', born: BORN, ...shared },
        ])
      )
    ).toEqual({
      mother: ['NoMatch', 'new', []],
      undated: ['IdentityMatchOfAnotherPerson', 'nothing chosen', ['imported mother certain']],
      child: ['IdentityMatchOfAnotherPerson', 'nothing chosen', ['imported mother certain']],
    })
  })

  it('should ask when the server record the other goes into is born on another day', () => {
    expect(
      saidOfEach(
        planOfPeople(
          [
            { id: 'stored', ...shared },
            { id: 'child', born: BORN, ...shared },
          ],
          [{ id: 'stored', born: BORN_EARLIER }]
        )
      )['child']
    ).toEqual(['IdentityMatchOfAnotherPerson', 'nothing chosen', ['server stored certain']])
  })

  it('should ask when an earlier record gave the server record another birth date', () => {
    expect(
      saidOfEach(
        planOfPeople(
          [
            { id: 'one', born: BORN_EARLIER },
            { id: 'two', ...shared },
            { id: 'child', born: BORN, ...shared },
          ],
          [{ id: 'stored', alsoIdentifiedBy: ['one', 'two'] }]
        )
      )['child']
    ).toEqual(['IdentityMatchOfAnotherPerson', 'nothing chosen', ['server stored certain']])
  })

  it('should ask, and merge nothing by itself, while the reviewer is asked about the other', () => {
    // Arrange — the first, a probable match of the stored Tyra, goes nowhere until the reviewer chooses
    const plan = planOfPeople(
      [
        { id: 'first', born: BORN, ...shared },
        { id: 'second', ...shared },
      ],
      [{ id: 'stored', born: BORN }]
    )

    // Assert
    expect(saidOfEach(plan)['second']).toEqual([
      'NameMatch',
      'nothing chosen',
      ['server stored possible'],
    ])
  })

  it('should ask, choosing nothing, when the server holds one like it that the other is not like', () => {
    expect(
      saidOfEach(
        planOfPeople(
          [
            { id: 'first', given: 'Tyra Ann', ...shared },
            { id: 'second', given: 'Tyra Ann Beth', ...shared },
          ],
          [{ id: 'stored', given: 'Beth' }]
        )
      )['second']
    ).toEqual(['NameMatch', 'nothing chosen', ['server stored possible', 'imported first certain']])
  })
})

/** People few of whose names, birth dates and identifiers differ, so that many match. */
const peopleArbitrary = fc
  .array(
    fc.record({
      given: fc.constantFrom('Tyra', 'Tia', 'T'),
      born: fc.constantFrom(undefined, BORN, BORN_EARLIER),
      alsoIdentifiedBy: fc.subarray(['card-1', 'card-2']),
    }),
    { minLength: 2, maxLength: 5 }
  )
  .map((people) =>
    people.map(({ born, ...person }, index): PersonStated => ({
      ...person,
      id: `p-${index}`,
      ...(born === undefined ? {} : { born }),
    }))
  )

/** An import of people in two orders, onto a server that holds some of them already. */
const twoOrdersArbitrary = peopleArbitrary.chain((people) =>
  fc.record({
    people: fc.constant(people),
    reordered: fc.shuffledSubarray(people, { minLength: people.length }),
    onServer: fc.subarray(people, { maxLength: 2 }).map((held) =>
      // Each stored under its own identifier alone, so nobody has two there
      held.map(({ alsoIdentifiedBy: _, ...person }) => person)
    ),
  })
)

/** Every two people of `plan` one of whom is matched with the other, whichever comes first, in one order. */
const pairsMatchedIn = (plan: ImportPlan.Type): readonly string[] =>
  plan.entries
    .flatMap((entry) =>
      entry.incomingMatches.map(({ key }) =>
        [entry, Option.getOrThrow(ImportPlan.get(plan, key))]
          .map(RecordDesignation.designationOf)
          .toSorted()
          .join(' ')
      )
    )
    .toSorted()

/** The birth dates of everyone `plan` merges into one record without asking, by that record's literal, its own included. */
const birthDatesMergedUnasked = (plan: ImportPlan.Type): readonly (readonly string[])[] => {
  const goingSomewhere = plan.entries
    .filter((entry) => !RecordReviewed.isAskedOfReviewer(entry))
    .flatMap((entry) => {
      const into = ImportPlan.recordMergedIntoOf(plan, entry)
      const resources: readonly FhirResource[] = [
        IncomingResource.resourceOf(entry),
        ...Option.toArray(into),
      ]
      const literal = Option.match(into, {
        onNone: () => `new ${RecordDesignation.designationOf(entry)}`,
        onSome: (record) =>
          Option.match(ImportPlan.entryMergedIntoOf(plan, entry), {
            onNone: () => literalReferenceOf(record),
            onSome: (mergedInto) => `new ${RecordDesignation.designationOf(mergedInto)}`,
          }),
      })
      return resources.map((resource) => ({
        literal,
        born: resource.resourceType === 'Patient' ? resource.birthDate : null,
      }))
    })
  return Object.values(Arr.groupBy(goingSomewhere, ({ literal }) => literal)).map((people) =>
    Arr.dedupe(people.flatMap(({ born }) => (born === null ? [] : [born])))
  )
}

describe('suggestPlan, whatever order the files come in', () => {
  it('property: matches the same two people', () => {
    fc.assert(
      fc.property(twoOrdersArbitrary, ({ people, reordered, onServer }) => {
        expect(pairsMatchedIn(planOfPeople(reordered, onServer))).toEqual(
          pairsMatchedIn(planOfPeople(people, onServer))
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('property: merges nobody without asking into a record of someone born another day', () => {
    fc.assert(
      fc.property(twoOrdersArbitrary, ({ reordered, onServer }) => {
        const birthDates = birthDatesMergedUnasked(planOfPeople(reordered, onServer))

        expect(birthDates.filter((dates) => dates.length > 1)).toEqual([])
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('property: merges nobody by name alone without asking, and leaves nobody who matches unasked', () => {
    fc.assert(
      fc.property(twoOrdersArbitrary, ({ reordered, onServer }) => {
        const plan = planOfPeople(reordered, onServer)

        const unasked = plan.entries.filter((entry) => !RecordReviewed.isAskedOfReviewer(entry))

        expect(
          unasked.filter(({ incomingMatches, searchResult, suggestion }) => {
            const isMatchedByName =
              ResourceMatch.fuzzyMatchesOf(searchResult).length > 0 ||
              incomingMatches.some(({ grade }) => grade !== 'certain')
            return (
              isMatchedByName && suggestion.reason._tag !== 'SharesIdentifierWithIncomingRecord'
            )
          })
        ).toEqual([])
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})
