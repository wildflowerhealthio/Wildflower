import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { WhereKeptRecordGoes } from './plan-text.ts'
import {
  answeredTitle,
  AnswerRefused,
  answerRefusedText,
  answerText,
  differsFromText,
  leftUnlinkedText,
  leftUntickedLine,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsSeveralText,
  NONE_TICKED_AS_NOT_CLEAR_TEXT,
  noneTickedAsTwoDifferText,
  recordsAskedAboutLine,
  samePersonQuestionTitle,
  sharedNumberWarning,
  tickToUseExistingText,
  WhoTheyAre,
  type WhyListed,
  whyListedText,
} from './same-person-question-text.ts'

/** Covers every sentence of the card of a same-person question. */

describe('the question', () => {
  it('asks of Patients whether they are one person, and of Practitioners one practitioner', () => {
    expect(['Patient', 'Practitioner'].map(samePersonQuestionTitle)).toEqual([
      'Are these the same person?',
      'Are these the same practitioner?',
    ])
  })

  it('says how many records may be whom, how many more once some are answered, and that one is left', () => {
    const asked = {
      count: 4,
      resourceType: 'Patient',
      whom: Option.some('Tyra Banks'),
      whyTicked: LIKELY_ONES_TICKED_TEXT,
      isPartlyAnswered: false,
    }
    expect([
      recordsAskedAboutLine(asked),
      recordsAskedAboutLine({ ...asked, count: 2, whom: Option.none(), isPartlyAnswered: true }),
      recordsAskedAboutLine({ ...asked, resourceType: 'Practitioner', whom: Option.none() }),
      recordsAskedAboutLine({ ...asked, count: 1 }),
    ]).toEqual([
      '4 Patient records may be Tyra Banks. The likely ones start ticked.',
      '2 more Patient records may be one person. The likely ones start ticked.',
      '4 Practitioner records may be one practitioner. The likely ones start ticked.',
      '1 Patient record still needs your answer.',
    ])
  })

  it('says why none starts ticked', () => {
    expect([
      noneTickedAsTwoDifferText({
        record: 'a.har',
        otherRecord: 'b.har',
        whatDiffers: 'birth date',
      }),
      noneTickedAsSeveralText(2, 'Patient'),
      NONE_TICKED_AS_NOT_CLEAR_TEXT,
      tickToUseExistingText('Practitioner'),
    ]).toEqual([
      'None starts ticked, because a.har and b.har have different birth dates.',
      'They look like 2 different people, so none starts ticked.',
      'None starts ticked: nothing makes it clear.',
      'One already goes to an existing record: tick any other that is the same practitioner.',
    ])
  })

  it('says what becomes of the records left unticked, and which are asked about next', () => {
    expect([leftUntickedLine(0, 'Patient'), leftUntickedLine(2, 'Patient')]).toEqual([
      'Records left unticked are saved separately.',
      'Records left unticked are saved separately. 2 of them may be the same person, so you are asked about those next.',
    ])
  })
})

describe('whyListedText', () => {
  const patients: WhyListed = {
    resourceType: 'Patient',
    sharedNumber: Option.none(),
    nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    whatDiffers: Option.none(),
    otherRecord: Option.some('lab.pdf'),
  }

  it.each<readonly [string, Partial<WhyListed>]>([
    ['Same name and birth date as lab.pdf', {}],
    ['Same name and birth date', { otherRecord: Option.none() }],
    [
      'Same health card number, name and birth date as lab.pdf',
      { sharedNumber: Option.some('health card number') },
    ],
    [
      'Same name as lab.pdf, with no birth date to compare',
      { nameAgreement: Option.some(HumanNameAgreement.FamilyAndGivenUndated()) },
    ],
    [
      'Same family name and birth date as lab.pdf',
      { nameAgreement: Option.some(HumanNameAgreement.FamilyOnly()) },
    ],
    [
      'Same given name and birth date as lab.pdf',
      { nameAgreement: Option.some(HumanNameAgreement.GivenOnly()) },
    ],
    [
      'Same identifier as lab.pdf',
      { sharedNumber: Option.some('number'), nameAgreement: Option.none() },
    ],
    [
      'Same identifier as lab.pdf, but a different birth date',
      {
        sharedNumber: Option.some('number'),
        nameAgreement: Option.none(),
        whatDiffers: Option.some('birth date'),
      },
    ],
    ['Same name as lab.pdf', { resourceType: 'Practitioner' }],
    [
      'Same family name as lab.pdf',
      {
        resourceType: 'Practitioner',
        nameAgreement: Option.some(HumanNameAgreement.FamilyOnly()),
      },
    ],
  ])('says "%s"', (expected, parts) => {
    expect(whyListedText({ ...patients, ...parts })).toBe(expected)
  })

  it('says what else differs, from one record and from several', () => {
    expect([
      differsFromText('name', ['a.har']),
      differsFromText('name and birth date', ['a.har', 'b.har']),
    ]).toEqual(['Different name from a.har', 'Different name and birth date from a.har and b.har'])
  })
})

