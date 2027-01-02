import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it, test } from 'vite-plus/test'

import * as HumanName from './human-name.ts'

describe('FhirR4HumanName', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(HumanName.Schema), (humanName) => {
        const fhir = Schema.encodeSync(HumanName.Schema)(humanName)
        const decoded = Schema.decodeSync(HumanName.Schema)(fhir)
        expect(decoded).toSchemaEqual(HumanName.Schema, humanName)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('displayName', () => {
  it('should join the given names and the family name', () => {
    expect(HumanName.displayName([{ given: ['Ada', 'Augusta'], family: 'Lovelace' }])).toBe(
      'Ada Augusta Lovelace'
    )
  })

  it('should drop blank given parts rather than doubling the space between names', () => {
    expect(HumanName.displayName([{ given: ['Ada', '', ' Augusta '], family: 'Lovelace' }])).toBe(
      'Ada Augusta Lovelace'
    )
  })

  it('should show the name text, trimmed and single-spaced, when it has one', () => {
    expect(HumanName.displayName([{ text: ' Ada  King ' }])).toBe('Ada King')
  })

  it('should show the name text over the given names and family it reads as', () => {
    expect(
      HumanName.displayName([{ text: 'OSEI DR. KWAME', family: 'OSEI', given: ['KWAME'] }])
    ).toBe('OSEI DR. KWAME')
  })

  it('should join the given names and family when the text is blank', () => {
    expect(HumanName.displayName([{ text: ' ', given: ['Ada'], family: 'Lovelace' }])).toBe(
      'Ada Lovelace'
    )
  })

  it('should skip a blank name for the next one on record', () => {
    expect(HumanName.displayName([{ given: [' '] }, { given: ['Ada'], family: 'Lovelace' }])).toBe(
      'Ada Lovelace'
    )
  })

  it('should be null when the record has no name', () => {
    expect(HumanName.displayName([])).toBeNull()
  })

  it('should show the official name over an old one listed first', () => {
    // Arrange
    const names = [
      { use: 'old', family: 'Smith', given: ['Jane'] },
      { use: 'official', family: 'Doe', given: ['Jane'] },
    ]

    // Act
    const name = HumanName.displayName(names)

    // Assert
    expect(name).toBe('Jane Doe')
  })

  it('should prefer an official name, then a usual one, then any other', () => {
    // Arrange
    const names = [
      { use: 'nickname', given: ['Addie'] },
      { use: 'usual', given: ['Ada'], family: 'King' },
      { use: 'official', given: ['Augusta Ada'], family: 'King' },
    ]

    // Act / Assert
    expect(HumanName.displayName(names)).toBe('Augusta Ada King')
    expect(HumanName.displayName(names.slice(0, 2))).toBe('Ada King')
  })

  it('should show a name with no use over a nickname', () => {
    expect(
      HumanName.displayName([
        { use: 'nickname', given: ['Nick'] },
        { given: ['Real'], family: 'Name' },
      ])
    ).toBe('Real Name')
  })

  it('should show a nickname when it is the only current name', () => {
    expect(
      HumanName.displayName([
        { use: 'old', given: ['Former'] },
        { use: 'nickname', given: ['Nick'] },
      ])
    ).toBe('Nick')
  })

  it('should keep record order between names of the same use', () => {
    expect(
      HumanName.displayName([
        { use: 'official', given: ['Ada'], family: 'Lovelace' },
        { use: 'official', given: ['Ada'], family: 'King' },
      ])
    ).toBe('Ada Lovelace')
  })

  it('should pass over a maiden name for the name in use', () => {
    expect(
      HumanName.displayName([
        { use: 'maiden', family: 'Byron', given: ['Ada'] },
        { family: 'Lovelace', given: ['Ada'] },
      ])
    ).toBe('Ada Lovelace')
  })

  it('should pass over a name whose period ended before now', () => {
    // Arrange
    const now = instant('2024-06-01T00:00:00Z')
    const names = [
      { use: 'official', family: 'Smith', given: ['Jane'], period: { end: '2020-01-01' } },
      { use: 'usual', family: 'Doe', given: ['Jane'] },
    ]

    // Act
    const name = HumanName.displayName(names, now)

    // Assert
    expect(name).toBe('Jane Doe')
  })

  it('should still show a name whose period ends after now', () => {
    // Arrange
    const now = instant('2024-06-01T00:00:00Z')
    const names = [
      { use: 'official', family: 'Smith', given: ['Jane'], period: { end: '2030-01-01' } },
      { use: 'usual', family: 'Doe', given: ['Jane'] },
    ]

    // Act / Assert
    expect(HumanName.displayName(names, now)).toBe('Jane Smith')
  })

  it('should keep a name current through the whole day its period ends on', () => {
    // Arrange — the last instant of the end date
    const names = [
      { use: 'official', family: 'Smith', given: ['Jane'], period: { end: '2024-06-01' } },
      { use: 'usual', family: 'Doe', given: ['Jane'] },
    ]

    // Act / Assert
    expect(HumanName.displayName(names, instant('2024-06-01T23:59:59.999Z'))).toBe('Jane Smith')
    expect(HumanName.displayName(names, instant('2024-06-02T00:00:00Z'))).toBe('Jane Doe')
  })

  it('should keep a name current through the whole month or year its period ends in', () => {
    // Arrange
    const endingIn = (end: string): readonly HumanName.Displayable[] => [
      { use: 'official', family: 'Smith', given: ['Jane'], period: { end } },
      { use: 'usual', family: 'Doe', given: ['Jane'] },
    ]

    // Act / Assert
    expect(HumanName.displayName(endingIn('2020-05'), instant('2020-05-31T23:59:59Z'))).toBe(
      'Jane Smith'
    )
    expect(HumanName.displayName(endingIn('2020-05'), instant('2020-06-01T00:00:00Z'))).toBe(
      'Jane Doe'
    )
    expect(HumanName.displayName(endingIn('2020'), instant('2020-12-31T23:59:59Z'))).toBe(
      'Jane Smith'
    )
    expect(HumanName.displayName(endingIn('2020'), instant('2021-01-01T00:00:00Z'))).toBe(
      'Jane Doe'
    )
  })

  it('should end a name with a full dateTime end at that instant', () => {
    // Arrange
    const names = [
      {
        use: 'official',
        family: 'Smith',
        given: ['Jane'],
        period: { end: '2024-06-01T12:00:00Z' },
      },
      { use: 'usual', family: 'Doe', given: ['Jane'] },
    ]

    // Act / Assert
    expect(HumanName.displayName(names, instant('2024-06-01T12:00:00Z'))).toBe('Jane Smith')
    expect(HumanName.displayName(names, instant('2024-06-01T12:00:01Z'))).toBe('Jane Doe')
  })

  it("should judge a decoded name's period by the same rule", () => {
    // Arrange — the decoded datatype carries `period.end` as a `DateTime`
    const now = instant('2024-06-01T00:00:00Z')
    const names = [
      Schema.decodeUnknownSync(HumanName.Schema)({
        use: 'official',
        family: 'Smith',
        given: ['Jane'],
        period: { end: '2020-01-01T00:00:00Z' },
      }),
      Schema.decodeUnknownSync(HumanName.Schema)({ family: 'Doe', given: ['Jane'] }),
    ]

    // Act / Assert
    expect(HumanName.displayName(names, now)).toBe('Jane Doe')
  })

  it('should keep a decoded name current through the whole day its period ends on', () => {
    // Arrange — a date-only end decodes to the last instant of that day
    const names = [
      Schema.decodeUnknownSync(HumanName.Schema)({
        use: 'official',
        family: 'Smith',
        given: ['Jane'],
        period: { end: '2024-06-01' },
      }),
      Schema.decodeUnknownSync(HumanName.Schema)({ use: 'usual', family: 'Doe', given: ['Jane'] }),
    ]

    // Act / Assert
    expect(HumanName.displayName(names, instant('2024-06-01T12:00:00Z'))).toBe('Jane Smith')
    expect(HumanName.displayName(names, instant('2024-06-02T00:00:00Z'))).toBe('Jane Doe')
  })

  it('should still name the person when every name on record is a former one', () => {
    expect(
      HumanName.displayName([
        { use: 'old', given: [' '] },
        { use: 'old', family: 'Smith', given: ['Jane'] },
        { use: 'maiden', family: 'Byron', given: ['Ada'] },
      ])
    ).toBe('Jane Smith')
  })

  it('should never return blank, untrimmed or double-spaced text', () => {
    fc.assert(
      fc.property(namesArb, (names) => {
        // Act
        const name = HumanName.displayName(names, NOW)

        // Assert
        expect(name === null || (name.length > 0 && name === name.trim())).toBe(true)
        expect(name?.includes('  ') ?? false).toBe(false)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should be null exactly when no name renders to anything', () => {
    fc.assert(
      fc.property(namesArb, (names) => {
        // Arrange
        const anyRenders = names.some(
          (name) =>
            [...(name.given ?? []), name.family ?? '', name.text ?? ''].join('').trim().length > 0
        )

        // Act
        const name = HumanName.displayName(names, NOW)

        // Assert
        expect(name === null).toBe(!anyRenders)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should always show a current official name over any former name', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ use: fc.constantFrom('old', 'maiden'), given: nonBlankArb })),
        nonBlankArb,
        fc.array(fc.record({ use: fc.constantFrom('old', 'maiden'), given: nonBlankArb })),
        (formerBefore, officialGiven, formerAfter) => {
          // Arrange
          const names = [
            ...formerBefore.map((former) => ({ use: former.use, given: [former.given] })),
            { use: 'official', given: [officialGiven] },
            ...formerAfter.map((former) => ({ use: former.use, given: [former.given] })),
          ]

          // Act
          const name = HumanName.displayName(names, NOW)

          // Assert
          expect(name).toBe(officialGiven.trim())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('partsOfText', () => {
  it.each([
    {
      form: 'given names then a family, a leading title in prefix, casing kept',
      text: 'DR J BROWN',
      parts: parts('BROWN', ['J'], { prefix: ['DR'] }),
    },
    {
      form: 'a dotted title leading the text, diacritics kept',
      text: 'Dr. Zoë  Nguyễn',
      parts: parts('Nguyễn', ['Zoë'], { prefix: ['Dr.'] }),
    },
    {
      form: 'a title alone before the family',
      text: 'DR SMITH',
      parts: parts('SMITH', [], { prefix: ['DR'] }),
    },
    {
      form: 'a title after the first word: family before it, given names after it',
      text: 'OSEI DR. KWAME',
      parts: parts('OSEI', ['KWAME'], { prefix: ['DR.'] }),
    },
    {
      form: 'a title after a family of several words',
      text: 'VAN DER BERG DR JAN PIETER',
      parts: parts('VAN DER BERG', ['JAN', 'PIETER'], { prefix: ['DR'] }),
    },
    {
      form: 'a title ending the words of one word: the family, no given names',
      text: 'OSEI DR.',
      parts: parts('OSEI', [], { prefix: ['DR.'] }),
    },
    {
      form: 'a title ending the words: read around the name, not splitting it',
      text: 'John Smith Dr',
      parts: parts('Smith', ['John'], { prefix: ['Dr'] }),
    },
    {
      form: 'a title after a comma: read around the name',
      text: 'John Smith, Dr.',
      parts: parts('Smith', ['John'], { prefix: ['Dr.'] }),
    },
    {
      form: 'one comma, a title trailing the given names: read around the name',
      text: 'Smith, John Dr.',
      parts: parts('Smith', ['John'], { prefix: ['Dr.'] }),
    },
    {
      form: 'a credential ending the words without a comma',
      text: 'DR J BROWN MD',
      parts: parts('BROWN', ['J'], { prefix: ['DR'], suffix: ['MD'] }),
    },
    {
      form: 'a dotted credential ending the words without a comma',
      text: 'John Smith M.D.',
      parts: parts('Smith', ['John'], { suffix: ['M.D.'] }),
    },
    {
      form: 'a title after the first word, a credential ending the words',
      text: 'OSEI DR. KWAME MD',
      parts: parts('OSEI', ['KWAME'], { prefix: ['DR.'], suffix: ['MD'] }),
    },
    {
      form: 'a title after the first word, a credential after a comma',
      text: 'OSEI DR. KWAME, MD',
      parts: parts('OSEI', ['KWAME'], { prefix: ['DR.'], suffix: ['MD'] }),
    },
    {
      form: 'a title after the first word, a generational suffix trailing',
      text: 'OSEI DR. KWAME JR.',
      parts: parts('OSEI', ['KWAME'], { prefix: ['DR.'], suffix: ['JR.'] }),
    },
    {
      form: 'credentials and suffixes after commas and without, in the order written',
      text: 'DR J BROWN JR, MD, PhD',
      parts: parts('BROWN', ['J'], { prefix: ['DR'], suffix: ['JR', 'MD', 'PhD'] }),
    },
    {
      form: 'one comma, a credential and a suffix trailing the given names',
      text: 'Schmitt, John Jr MD',
      parts: parts('Schmitt', ['John'], { suffix: ['Jr', 'MD'] }),
    },
    {
      form: 'a title both leading and after the first word',
      text: 'Dr. Osei Dr. Kwame',
      parts: parts('Osei', ['Kwame'], { prefix: ['Dr.', 'Dr.'] }),
    },
    {
      form: 'one comma: the comma, not a title after it, ends the family',
      text: 'Brown, Dr. Jonathan',
      parts: parts('Brown', ['Jonathan'], { prefix: ['Dr.'] }),
    },
    {
      form: 'one comma, a title leading the family',
      text: 'Dr. Brown, Jonathan',
      parts: parts('Brown', ['Jonathan'], { prefix: ['Dr.'] }),
    },
    {
      form: 'three commas: read as spaces, so a title among the words splits',
      text: 'Roy, Dr., Anne, Marie',
      parts: parts('Roy', ['Anne', 'Marie'], { prefix: ['Dr.'] }),
    },
    {
      form: 'a credential that is also a name: kept as a name',
      text: 'Nguyen, Do',
      parts: parts('Nguyen', ['Do']),
    },
    {
      form: 'dotted initials spelling a title: a given name, not a title',
      text: 'D.R. SMITH',
      parts: parts('SMITH', ['D.R.']),
    },
    {
      form: 'dotted initials spelling a title among the words: no split',
      text: 'Dr. J. D.R. Smith',
      parts: parts('Smith', ['J.', 'D.R.'], { prefix: ['Dr.'] }),
    },
    {
      form: 'a title alone: no family name',
      text: 'Dr.',
      parts: Option.none(),
    },
    {
      form: 'credentials alone: no family name',
      text: 'MD, PhD',
      parts: Option.none(),
    },
    {
      form: 'blank text: no family name',
      text: ' , ',
      parts: Option.none(),
    },
  ])('should read $form', ({ text, parts: expected }) => {
    expect(HumanName.partsOfText(text)).toEqual(expected)
  })

  it('should read given names then a family name as written', () => {
    fc.assert(
      fc.property(fc.array(nameWordArb, { maxLength: 3 }), nameWordArb, (given, family) => {
        expect(HumanName.partsOfText([...given, family].join(' '))).toEqual(parts(family, given))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read a family name before one comma, given names after it, as written', () => {
    fc.assert(
      fc.property(
        fc.array(nameWordArb, { minLength: 1, maxLength: 3 }),
        fc.array(nameWordArb, { minLength: 1, maxLength: 3 }),
        (family, given) => {
          expect(HumanName.partsOfText(`${family.join(' ')}, ${given.join(' ')}`)).toEqual(
            parts(family.join(' '), given)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should split a name at a title among its words, whatever its case and dots', () => {
    fc.assert(
      fc.property(
        fc.array(nameWordArb, { minLength: 1, maxLength: 3 }),
        titleArb,
        fc.array(nameWordArb, { minLength: 1, maxLength: 3 }),
        (family, title, given) => {
          expect(HumanName.partsOfText([...family, title, ...given].join(' '))).toEqual(
            parts(family.join(' '), given, { prefix: [title] })
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read a leading title into prefix and the name as it reads without it', () => {
    fc.assert(
      fc.property(
        titleArb,
        fc.array(nameWordArb, { minLength: 1, maxLength: 4 }),
        (title, words) => {
          expect(HumanName.partsOfText(`${title} ${words.join(' ')}`)).toEqual(
            Option.map(HumanName.partsOfText(words.join(' ')), (read) => ({
              ...read,
              prefix: [title, ...read.prefix],
            }))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read trailing titles, credentials and suffixes around the name, comma or not', () => {
    fc.assert(
      fc.property(
        fc.array(nameWordArb, { minLength: 1, maxLength: 4 }),
        fc.array(aroundWordArb, { minLength: 1, maxLength: 3 }),
        fc.boolean(),
        (words, trailing, withComma) => {
          // Arrange
          const text = `${words.join(' ')}${withComma ? ',' : ''} ${trailing.map(({ word }) => word).join(' ')}`

          // Act
          const read = HumanName.partsOfText(text)

          // Assert
          expect(read).toEqual(
            Option.map(HumanName.partsOfText(words.join(' ')), (name) => ({
              ...name,
              prefix: trailing.filter(({ isTitle }) => isTitle).map(({ word }) => word),
              suffix: trailing.filter(({ isTitle }) => !isTitle).map(({ word }) => word),
            }))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('partsOf', () => {
  it('should read the family and given names a name states, a leading title in prefix', () => {
    expect(
      HumanName.partsOf({ family: ' Dr  Van  Berg ', given: ['Ann Marie'], text: 'ignored' })
    ).toEqual(parts('Van Berg', ['Ann', 'Marie'], { prefix: ['Dr'] }))
  })

  it('should read the text of a name that states neither', () => {
    expect(HumanName.partsOf({ given: [], text: 'OSEI DR. KWAME' })).toEqual(
      parts('OSEI', ['KWAME'], { prefix: ['DR.'] })
    )
  })

  it('should read no family name from given names alone', () => {
    expect(HumanName.partsOf({ given: ['Solo'], text: 'Solo Smith' })).toEqual(Option.none())
  })
})

// Helpers

/** `iso` as a `DateTime`, failing the test when it does not parse. */
describe('hasComparable', () => {
  it('should hold of names with a family name among them, structured or read from text, and of no others', () => {
    expect(
      [
        [{ family: 'Brown' }],
        [{ text: 'Ann Brown' }],
        [{ text: 'DR J BROWN' }],
        [{ given: ['Solo'] }, { family: 'Brown' }],
        [{ given: ['Ann'] }],
        [],
      ].map((names) => HumanName.hasComparable(names))
    ).toEqual([true, true, true, true, false, false])
  })
})

describe('comparablesOf', () => {
  it('should read a text-only name as given names then a family, and drop a name with no family', () => {
    const names = [{ text: ' Dr. Ann  Marie Brown ' }, { given: ['Solo'] }, {}]

    expect(HumanName.comparablesOf(names)).toEqual([{ family: 'brown', given: ['ann', 'marie'] }])
  })

  it.each([
    {
      form: 'one comma: family first',
      text: 'Schmitt, John Jacob',
      name: { family: 'schmitt', given: ['john', 'jacob'] },
    },
    {
      form: 'one comma, a title leading the given names: family first, the title dropped',
      text: 'Schmitt, Dr. John',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma before a credential: the credential dropped, given names then family',
      text: 'John Schmitt, MD',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma before a dotted credential: the credential dropped',
      text: 'Schmitt, M.D.',
      name: { family: 'schmitt', given: [] },
    },
    {
      form: 'two commas, the last before a credential: the credential dropped, family first',
      text: 'Schmitt, John, RPh',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'two commas, the last before a generational suffix: the suffix dropped, family first',
      text: 'Schmitt, John, Jr',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma and a generational suffix trailing the given names: the suffix dropped, family first',
      text: 'Schmitt, John Jr.',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'a trailing comma: the empty part dropped, given names then family',
      text: 'John Smith,',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'one comma before a given name that is also a credential elsewhere: family first',
      text: 'Nguyen, Do',
      name: { family: 'nguyen', given: ['do'] },
    },
    {
      form: 'two credentials after commas: both dropped, given names then family',
      text: 'John Smith, MD, PhD',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'no comma and a trailing generational suffix: the suffix dropped',
      text: 'John Smith Jr',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'a title after the first word: family before it, given names after it',
      text: 'ROY DR. ANNE',
      name: { family: 'roy', given: ['anne'] },
    },
    {
      form: 'a title ending the text: dropped, given names then family',
      text: 'John Smith Dr',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'a credential ending the text without a comma: dropped',
      text: 'DR J BROWN MD',
      name: { family: 'brown', given: ['j'] },
    },
    {
      form: 'three commas: given names then family, the commas read as spaces',
      text: 'Schmitt, John, Jacob, MD',
      name: { family: 'jacob', given: ['schmitt', 'john'] },
    },
  ])('should read a text-only name with $form', ({ text, name }) => {
    expect(HumanName.comparablesOf([{ text }])).toEqual([name])
  })
})

describe('familySearchWordsOf', () => {
  it('should give the words of the family names, each once, without titles, credentials, suffixes and initials, one letter of a script without case being a name', () => {
    const names = [
      { family: 'Dr Brown-Smith Jr', given: ['Jonathan'] },
      { text: 'J. BRÖWN MD' },
      { family: 'O', given: ['Ann'] },
      { family: '李', given: ['Min'] },
      { family: '-', given: ['Ann'] },
    ]

    expect(HumanName.familySearchWordsOf(names)).toEqual(['brown-smith', 'brown', '李'])
  })
})

const instant = (iso: string): DateTime.Utc => DateTime.unsafeMake(iso)

const NOW = instant('2024-06-01T00:00:00Z')

/** A name part, possibly blank or padded, but never double-spaced inside. */
const partArb = fc.string().filter((text) => !text.includes('  '))

/** A name part with at least one non-whitespace character. */
const nonBlankArb = partArb.filter((text) => text.trim().length > 0)

/** Loosely-typed names, the way raw wire JSON carries them. */
const namesArb = fc.array(
  fc.record(
    {
      use: fc.constantFrom('usual', 'official', 'temp', 'nickname', 'anonymous', 'old', 'maiden'),
      given: fc.array(partArb),
      family: partArb,
      text: partArb,
      period: fc.record(
        { end: fc.constantFrom('2020-01-01', '2024-06', '2030', 'not a date') },
        { requiredKeys: [] }
      ),
    },
    { requiredKeys: [] }
  )
)

/** A word of a name that is not a title, a credential or a generational suffix, cased any way. */
const nameWordArb = fc
  .stringMatching(/^[A-Za-zÀ-ÿ'-]{1,10}$/u)
  .filter((word) => !HumanName.isTitleCredentialOrSuffix(word))

/** The parts `partsOfText` reads, `prefix` and `suffix` empty unless given. */
const parts = (
  family: string,
  given: readonly string[],
  around: { readonly prefix?: readonly string[]; readonly suffix?: readonly string[] } = {}
): Option.Option<HumanName.Parts> =>
  Option.some({ family, given, prefix: around.prefix ?? [], suffix: around.suffix ?? [] })

/** A doctor's title, cased any way, with or without its dot. */
const titleArb = fc
  .tuple(fc.constantFrom('dr', 'doctor'), fc.boolean(), fc.boolean())
  .map(
    ([title, upperCased, dotted]) =>
      `${upperCased ? title.toUpperCase() : title}${dotted ? '.' : ''}`
  )

/** A word written around a name: a title, or a credential or generational suffix cased any way. */
const aroundWordArb = fc.oneof(
  titleArb.map((word) => ({ word, isTitle: true })),
  fc
    .tuple(
      fc.constantFrom('MD', 'M.D.', 'RPh', 'PharmD', 'PhD', 'Jr', 'Jr.', 'Sr', 'III'),
      fc.boolean()
    )
    .map(([word, upperCased]) => ({ word: upperCased ? word.toUpperCase() : word, isTitle: false }))
)

/** A name of the wire `fields`, decoded. */
const nameOf = (fields: object): typeof HumanName.Schema.Type =>
  Schema.decodeUnknownSync(HumanName.Schema)(fields)

/** `names` as they are written. */
const writtenNames = (names: readonly (typeof HumanName.Schema.Type)[]): unknown =>
  names.map((name) => Schema.encodeSync(HumanName.Schema)(name))

describe('isCoveredBy', () => {
  it('should cover a name by one of the same family whose given names start with its own, ignoring case', () => {
    expect(
      HumanName.isCoveredBy(
        nameOf({ family: 'Okafor', given: ['Nadia'] }),
        nameOf({ family: 'OKAFOR', given: ['NADIA', 'TOBY'] })
      )
    ).toBe(true)
  })

  it('should not cover a name whose given names are not the first of the other', () => {
    expect(
      HumanName.isCoveredBy(
        nameOf({ family: 'OKAFOR', given: ['TOBY'] }),
        nameOf({ family: 'OKAFOR', given: ['NADIA', 'TOBY'] })
      )
    ).toBe(false)
  })

  it('should not cover a name by one with fewer given names', () => {
    expect(
      HumanName.isCoveredBy(
        nameOf({ family: 'OKAFOR', given: ['NADIA', 'TOBY'] }),
        nameOf({ family: 'OKAFOR', given: ['NADIA'] })
      )
    ).toBe(false)
  })

  it('should cover each other two names equal but for their text, prefixes and suffixes', () => {
    const plain = nameOf({ family: 'HALLORAN', given: ['SIMON'], text: 'SIMON HALLORAN' })
    const titled = nameOf({ family: 'Halloran ', given: ['Simon'], prefix: ['DR.'], text: 'X' })

    expect([HumanName.isCoveredBy(plain, titled), HumanName.isCoveredBy(titled, plain)]).toEqual([
      true,
      true,
    ])
  })

  it('should cover a name with no use or period by a current one with them, and not the other way', () => {
    const plain = nameOf({ family: 'Okafor', given: ['Nadia'] })
    const official = nameOf({
      family: 'Okafor',
      given: ['Nadia'],
      use: 'official',
      period: { start: '2010-01-01' },
    })

    expect([
      HumanName.isCoveredBy(plain, official),
      HumanName.isCoveredBy(official, plain),
    ]).toEqual([true, false])
  })

  it('should not cover a name with no use or period by a maiden, old or nickname one, nor by one whose period ended', () => {
    const plain = nameOf({ family: 'Ashford', given: ['Tyra'] })
    const others = [
      { use: 'maiden' },
      { use: 'old' },
      { use: 'nickname' },
      { use: 'usual', period: { end: '2010' } },
    ].map((fields) => nameOf({ family: 'Ashford', given: ['Tyra', 'Jane'], ...fields }))

    expect(others.map((other) => HumanName.isCoveredBy(plain, other))).toEqual([
      false,
      false,
      false,
      false,
    ])
  })

  it('should not cover a name by one of another use or period', () => {
    expect([
      HumanName.isCoveredBy(
        nameOf({ family: 'Okafor', given: ['Nadia'], use: 'official' }),
        nameOf({ family: 'Okafor', given: ['Nadia'], use: 'old' })
      ),
      HumanName.isCoveredBy(
        nameOf({ family: 'Okafor', given: ['Nadia'], period: { end: '2010-01-01' } }),
        nameOf({ family: 'Okafor', given: ['Nadia'], period: { end: '2011-01-01' } })
      ),
    ]).toEqual([false, false])
  })

  it('should neither cover nor be covered by a name with no family name, even one whose text reads as one', () => {
    const textOnly = nameOf({ text: 'Nadia Okafor' })
    const full = nameOf({ family: 'Okafor', given: ['Nadia'] })

    expect([HumanName.isCoveredBy(textOnly, full), HumanName.isCoveredBy(full, textOnly)]).toEqual([
      false,
      false,
    ])
  })
})

describe('withPrefixesAndSuffixesOf', () => {
  it('should add the credentials the covering name lacks, ignoring case, after its own, but no title when it has one, and keep its text', () => {
    const covering = nameOf({
      family: 'HALLORAN',
      given: ['SIMON', 'PAUL'],
      prefix: ['Dr.'],
      text: 'SIMON PAUL HALLORAN',
    })
    const covered = nameOf({
      family: 'HALLORAN',
      given: ['SIMON'],
      prefix: ['DR.', 'Prof.'],
      suffix: ['MD'],
    })

    expect(writtenNames([HumanName.withPrefixesAndSuffixesOf(covering, covered)])).toEqual(
      writtenNames([
        nameOf({
          family: 'HALLORAN',
          given: ['SIMON', 'PAUL'],
          prefix: ['Dr.'],
          suffix: ['MD'],
          text: 'SIMON PAUL HALLORAN',
        }),
      ])
    )
  })

  it('should add the titles and generational suffix of a covered name to a covering name that carries none', () => {
    const covering = nameOf({ family: 'Smith', given: ['John', 'Paul'], suffix: ['MD'] })
    const covered = nameOf({
      family: 'Smith',
      given: ['John'],
      prefix: ['Dr'],
      suffix: ['Jr', 'PhD'],
    })

    expect(writtenNames([HumanName.withPrefixesAndSuffixesOf(covering, covered)])).toEqual(
      writtenNames([
        nameOf({
          family: 'Smith',
          given: ['John', 'Paul'],
          prefix: ['Dr'],
          suffix: ['MD', 'Jr', 'PhD'],
        }),
      ])
    )
  })
})

describe('combinedNamesOf', () => {
  it("should keep a patient's current and former names, leaving out each the other covers", () => {
    const names = [
      { family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' },
      { family: 'Okafor', given: ['Nadia'] },
      { family: 'OKAFOR', given: ['NADIA', 'TOBY'], text: 'OKAFOR, NADIA TOBY' },
      { family: 'OKAFOR', given: ['TOBY'], text: 'OKAFOR TOBY' },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({ family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' }),
        nameOf({ family: 'Okafor', given: ['Nadia', 'TOBY'], text: 'Okafor, Nadia TOBY' }),
      ])
    )
  })

  it("should fold a practitioner's names into the fullest, with the prefix it lacked", () => {
    const names = [
      { family: 'HALLORAN', given: ['SIMON', 'PAUL'], text: 'SIMON PAUL HALLORAN' },
      { family: 'HALLORAN', given: ['SIMON'], text: 'SIMON HALLORAN' },
      { family: 'HALLORAN', given: ['SIMON'], prefix: ['DR.'], text: 'HALLORAN DR. SIMON' },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({
          family: 'HALLORAN',
          given: ['SIMON', 'PAUL'],
          prefix: ['DR.'],
          text: 'SIMON PAUL HALLORAN',
        }),
      ])
    )
  })

  it('should keep a covering name in its own place, after a name it covers', () => {
    const nadia = nameOf({ family: 'Okafor', given: ['Nadia'] })
    const ann = nameOf({ family: 'Hale', given: ['Ann'] })
    const nadiaToby = nameOf({ family: 'Okafor', given: ['Nadia', 'Toby'] })

    expect(HumanName.combinedNamesOf([nadia, ann, nadiaToby])).toEqual([ann, nadiaToby])
  })

  it('should keep every name with no family name, and every name none covers', () => {
    const names = [{ text: 'Nadia Okafor' }, { text: 'Nadia Okafor' }, { family: 'Hale' }].map(
      nameOf
    )

    expect(HumanName.combinedNamesOf(names)).toEqual(names)
  })

  test('property: every name is covered by a name kept, and no name kept is covered by another kept', () => {
    const coverableName = fc.record({
      family: fc.constantFrom('Okafor', 'OKAFOR', 'Hale'),
      given: fc.subarray(['Nadia', 'Toby', 'NADIA']),
      use: fc.constantFrom(undefined, 'old'),
    })
    fc.assert(
      fc.property(fc.array(coverableName, { maxLength: 6 }), (wireNames) => {
        const names = wireNames.map(nameOf)
        const kept = HumanName.combinedNamesOf(names)
        expect({
          everyNameCovered: names.every((name) =>
            kept.some((keptName) => HumanName.isCoveredBy(name, keptName))
          ),
          anyKeptCovered: kept.some((name, index) =>
            kept.some(
              (other, otherIndex) => otherIndex !== index && HumanName.isCoveredBy(name, other)
            )
          ),
        }).toEqual({ everyNameCovered: true, anyKeptCovered: false })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('combinedNamesOf, titles and credentials written in the parts', () => {
  it('should fold a title written in the given names of a name covered into the prefix', () => {
    const names = [
      { family: 'HALLORAN', given: ['SIMON', 'PAUL'], text: 'SIMON PAUL HALLORAN' },
      { family: 'HALLORAN', given: ['DR.', 'SIMON'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({
          family: 'HALLORAN',
          given: ['SIMON', 'PAUL'],
          prefix: ['DR.'],
          text: 'SIMON PAUL HALLORAN',
        }),
      ])
    )
  })

  it('should fold a credential written in the family name of a name covered into the suffix', () => {
    const names = [
      { family: 'HALLORAN', given: ['SIMON', 'PAUL'] },
      { family: 'HALLORAN MD', given: ['SIMON'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([nameOf({ family: 'HALLORAN', given: ['SIMON', 'PAUL'], suffix: ['MD'] })])
    )
  })

  it('should not add a title the covering name writes in its own parts, whatever its case and dots', () => {
    const names = [
      { family: 'HALLORAN', given: ['DR.', 'SIMON', 'PAUL'] },
      { family: 'HALLORAN', given: ['SIMON'], prefix: ['Dr'] },
      { family: 'HALLORAN', given: ['Dr.', 'SIMON'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([nameOf({ family: 'HALLORAN', given: ['Dr.', 'SIMON', 'PAUL'] })])
    )
  })

  it('should take two names that differ only by a title in the parts as one, the earlier standing with the title in its prefix', () => {
    const plainFirst = [
      { family: 'HALLORAN', given: ['SIMON'] },
      { family: 'HALLORAN', given: ['DR.', 'SIMON'] },
    ].map(nameOf)
    const titledFirst = plainFirst.toReversed()

    expect([
      writtenNames(HumanName.combinedNamesOf(plainFirst)),
      writtenNames(HumanName.combinedNamesOf(titledFirst)),
    ]).toEqual([
      writtenNames([nameOf({ family: 'HALLORAN', given: ['SIMON'], prefix: ['DR.'] })]),
      writtenNames([nameOf({ family: 'HALLORAN', given: ['DR.', 'SIMON'] })]),
    ])
  })
})

describe('combinedNamesOf, words at odds', () => {
  it('should keep apart two names whose generational suffixes differ, written as suffixes or in the parts', () => {
    const asSuffixes = [
      { family: 'Smith', given: ['John'], suffix: ['Sr'] },
      { family: 'Smith', given: ['John'], suffix: ['Jr'] },
    ].map(nameOf)
    const inParts = [
      { family: 'Smith Sr', given: ['John'] },
      { family: 'Smith', given: ['John', 'Jr'] },
    ].map(nameOf)

    expect([HumanName.combinedNamesOf(asSuffixes), HumanName.combinedNamesOf(inParts)]).toEqual([
      asSuffixes,
      inParts,
    ])
  })

  it('should keep apart two names whose titles have none in common', () => {
    const names = [
      { family: 'Smith', given: ['Sam'], prefix: ['Mr'] },
      { family: 'Smith', given: ['Sam'], prefix: ['Mrs'] },
    ].map(nameOf)

    expect(HumanName.combinedNamesOf(names)).toEqual(names)
  })

  it('should fold credentials together, which are never at odds', () => {
    const names = [
      { family: 'Halloran', given: ['Simon', 'Paul'], suffix: ['MD'] },
      { family: 'Halloran', given: ['Simon'], suffix: ['PhD'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({ family: 'Halloran', given: ['Simon', 'Paul'], suffix: ['MD', 'PhD'] }),
      ])
    )
  })

  it('should make one name with the generational suffix of a name that alone carries one, whichever comes first', () => {
    const plain = { family: 'Smith', given: ['John'] }
    const junior = { family: 'Smith', given: ['John'], suffix: ['Jr'] }

    expect([
      writtenNames(HumanName.combinedNamesOf([plain, junior].map(nameOf))),
      writtenNames(HumanName.combinedNamesOf([junior, plain].map(nameOf))),
    ]).toEqual([
      writtenNames([nameOf({ family: 'Smith', given: ['John'], suffix: ['Jr'] })]),
      writtenNames([nameOf(junior)]),
    ])
  })

  it('should not fold two names at odds into one name that covers both, the second standing in its own place', () => {
    const names = [
      { family: 'Smith', given: ['John'] },
      { family: 'Smith', given: ['John'], suffix: ['Jr'] },
      { family: 'Smith', given: ['John'], suffix: ['Sr'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({ family: 'Smith', given: ['John'], suffix: ['Jr'] }),
        nameOf({ family: 'Smith', given: ['John'], suffix: ['Sr'] }),
      ])
    )
  })

  it('should fold a name that took a generational suffix into one that carries it and more', () => {
    const names = [
      { family: 'Okafor' },
      { family: 'Okafor', suffix: ['Jr'] },
      { family: 'Okafor', suffix: ['Jr', 'Sr'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([nameOf({ family: 'Okafor', suffix: ['Jr', 'Sr'] })])
    )
  })

  it('should keep a current name beside a maiden name that would cover it', () => {
    const names = [
      { family: 'Ashford', given: ['Tyra'] },
      { use: 'maiden', family: 'Ashford', given: ['Tyra', 'Jane'], period: { end: '2010' } },
    ].map(nameOf)

    expect(HumanName.combinedNamesOf(names)).toEqual(names)
  })

  test('property: combining the names it gives again changes nothing', () => {
    const someName = fc.record(
      {
        family: fc.constantFrom('Okafor', 'OKAFOR', 'Okafor MD', 'Hale'),
        given: fc.subarray(['Dr.', 'Nadia', 'Toby', 'NADIA', 'Jr']),
        prefix: fc.subarray(['Dr', 'Mrs', 'Ms']),
        suffix: fc.subarray(['MD', 'Jr', 'Sr']),
        use: fc.constantFrom(undefined, 'old', 'official'),
      },
      { requiredKeys: ['family', 'given'] }
    )
    fc.assert(
      fc.property(fc.array(someName, { maxLength: 5 }), (wireNames) => {
        const once = HumanName.combinedNamesOf(wireNames.map(nameOf))

        expect(writtenNames(HumanName.combinedNamesOf(once))).toEqual(writtenNames(once))
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('combinedNamesOf, titles a covering name lacks', () => {
  it('should keep apart a name with a title the other lacks while the other has one', () => {
    const withDoctor = [
      { family: 'Banks', given: ['Tyra', 'Belle'], prefix: ['Mrs'] },
      { family: 'Banks', given: ['Tyra'], prefix: ['Mrs', 'Dr'] },
    ].map(nameOf)
    const withProfessor = [
      { family: 'Banks', given: ['Tyra', 'Belle'], prefix: ['Dr'] },
      { family: 'Banks', given: ['Tyra'], prefix: ['Dr', 'Prof'] },
    ].map(nameOf)

    expect([
      HumanName.combinedNamesOf(withDoctor),
      HumanName.combinedNamesOf(withProfessor),
    ]).toEqual([withDoctor, withProfessor])
  })

  it('should fold a title into a covering name that carries none, whichever comes first', () => {
    const doctor = { family: 'Banks', given: ['Tyra'], prefix: ['Dr'] }
    const fuller = { family: 'Banks', given: ['Tyra', 'Belle'] }
    const combined = writtenNames([
      nameOf({ family: 'Banks', given: ['Tyra', 'Belle'], prefix: ['Dr'] }),
    ])

    expect([
      writtenNames(HumanName.combinedNamesOf([doctor, fuller].map(nameOf))),
      writtenNames(HumanName.combinedNamesOf([fuller, doctor].map(nameOf))),
    ]).toEqual([combined, combined])
  })
})

describe('combinedNamesOf, casing', () => {
  /** What the names of `wireNames` combine into, in the order given and in the reverse. */
  const combinedEitherWay = (wireNames: readonly object[]): readonly unknown[] =>
    [wireNames, wireNames.toReversed()].map((ordered) =>
      writtenNames(HumanName.combinedNamesOf(ordered.map(nameOf)))
    )

  it('should keep the more detailed casing of two names that differ only in case, in the parts and the text, whichever comes first', () => {
    const shouted = { family: 'DOE', given: ['JOHN'], text: 'JOHN DOE' }
    const cased = { family: 'Doe', given: ['John'], text: 'John Doe' }
    const combined = writtenNames([nameOf(cased)])

    expect(combinedEitherWay([shouted, cased])).toEqual([combined, combined])
  })

  it('should write each word the covered name cases in its casing, and leave a word only the covering name has', () => {
    const full = { family: 'OKAFOR', given: ['NADIA', 'TOBY'], text: 'OKAFOR, NADIA TOBY' }
    const cased = { family: 'Okafor', given: ['Nadia'] }
    const combined = writtenNames([
      nameOf({ family: 'Okafor', given: ['Nadia', 'TOBY'], text: 'Okafor, Nadia TOBY' }),
    ])

    expect(combinedEitherWay([full, cased])).toEqual([combined, combined])
  })

  it('should prefer the casing that says more inside a word', () => {
    const plain = { family: "Mcdonald-O'brien", given: ['Deshawn'] }
    const detailed = { family: "McDonald-O'Brien", given: ['DeShawn'] }
    const combined = writtenNames([nameOf(detailed)])

    expect(combinedEitherWay([plain, detailed])).toEqual([combined, combined])
  })

  it('should write a small-letter particle over capitals, whichever comes first', () => {
    const cruz = [
      { family: 'DE LA CRUZ', given: ['ANA'], text: 'DE LA CRUZ, ANA' },
      { family: 'de la Cruz', given: ['Ana'], text: 'de la Cruz, Ana' },
    ]
    const damme = [
      { family: 'VAN DAMME', given: ['JAN', 'PIET'] },
      { family: 'van Damme', given: ['Jan'] },
    ]
    const hooft = [
      { family: "'T HOOFT", given: ['ANN'] },
      { family: "'t Hooft", given: ['Ann'] },
    ]

    expect([cruz, damme, hooft].map(combinedEitherWay)).toEqual(
      [
        { family: 'de la Cruz', given: ['Ana'], text: 'de la Cruz, Ana' },
        { family: 'van Damme', given: ['Jan', 'PIET'] },
        { family: "'t Hooft", given: ['Ann'] },
      ].map((combined) => [writtenNames([nameOf(combined)]), writtenNames([nameOf(combined)])])
    )
  })

  it('should leave "van" and "Van" as the name that stands writes it, neither saying more', () => {
    const small = nameOf({ family: 'van Damme', given: ['Jan'] })
    const capital = nameOf({ family: 'Van Damme', given: ['Jan'] })

    expect([
      HumanName.combinedNamesOf([small, capital]),
      HumanName.combinedNamesOf([capital, small]),
    ]).toEqual([[small], [capital]])
  })

  it('should take a name that writes a small "c" among capitals as one in capitals, never over the same name cased', () => {
    const cased = { family: 'McDonald', given: ['John'] }
    const combined = writtenNames([nameOf(cased)])

    expect(combinedEitherWay([{ family: 'McDONALD', given: ['JOHN'] }, cased])).toEqual([
      combined,
      combined,
    ])
  })

  it('should read a word with a ß among capitals as capitals', () => {
    const cased = { family: 'Großmann', given: ['Uwe'] }
    const combined = writtenNames([nameOf(cased)])

    expect(combinedEitherWay([{ family: 'GROßMANN', given: ['UWE'] }, cased])).toEqual([
      combined,
      combined,
    ])
  })

  it('should case words written with several to a part or with other marks around them', () => {
    const cased = { family: 'O`Brien', given: ['William', '(Bill)'], prefix: ['Prof. Dr.'] }
    const combined = writtenNames([nameOf(cased)])

    expect(
      combinedEitherWay([
        { family: 'O`BRIEN', given: ['WILLIAM', '(BILL)'], prefix: ['PROF. DR.'] },
        cased,
      ])
    ).toEqual([combined, combined])
  })

  it('should case every name that stands and covers the cased one', () => {
    const names = [
      { family: 'DOE', given: ['JOHN', 'PAUL'] },
      { family: 'DOE', given: ['JOHN', 'PETER'] },
      { family: 'Doe', given: ['John'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({ family: 'Doe', given: ['John', 'PAUL'] }),
        nameOf({ family: 'Doe', given: ['John', 'PETER'] }),
      ])
    )
  })

  it('should take an accent with the casing, and never drop one for it', () => {
    const accentInCased = [
      { family: 'DOE', given: ['JOSE'] },
      { family: 'Doe', given: ['José'] },
    ].map(nameOf)
    const accentInShouted = [
      { family: 'DOE', given: ['JOSÉ'] },
      { family: 'Doe', given: ['Jose'] },
    ].map(nameOf)

    expect([
      writtenNames(HumanName.combinedNamesOf(accentInCased)),
      writtenNames(HumanName.combinedNamesOf(accentInShouted)),
    ]).toEqual([
      writtenNames([nameOf({ family: 'Doe', given: ['José'] })]),
      writtenNames([nameOf({ family: 'Doe', given: ['JOSÉ'] })]),
    ])
  })

  it('should case a title, and leave credentials and generational suffixes as written', () => {
    const names = [
      { family: 'SMITH', given: ['JOHN'], prefix: ['DR.'], suffix: ['MD', 'III'] },
      { family: 'Smith', given: ['John'], prefix: ['Dr.'], suffix: ['Md', 'Iii'] },
    ].map(nameOf)

    expect(writtenNames(HumanName.combinedNamesOf(names))).toEqual(
      writtenNames([
        nameOf({ family: 'Smith', given: ['John'], prefix: ['Dr.'], suffix: ['MD', 'III'] }),
      ])
    )
  })
})

describe('areNamesAtOdds', () => {
  const TYRA = { family: 'Banks', given: ['Tyra'] }

  /** Whether `first` and `second` are at odds, read each way round. */
  const atOddsEitherWay = (first: readonly object[], second: readonly object[]): object => ({
    asGiven: HumanName.areNamesAtOdds(first.map(nameOf), second.map(nameOf)),
    turnedRound: HumanName.areNamesAtOdds(second.map(nameOf), first.map(nameOf)),
  })

  it.each([
    ['another given name in one family', [{ family: 'Banks', given: ['Nadia'] }]],
    ['another family name', [{ family: 'Okafor', given: ['Tyra'] }]],
    [
      'two names, neither of them hers',
      [{ family: 'Okafor' }, { family: 'Banks', given: ['Ann'] }],
    ],
  ])('should set Tyra Banks at odds with %s', (_, names) => {
    expect(atOddsEitherWay([TYRA], names)).toEqual({ asGiven: true, turnedRound: true })
  })

  it.each([
    ['the same name in capitals', [{ family: 'BANKS', given: ['TYRA'] }]],
    ['a fuller name', [{ family: 'Banks', given: ['Tyra', 'Belle'] }]],
    ['an initial', [{ family: 'Banks', given: ['T.'] }]],
    ['a family name alone', [{ family: 'Banks' }]],
    ['a double family name', [{ family: 'Banks-Ashford', given: ['Tyra'] }]],
    ['her own name beside a former one', [{ use: 'old', family: 'Okafor', given: ['Tyra'] }, TYRA]],
    ['a name written only as text', [{ text: 'Banks Nadia' }]],
    ['her name as text beside another', [{ family: 'Okafor' }, { text: 'Tyra Banks' }]],
    ['no name', []],
  ])('should not set Tyra Banks at odds with %s', (_, names) => {
    expect(atOddsEitherWay([TYRA], names)).toEqual({ asGiven: false, turnedRound: false })
  })

  it.each([
    [
      { family: 'Banks', given: ['Mary-Ann'] },
      { family: 'Banks', given: ['Mary', 'Ann'] },
    ],
    [
      { family: 'Banks', given: ['Maryann'] },
      { family: 'Banks', given: ['Mary Ann'] },
    ],
    [
      { family: 'Banks', given: ['Jean-Paul'] },
      { family: 'Banks', given: ['Jean'] },
    ],
    [
      { family: "O'Brien", given: ['Ann'] },
      { family: 'O’Brien', given: ['Ann'] },
    ],
    [
      { family: 'Banks', given: ['John', 'Robert'] },
      { family: 'Banks', given: ['J.R.'] },
    ],
    [
      { family: 'Banks Jr', given: ['John'] },
      { family: 'BANKS,', given: ['John MD'] },
    ],
  ])('should take %o and %o for spellings of one name', (first, second) => {
    expect(atOddsEitherWay([first], [second])).toEqual({ asGiven: false, turnedRound: false })
  })

  it.each([
    [
      { family: 'Smith Jr', given: ['John'] },
      { family: 'Smith Sr', given: ['John'] },
    ],
    [
      { family: 'Smith', given: ['John', 'Jr'] },
      { family: 'Smith', given: ['John'], suffix: ['Sr.'] },
    ],
    [
      { family: 'Smith II', given: ['John'] },
      { family: 'Smith', given: ['John'], suffix: ['III'] },
    ],
    [
      { family: 'Rahman', given: ['Md'] },
      { family: 'Rahman', given: ['Fatima'] },
    ],
  ])('should set %o at odds with %o', (first, second) => {
    expect(atOddsEitherWay([first], [second])).toEqual({ asGiven: true, turnedRound: true })
  })

  it('should not set a name with a generational suffix at odds with one that states none, nor with its own written otherwise', () => {
    const junior = { family: 'Smith', given: ['John'], suffix: ['Jr.'] }

    expect([
      atOddsEitherWay([junior], [{ family: 'Smith', given: ['John'] }]),
      atOddsEitherWay([junior], [{ family: 'SMITH JR', given: ['JOHN'] }]),
    ]).toEqual([
      { asGiven: false, turnedRound: false },
      { asGiven: false, turnedRound: false },
    ])
  })

  test('property: no record’s names are at odds with themselves, those spelled as a title, credential or suffix included', () => {
    const word = fc.constantFrom('Ii', 'Md', 'Sr', 'Dr', 'Jr.', 'Banks', 'J.', '李', "O'Brien", '-')
    const someNames = fc.array(
      fc.record(
        {
          family: word,
          given: fc.array(word, { maxLength: 2 }),
          suffix: fc.array(word, { maxLength: 1 }),
        },
        { requiredKeys: [] }
      ),
      { maxLength: 2 }
    )
    fc.assert(
      fc.property(someNames, (wireNames) => {
        const names = wireNames.map(nameOf)

        expect(HumanName.areNamesAtOdds(names, names)).toBe(false)
      }),
      { numRuns: numRunsFor({ base: 300 }) }
    )
  })

  it('should not take one letter of a script without case for an initial', () => {
    expect(
      atOddsEitherWay([{ family: '李', given: ['明'] }], [{ family: '李', given: ['明华'] }])
    ).toEqual({ asGiven: true, turnedRound: true })
  })

  test('property: two lists of names are at odds or not whichever comes first', () => {
    const someNames = fc.array(
      fc.record(
        {
          family: fc.constantFrom('Banks', 'Banks-Ashford', 'Ashford', 'B'),
          given: fc.array(fc.constantFrom('Jane', 'J.', 'Marie', 'Jane-Marie', 'M'), {
            maxLength: 3,
          }),
          text: fc.constantFrom('Jane Banks', 'Ashford, Marie'),
        },
        { requiredKeys: [] }
      ),
      { maxLength: 3 }
    )
    fc.assert(
      fc.property(someNames, someNames, (first, second) => {
        const [firstNames, secondNames] = [first.map(nameOf), second.map(nameOf)]

        expect(HumanName.areNamesAtOdds(firstNames, secondNames)).toBe(
          HumanName.areNamesAtOdds(secondNames, firstNames)
        )
      }),
      { numRuns: numRunsFor({ base: 300 }) }
    )
  })

  it('should tell a second given name apart, and not its initial', () => {
    const tyraBelle = { family: 'Banks', given: ['Tyra', 'Belle'] }

    expect([
      atOddsEitherWay([tyraBelle], [{ family: 'Banks', given: ['Tyra', 'Ann'] }]),
      atOddsEitherWay([tyraBelle], [{ family: 'Banks', given: ['Tyra', 'B'] }]),
    ]).toEqual([
      { asGiven: true, turnedRound: true },
      { asGiven: false, turnedRound: false },
    ])
  })
})
