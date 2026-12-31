import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { CombineRefusal } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { tyraFrom } from '../plan.test-helpers.ts'
import { WhereKeptRecordGoes } from './plan-text.ts'
import {
  answeredTitle,
  answerRefusedText,
  answerText,
  differsFromText,
  leftUnlinkedText,
  leftUntickedLine,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsNotClearText,
  noneTickedAsSeveralText,
  noneTickedAsTwoDifferText,
  recordsAskedAboutLine,
  samePersonQuestionTitle,
  leftToDecideNotAsText,
  savedAsNewNotAsText,
  sharedIdentifierWarning,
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
      whyTicked: Option.some(LIKELY_ONES_TICKED_TEXT),
      isPartlyAnswered: false,
    }
    const toPutWithExisting = tickToUseExistingText(1, 'Patient')
    expect([
      recordsAskedAboutLine(asked),
      recordsAskedAboutLine({ ...asked, count: 2, whom: Option.none(), isPartlyAnswered: true }),
      recordsAskedAboutLine({ ...asked, resourceType: 'Practitioner', whom: Option.none() }),
      recordsAskedAboutLine({ ...asked, count: 1, whyTicked: Option.none() }),
      recordsAskedAboutLine({ ...asked, count: 1, whyTicked: Option.some(toPutWithExisting) }),
    ]).toEqual([
      '4 Patient records may be Tyra Banks. The likely ones start ticked.',
      '2 more Patient records may be one person. The likely ones start ticked.',
      '4 Practitioner records may be one practitioner. The likely ones start ticked.',
      '1 Patient record still needs your answer.',
      `1 Patient record still needs your answer. ${toPutWithExisting}`,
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
      noneTickedAsNotClearText('Patient'),
      tickToUseExistingText(1, 'Practitioner'),
      tickToUseExistingText(2, 'Patient'),
    ]).toEqual([
      'None starts ticked, because a.har and b.har have different birth dates.',
      'They look like 2 different people, so none starts ticked.',
      'None starts ticked: nothing shows which are the same person.',
      'One of these already goes to an existing record. Tick any others that are the same practitioner to put them there too.',
      'Some of these already go to an existing record. Tick any others that are the same person to put them there too.',
    ])
  })

  it('says what becomes of the records left unticked, which are asked about next, and which are decided on their own cards', () => {
    const leftUnticked = { resourceType: 'Patient', askedAboutNext: 0, decidedOnOwnCard: [] }
    expect([
      leftUntickedLine(leftUnticked),
      leftUntickedLine({ ...leftUnticked, askedAboutNext: 2 }),
      leftUntickedLine({ ...leftUnticked, decidedOnOwnCard: ['clinic.har'] }),
      leftUntickedLine({
        ...leftUnticked,
        askedAboutNext: 2,
        decidedOnOwnCard: ['clinic.har', 'hospital.har'],
      }),
    ]).toEqual([
      'Records left unticked are saved as new.',
      'Records left unticked are saved as new, apart from 2 that may be the same person, which you are asked about next.',
      'Records left unticked are saved as new, apart from clinic.har, which is decided on its own card below.',
      'Records left unticked are saved as new, apart from 2 that may be the same person, which you are asked about next, and clinic.har and hospital.har, which are decided on their own cards below.',
    ])
  })
})