describe('sharedNumberWarning', () => {
  it('names each two once, what number they share and what differs, then what to do once', () => {
    const pair = {
      record: 'Tyra Banks from lab.pdf',
      otherRecord: 'Nadia Banks from clinic.har',
      sharedNumber: 'health card number',
      whatDiffers: 'name',
    } as const
    expect([
      sharedNumberWarning([pair]),
      sharedNumberWarning([
        { ...pair, whatDiffers: 'name and birth date' },
        {
          record: 'Jo Park from a.har',
          otherRecord: 'Jo Park from b.har',
          sharedNumber: 'number',
          whatDiffers: 'birth date',
        },
      ]),
    ]).toEqual([
      'Tyra Banks from lab.pdf and Nadia Banks from clinic.har have the same health card number, but different names. One file may have the wrong number. Check before you combine or import them.',
      'Tyra Banks from lab.pdf and Nadia Banks from clinic.har have the same health card number, but different names and birth dates. Jo Park from a.har and Jo Park from b.har have the same number, but different birth dates. One file may have the wrong number. Check before you combine or import them.',
    ])
  })
})

describe('answeredTitle', () => {
  it('says who the records are of, in place of the question', () => {
    expect([
      answeredTitle('Patient', WhoTheyAre.OnePerson({ name: 'Tyra Banks', apart: 0 })),
      answeredTitle('Practitioner', WhoTheyAre.OnePerson({ name: 'Dr. Smith', apart: 2 })),
      answeredTitle('Patient', WhoTheyAre.SeveralPeople()),
      answeredTitle('Patient', WhoTheyAre.Separate()),
      answeredTitle('Practitioner', WhoTheyAre.Separate()),
      answeredTitle('Patient', WhoTheyAre.NotSaid()),
    ]).toEqual([
      'Same person: Tyra Banks',
      'Same practitioner: Dr. Smith, apart from 2 records',
      'Several people',
      'Separate people',
      'Separate practitioners',
      'Decided record by record',
    ])
  })
})

describe('answerText', () => {
  const existing = WhereKeptRecordGoes.IntoServerRecord({ serverRecordTitle: 'Tyra Banks' })
  const asNew = WhereKeptRecordGoes.SavedAsNew()

  it('says all were kept separate, or each place the records go', () => {
    expect([
      answerText([{ count: 4, isCombined: false, whereItGoes: asNew }]),
      answerText([
        { count: 3, isCombined: true, whereItGoes: asNew },
        { count: 1, isCombined: false, whereItGoes: asNew },
      ]),
      answerText([
        { count: 2, isCombined: false, whereItGoes: existing },
        { count: 2, isCombined: false, whereItGoes: asNew },
      ]),
      answerText([
        { count: 2, isCombined: true, whereItGoes: WhereKeptRecordGoes.NotDecided() },
        { count: 1, isCombined: false, whereItGoes: WhereKeptRecordGoes.NotAdded() },
        { count: 1, isCombined: false, whereItGoes: WhereKeptRecordGoes.NotDecided() },
      ]),
    ]).toEqual([
      'Kept separate: each is saved as a new record.',
      '3 records are combined into one, which is saved as new. 1 record is saved separately.',
      '2 records go into the existing record Tyra Banks. 2 records are saved separately.',
      '2 records are combined into one, which needs a decision. 1 record is not added. 1 record needs a decision below.',
    ])
  })
})

describe('answerRefusedText', () => {
  it('says which ticked record the answer is refused for, why, and what to do', () => {
    const record = 'Tyra Banks from clinic.har'

    expect([
      answerRefusedText(AnswerRefused.GoesToAnotherExistingRecord({ record })),
      answerRefusedText(AnswerRefused.CannotBeCombined({ record })),
    ]).toEqual([
      "Tyra Banks from clinic.har goes into a different existing record from another ticked record, so they can't be combined. Untick one of them, or change where it goes on its own card first.",
      "Tyra Banks from clinic.har can't be combined with the other ticked records. Untick it and try again.",
    ])
  })
})

describe('leftUnlinkedText', () => {
  it('says how many records are linked to no one, and why, without the number, of a person and of a practitioner', () => {
    expect([leftUnlinkedText(1, 'Patient'), leftUnlinkedText(3, 'Practitioner')]).toEqual([
      "1 record isn't linked to any person. Its file names the person only by a number that more than one of these records have. It is linked once all the records with that number are combined.",
      "3 records aren't linked to any practitioner. Their files name the practitioner only by a number that more than one of these records have. They are linked once all the records with that number are combined.",
    ])
  })
})