describe('whyListedText', () => {
  const patients: WhyListed = {
    resourceType: 'Patient',
    sharedIdentifier: Option.none(),
    nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    whatDiffers: Option.none(),
    otherRecord: Option.some('lab.pdf'),
  }

  it.each<readonly [string, Partial<WhyListed>]>([
    ['Same name and birth date as lab.pdf', {}],
    ['Same name and birth date', { otherRecord: Option.none() }],
    [
      'Same health card number, name and birth date as lab.pdf',
      { sharedIdentifier: Option.some('health card number') },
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
      { sharedIdentifier: Option.some('identifier'), nameAgreement: Option.none() },
    ],
    [
      'Same identifier as lab.pdf, but a different birth date',
      {
        sharedIdentifier: Option.some('identifier'),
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

describe('sharedIdentifierWarning', () => {
  it('names each two once, what identifier they share and what differs, then what to do once, and once answered nothing of combining', () => {
    const pair = {
      record: 'Tyra Banks from lab.pdf',
      otherRecord: 'Nadia Banks from clinic.har',
      sharedIdentifier: 'health card number',
      whatDiffers: 'name',
    } as const
    expect([
      sharedIdentifierWarning({ pairs: [pair], isAnswered: false }),
      sharedIdentifierWarning({ pairs: [pair], isAnswered: true }),
      sharedIdentifierWarning({
        pairs: [
          { ...pair, whatDiffers: 'name and birth date' },
          {
            record: 'Jo Park from a.har',
            otherRecord: 'Jo Park from b.har',
            sharedIdentifier: 'identifier',
            whatDiffers: 'birth date',
          },
        ],
        isAnswered: false,
      }),
    ]).toEqual([
      'Tyra Banks from lab.pdf and Nadia Banks from clinic.har have the same health card number, but different names. One file may have the wrong health card number. Check before you combine or import them.',
      'Tyra Banks from lab.pdf and Nadia Banks from clinic.har have the same health card number, but different names. One file may have the wrong health card number. Check before you import them.',
      'Tyra Banks from lab.pdf and Nadia Banks from clinic.har have the same health card number, but different names and birth dates. Jo Park from a.har and Jo Park from b.har have the same identifier, but different birth dates. One file may have the wrong identifier. Check before you combine or import them.',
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
      'Each decided on its own',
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
      '3 records are combined into one, which is saved as new. 1 record is saved as new.',
      '2 records go into the existing record Tyra Banks. 2 records are saved as new.',
      '2 records are combined into one, which needs a decision. 1 record is not added. 1 record needs a decision below.',
    ])
  })
})

describe('leftUnlinkedText', () => {
  it('says how many records are linked to no one, and why, without the identifier, of a person and of a practitioner', () => {
    expect([leftUnlinkedText(1, 'Patient'), leftUnlinkedText(3, 'Practitioner')]).toEqual([
      "1 record isn't linked to any person. Its file names the person only by an identifier that more than one of these records has. It is linked once every record with that identifier is combined into one, or goes into one existing record.",
      "3 records aren't linked to any practitioner. Their files name the practitioner only by an identifier that more than one of these records has. They are linked once every record with that identifier is combined into one, or goes into one existing record.",
    ])
  })
})

describe('savedAsNewNotAsText', () => {
  it('says the combined record is saved as new, and names each existing record offered that it is not', () => {
    expect([
      savedAsNewNotAsText([]),
      savedAsNewNotAsText(['Tyra Banks']),
      savedAsNewNotAsText(['Tyra Banks, 1990-04-02', 'Tyra Banks, 1962-11-30']),
    ]).toEqual([
      'This is saved as a new record.',
      'This is saved as a new record, not as Tyra Banks, already on the server.',
      'This is saved as a new record, not as Tyra Banks, 1990-04-02 or Tyra Banks, 1962-11-30, already on the server.',
    ])
  })
})

describe('leftToDecideNotAsText', () => {
  it('says the combined record is none of the existing records offered, and needs a decision on its own card', () => {
    expect([
      leftToDecideNotAsText([]),
      leftToDecideNotAsText(['Tyra Banks']),
      leftToDecideNotAsText(['Tyra Banks, 1990-04-02', 'Tyra Banks, 1962-11-30']),
    ]).toEqual([
      'A record combined into it may already be on the server: it needs a decision on its own card.',
      'This is not Tyra Banks, already on the server, but a record combined into it may be another: it needs a decision on its own card.',
      'This is not Tyra Banks, 1990-04-02 or Tyra Banks, 1962-11-30, already on the server, but a record combined into it may be another: it needs a decision on its own card.',
    ])
  })
})

describe('answerRefusedText', () => {
  it('says why the ticked records cannot go into an existing record, naming the record refused for', () => {
    const record = RecordKeyed.keyOf(tyraFrom('lab.pdf'))
    const names = { record: 'T Banks from lab.pdf', existingRecord: 'Tyra Banks' }

    expect(
      [
        CombineRefusal.ExistingRecordTakenByAnother({ record }),
        CombineRefusal.GoesToExistingRecord({ record }),
        CombineRefusal.RecordIsNotTerminal({ record }),
        CombineRefusal.UndefinedForConstituents({ record }),
      ].map((refusal) => answerRefusedText(refusal, names))
    ).toEqual([
      "Tyra Banks is the server's record of T Banks from lab.pdf, which this import also brings, so the ticked records can't go into it. To put them there, choose the files again.",
      "T Banks from lab.pdf goes to another existing record by its identifier, so it can't go into Tyra Banks. Untick it.",
      "T Banks from lab.pdf is combined into another record, so it can't go into Tyra Banks on its own. Untick it.",
      "T Banks from lab.pdf can't go into Tyra Banks. Untick it.",
    ])
  })
})
