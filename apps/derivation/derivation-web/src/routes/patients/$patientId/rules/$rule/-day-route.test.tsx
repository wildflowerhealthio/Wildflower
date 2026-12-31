import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DerivationProvenance, RuleDevice, SleepPerDay } from '@wildflowerhealthio/derivation-core'
import { RECORD_READING_AGAIN_LINE } from '@wildflowerhealthio/derivation-react'
import { STUB_FHIR_BASE } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Coding, IdentifierAndReference, Period } from '@wildflowerhealthio/fhir-r4/data-types'
import { literalReferenceOf, Observation, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  END_TO_END_TIMEOUT_MILLIS,
  madeOf,
  mountDerivationApp,
  OTHER_PATIENT_ID,
  PATIENT_ID,
  seedSaved,
  serverWithPatients,
  spansOfDay,
  storedSpansOf,
  undecodableSpanEntry,
  unendedSpanOn,
  wireSpanAt,
} from '../../../../../derivation-app.test-helpers.ts'

/** The rule's own night's sleep for the night ending on `day`, saved in a form no reader can decode. */
const undecodableSavedOf = (day: string): unknown => {
  const [saved] = madeOf(spansOfDay(day))
  if (saved === undefined) throw new Error('a night makes values')
  return { ...Schema.encodeSync(Observation.Schema)(saved.observation), status: 'half-saved' }
}

/** A span that says no time at all, so no day can be read from it. */
const timelessSpan = (() => {
  const [span] = spansOfDay('2026-12-20')
  if (typeof span !== 'object' || span === null) throw new Error('a night has spans')
  const { effectivePeriod: _period, ...timeless } = Schema.decodeUnknownSync(
    Schema.Record({ key: Schema.String, value: Schema.Unknown })
  )(span)
  return { ...timeless, id: 'timeless-span' }
})()

const dayRoute = (day: string): string => `patients/${PATIENT_ID}/rules/sleep-per-day/${day}`

/** The rows of the sources table of the value named `name`: id, version now, version when saved. */
const sourceRowsShownFor = (name: string): ReadonlyArray<ReadonlyArray<string | null>> =>
  within(within(screen.getByRole('region', { name })).getAllByRole('table').at(-1) ?? document.body)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .slice(2)
        .map((cell) => cell.textContent)
    )

/**
 * The cells of the row `label` in the side-by-side table of the value named
 * `name`, each its lines joined by " / ".
 */
const comparedRow = (name: string, label: string): ReadonlyArray<string> =>
  within(
    within(screen.getByRole('region', { name }))
      .getByRole('rowheader', { name: label })
      .closest('tr') ?? document.body
  )
    .getAllByRole('cell')
    .map((cell) =>
      Array.from(cell.querySelectorAll('span'), (line) => line.textContent).join(' / ')
    )

/** The reference of the `index`th span of `spans` as the server holds it. */
const referenceOf = (spans: ReadonlyArray<unknown>, index: number): string =>
  storedSpansOf(spans).map(literalReferenceOf)[index] ?? ''

/**
 * A day's page, `/patients/$patientId/rules/$rule/$day`: each value saved
 * against made now, how it was saved, its sources now beside those it was
 * saved from, and the day's left-out sources, over the in-memory FHIR server
 * (see `derivation-app.test-helpers.ts`).
 */
describe("A day's page", { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should say a value in one line where saved and made agree, with exactly the sources the core made it from', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of [...night, ...spansOfDay('2026-12-03')]) server.seed(span)
    seedSaved(server, madeOf(night))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    expect(
      await within(nightsSleep).findByText(
        'Saved as new on Sun 20 Dec 2026 03:02, worked out by Sleep each day, version 1. No person is named as asking for it.'
      )
    ).toBeDefined()
    expect(
      ["Night's sleep", "Night's restful sleep", 'Daytime sleep', 'Naps'].map((name) =>
        sourceRowsShownFor(name).map(([id]) => id)
      )
    ).toEqual(madeOf(night).map(({ sources }) => sources.map(literalReferenceOf)))
    expect(sourceRowsShownFor("Night's sleep")).toEqual([[referenceOf(night, 0), '1', '1']])
    expect(
      within(nightsSleep).getByText('8 h (8 h), final, Tue 1 Dec 23:00 to Wed 2 Dec 07:00')
    ).toBeDefined()
    expect(
      within(screen.getByRole('region', { name: 'Naps' })).getByText(
        '1, a count, final, Wed 2 Dec 14:00 to Wed 2 Dec 14:30'
      )
    ).toBeDefined()
    expect(
      within(nightsSleep).getByText('The server gives no time it last updated it.')
    ).toBeDefined()
    expect(
      screen.getByText(
        'Worked out by Sleep each day, version 1. Night: 20:00 the evening before to 12:00. Daytime: 12:00 to 20:00. Eastern time (America/New_York).'
      )
    ).toBeDefined()
    expect(screen.queryByText('Thursday, 3 December 2026')).toBeNull()
  })

  it('should set side by side only what differs, and say which sources count now and not when saved', async () => {
    const server = serverWithPatients()
    const firstPart = wireSpanAt('2026-12-01T23:00:00-05:00', '2026-12-02T03:00:00-05:00')
    const secondPart = wireSpanAt('2026-12-02T03:20:00-05:00', '2026-12-02T07:00:00-05:00')
    for (const span of [firstPart, secondPart]) server.seed(span)
    seedSaved(server, madeOf([firstPart]))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Value')).toEqual([
      '4 h (4\u00A0h)',
      '7 h 40 min (7.67\u00A0h)',
    ])
    expect(comparedRow("Night's sleep", 'Effective period')).toEqual([
      'Tue 1 Dec 23:00 to Wed 2 Dec 03:00',
      'Tue 1 Dec 23:00 to Wed 2 Dec 07:00',
    ])
    expect(
      within(screen.getByRole('region', { name: "Night's sleep" })).queryByRole('rowheader', {
        name: 'Status',
      })
    ).toBeNull()
    expect(screen.getAllByText('Otherwise both: final.')).toHaveLength(1)
    await waitFor(() => {
      expect(sourceRowsShownFor("Night's sleep")).toEqual([
        [referenceOf([firstPart], 0), '1', '1'],
        [referenceOf([secondPart], 0), '1', 'counts now, not when saved'],
      ])
    })
  })

  it('should show a withdrawn value as saved, with nothing made and the sources it was saved from gone', async () => {
    const server = serverWithPatients()
    const goneNight = spansOfDay('2026-11-30')
    seedSaved(server, madeOf(goneNight))

    mountDerivationApp(server, dayRoute('2026-11-30'))

    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    expect(within(nightsSleep).getByText('withdrawn')).toBeDefined()
    expect(
      within(nightsSleep).getByText(
        'Saved: 8 h (8 h), final, Sun 29 Nov 23:00 to Mon 30 Nov 07:00. The rule makes nothing here now: no sleep span from the watch supports this value.'
      )
    ).toBeDefined()
    await waitFor(() => {
      expect(sourceRowsShownFor("Night's sleep")).toEqual([
        [referenceOf(goneNight, 0), "not among what the rule's searches found", '1'],
      ])
    })
    expect(
      within(nightsSleep).getByText(
        "The version when saved is the one the value's Provenance names."
      )
    ).toBeDefined()
  })

  it('should say a saved source still on the server but retracted is retracted, not gone', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-11-30')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    const [retracted] = night
    if (typeof retracted !== 'object' || retracted === null) throw new Error('a night has spans')
    server.seed({ ...retracted, status: 'entered-in-error' })

    mountDerivationApp(server, dayRoute('2026-11-30'))

    await screen.findByRole('region', { name: "Night's sleep" })
    await waitFor(() => {
      expect(sourceRowsShownFor("Night's sleep")).toEqual([
        [referenceOf(night, 0), '2, retracted (entered in error)', '1'],
      ])
    })
  })

  it('should not say nothing was left out or saved on a day while entries could not be read at all', async () => {
    const server = serverWithPatients()
    server.seed(undecodableSpanEntry)
    server.seed(undecodableSavedOf('2026-12-09'))

    mountDerivationApp(server, dayRoute('2026-12-09'))

    const leftOut = await screen.findByRole('region', { name: 'Left out on this day' })
    expect(
      screen.getByText(
        'Nothing is worked out for this day, and nothing this rule saved was found on the server for it; 1 entry there could not be read and may be of this day.'
      )
    ).toBeDefined()
    expect(
      screen.queryByText(
        'Nothing is worked out for this day, and nothing this rule saved is on it.'
      )
    ).toBeNull()
    expect(Array.from(leftOut.querySelectorAll('p'), (line) => line.textContent)).toEqual([
      'Of what could be read, nothing on this day was left out.',
      '1 entry found with the sleep spans from the watch could not be read at all; it could be of any day, this one too.',
      '1 entry among the values on the server could not be read at all; it could be of any day, this one too.',
    ])
  })

  it('should not say a value made now is not saved while an unread saved entry names its id, and say it of the others', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-09')) server.seed(span)
    server.seed(undecodableSavedOf('2026-12-09'))

    mountDerivationApp(server, dayRoute('2026-12-09'))

    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    expect(
      within(nightsSleep).getByText(
        'Not found on the server; 1 entry there could not be read and may be this value. Made now: 8 h (8 h), final, Tue 8 Dec 23:00 to Wed 9 Dec 07:00.'
      )
    ).toBeDefined()
    expect(within(nightsSleep).queryByText(/^Not saved\./u)).toBeNull()
    expect(within(nightsSleep).getByText(', may already be saved')).toBeDefined()
    expect(screen.getByText('This day:').textContent).toBe('This day: new, may already be saved')
    const restfulSleep = screen.getByRole('region', { name: "Night's restful sleep" })
    expect(within(restfulSleep).getByText(/^Not saved\./u)).toBeDefined()
    expect(within(restfulSleep).queryByText(', may already be saved')).toBeNull()
  })

  it('should count a left-out source that says no day on every day', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-09')) server.seed(span)
    server.seed(timelessSpan)

    mountDerivationApp(server, dayRoute('2026-12-04'))

    const leftOut = await screen.findByRole('region', { name: 'Left out on this day' })
    expect(Array.from(leftOut.querySelectorAll('p'), (line) => line.textContent)).toEqual([
      'Of what could be read, nothing on this day was left out.',
      '1 sleep span from the watch left out says no time a day can be read from; it could be of any day, this one too.',
    ])
  })

  it("should show nothing of another patient's span a Provenance names, the server's answer though it is", async () => {
    const server = serverWithPatients({ honoursPatient: false })
    const night = spansOfDay('2026-11-30')
    seedSaved(server, madeOf(night))
    const [span] = night
    if (typeof span !== 'object' || span === null) throw new Error('a night has spans')
    server.seed({ ...span, subject: { reference: `Patient/${OTHER_PATIENT_ID}` } })

    mountDerivationApp(server, dayRoute('2026-11-30'))

    await screen.findByRole('region', { name: "Night's sleep" })
    await waitFor(() => {
      expect(sourceRowsShownFor("Night's sleep")).toEqual([
        [referenceOf(night, 0), "not among what the rule's searches found", '1'],
      ])
    })
    const row = within(screen.getByRole('table', { name: "Sources of Night's sleep" }))
      .getAllByRole('row')
      .at(-1)
    expect([
      within(row ?? document.body).getByRole('rowheader').textContent,
      ...within(row ?? document.body)
        .getAllByRole('cell')
        .slice(0, 2)
        .map((cell) => cell.textContent),
    ]).toEqual(['Not found by the searches', '', ''])
  })

  it('should set side by side every respect an updated value differs in, never in one line', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      meta: null,
      device: {
        ...IdentifierAndReference.emptyReference,
        reference: 'Device/an-older-rule',
        display: 'Sleep each day 0',
      },
      derivedFrom: [
        ...observation.derivedFrom,
        { ...IdentifierAndReference.emptyReference, reference: 'Observation/gone-since' },
      ],
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    expect(within(nightsSleep).getByText('updated')).toBeDefined()
    expect(
      ['Worked out by', 'Sources named', 'Derived tag'].map((label) =>
        comparedRow("Night's sleep", label)
      )
    ).toEqual([
      ['Sleep each day 0', 'Sleep each day 1'],
      [
        'names 2 sources / named in the saved value, not counted now: Observation/gone-since',
        'names 1 source',
      ],
      ['not tagged as derived', 'tagged as derived'],
    ])
    expect(
      within(nightsSleep).getByText(
        'Otherwise both: 8 h (8 h), final, Tue 1 Dec 23:00 to Wed 2 Dec 07:00.'
      )
    ).toBeDefined()
    expect(
      within(nightsSleep).queryByText('8 h (8 h), final, Tue 1 Dec 23:00 to Wed 2 Dec 07:00')
    ).toBeNull()
  })

  it('should read the sources an updated value names as the same, however they are written', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      derivedFrom: observation.derivedFrom.map((reference) => ({
        ...reference,
        reference: `${STUB_FHIR_BASE}/${reference.reference ?? ''}`,
      })),
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Sources named')).toEqual([
      'names the same 1 source, written differently',
      'names 1 source',
    ])
  })

  it('should tell apart two Devices called the same by what each reads', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      device:
        observation.device === null
          ? null
          : { ...observation.device, reference: 'Device/a-copy-of-the-rule' },
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Worked out by')).toEqual([
      'Sleep each day 1, reading Device/a-copy-of-the-rule',
      `Sleep each day 1, reading Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
    ])
  })

  it('should say a Device called the same that names no Device to read', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      device: observation.device === null ? null : { ...observation.device, reference: null },
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Worked out by')).toEqual([
      'Sleep each day 1, which names no Device to read',
      `Sleep each day 1, reading Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
    ])
  })

  it('should show a period that reads the same to the minute to the second', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      effectivePeriod: Schema.decodeUnknownSync(Period.Schema)({
        start: '2026-12-02T04:00:00Z',
        end: '2026-12-02T12:00:10Z',
      }),
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Effective period')).toEqual([
      'Tue 1 Dec 23:00:00 to Wed 2 Dec 07:00:10',
      'Tue 1 Dec 23:00:00 to Wed 2 Dec 07:00:00',
    ])
  })

  it('should show a unit that reads the same as each side writes it', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      valueQuantity:
        observation.valueQuantity === null ? null : { ...observation.valueQuantity, unit: 'hours' },
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Unit')).toEqual([
      'unit hours, code h, system http://unitsofmeasure.org, comparator none',
      'unit h, code h, system http://unitsofmeasure.org, comparator none',
    ])
  })

  it('should show a code that reads the same by its codings', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      code: {
        ...observation.code,
        coding: [
          ...observation.code.coding,
          Schema.decodeUnknownSync(Coding.Schema)({
            system: 'https://example.org/codes',
            code: 'by-hand',
          }),
        ],
      },
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    const [saved = '', madeNow = ''] = comparedRow("Night's sleep", 'What it is of')
    expect({ saved, madeNow }).toEqual({
      saved: madeNow.replace(/(; text "[^"]*")?$/u, '; https://example.org/codes|by-hand$1'),
      madeNow,
    })
    expect(madeNow).toMatch(/\|/u)
  })

  it('should list in the compared row the sources on one side only, agreeing with the sources table', async () => {
    const server = serverWithPatients()
    const firstPart = wireSpanAt('2026-12-01T23:00:00-05:00', '2026-12-02T03:00:00-05:00')
    const secondPart = wireSpanAt('2026-12-02T03:20:00-05:00', '2026-12-02T07:00:00-05:00')
    for (const span of [firstPart, secondPart]) server.seed(span)
    seedSaved(server, madeOf([firstPart]), (observation) => ({
      ...observation,
      derivedFrom: [
        ...observation.derivedFrom,
        { ...IdentifierAndReference.emptyReference, reference: 'Observation/named-by-hand' },
      ],
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    const first = referenceOf([firstPart], 0)
    const second = referenceOf([secondPart], 0)
    expect(comparedRow("Night's sleep", 'Sources named')).toEqual([
      'names 2 sources / named in the saved value, not counted now: Observation/named-by-hand',
      `names 2 sources / counted now, not named in the saved value: ${second}`,
    ])
    await waitFor(() => {
      expect(sourceRowsShownFor("Night's sleep")).toEqual([
        [first, '1', '1'],
        [second, '1', 'counts now, not when saved'],
        [
          'Observation/named-by-hand',
          "not among what the rule's searches found",
          'named by the saved value only',
        ],
      ])
    })
    expect(
      within(screen.getByRole('region', { name: "Night's sleep" })).getByText(
        "The version when saved is the one the value's Provenance names; a source only the saved value names has none."
      )
    ).toBeDefined()
    // Every source the compared row lists on one side only is a row of the
    // table, and the table says the same of it.
    const tableSays = new Map(
      sourceRowsShownFor("Night's sleep").map(([id, now, whenSaved]) => [id, [now, whenSaved]])
    )
    const listed = comparedRow("Night's sleep", 'Sources named')
      .flatMap((side) => side.split(' / '))
      .flatMap((line) => {
        const [words = '', id = ''] = line.split(': ')
        return id === '' ? [] : [[words, id] as const]
      })
    expect(
      listed.map(([words, id]) => [
        words,
        tableSays.get(id)?.[words.startsWith('counted now') ? 0 : 1],
      ])
    ).toEqual([
      ['named in the saved value, not counted now', 'named by the saved value only'],
      ['counted now, not named in the saved value', '1'],
    ])
  })

  it('should take a night woken for ninety minutes as one night, with no nap', async () => {
    const server = serverWithPatients()
    const night = [
      wireSpanAt('2026-12-08T23:05:00-05:00', '2026-12-09T02:10:00-05:00'),
      wireSpanAt('2026-12-09T03:40:00-05:00', '2026-12-09T07:15:00-05:00'),
    ]
    for (const span of night) server.seed(span)

    mountDerivationApp(server, dayRoute('2026-12-09'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Not saved. Made now: 6 h 40 min (6.67 h), final, Tue 8 Dec 23:05 to Wed 9 Dec 07:15.'
      )
    ).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Daytime sleep' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Naps' })).toBeNull()
  })

  it('should split a 19:30 bedtime at 20:00: half an hour of daytime and no nap, then the night, the span a source of both days', async () => {
    const server = serverWithPatients()
    const span = wireSpanAt('2026-12-01T19:30:00-05:00', '2026-12-02T06:00:00-05:00')
    server.seed(span)

    mountDerivationApp(server, dayRoute('2026-12-01'))

    expect(
      await within(await screen.findByRole('region', { name: 'Daytime sleep' })).findByText(
        'Not saved. Made now: 30 min (0.5 h), final, Tue 1 Dec 19:30 to Tue 1 Dec 20:00.'
      )
    ).toBeDefined()
    expect(
      within(screen.getByRole('region', { name: 'Naps' })).getByText(
        'Not saved. Made now: 0, a count, final, Tue 1 Dec 19:30 to Tue 1 Dec 20:00.'
      )
    ).toBeDefined()
    expect(screen.queryByRole('region', { name: "Night's sleep" })).toBeNull()
    expect(sourceRowsShownFor('Daytime sleep').map(([id]) => id)).toEqual([referenceOf([span], 0)])
    cleanup()

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Not saved. Made now: 10 h (10 h), final, Tue 1 Dec 20:00 to Wed 2 Dec 06:00.'
      )
    ).toBeDefined()
    expect(sourceRowsShownFor("Night's sleep").map(([id]) => id)).toEqual([referenceOf([span], 0)])
  })

  it('should count sleeping in to 13:00 as night to 12:00 and an hour of daytime sleep that is no nap', async () => {
    const server = serverWithPatients()
    server.seed(wireSpanAt('2026-12-01T23:00:00-05:00', '2026-12-02T13:00:00-05:00'))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Not saved. Made now: 13 h (13 h), final, Tue 1 Dec 23:00 to Wed 2 Dec 12:00.'
      )
    ).toBeDefined()
    expect(
      within(screen.getByRole('region', { name: 'Daytime sleep' })).getByText(
        'Not saved. Made now: 1 h (1 h), final, Wed 2 Dec 12:00 to Wed 2 Dec 13:00.'
      )
    ).toBeDefined()
    expect(
      within(screen.getByRole('region', { name: 'Naps' })).getByText(
        'Not saved. Made now: 0, a count, final, Wed 2 Dec 12:00 to Wed 2 Dec 13:00.'
      )
    ).toBeDefined()
  })

  it('should list a span with no end on the page of the night its start is in, with where its decode failed', async () => {
    const server = serverWithPatients()
    const unended = unendedSpanOn('2026-12-02')
    for (const span of [...spansOfDay('2026-12-03'), unended]) server.seed(span)

    mountDerivationApp(server, dayRoute('2026-12-03'))

    const leftOut = await screen.findByRole('region', { name: 'Left out on this day' })
    expect(within(leftOut).getByText(referenceOf([unended], 0))).toBeDefined()
    expect(
      within(leftOut).getByText('Sleeping, starting Wed 2 Dec 2026 22:00: it has no end time yet.')
    ).toBeDefined()
  })

  it('should not list a span with no end on a day its start is not in', async () => {
    const server = serverWithPatients()
    const unended = unendedSpanOn('2026-12-02')
    for (const span of [...spansOfDay('2026-12-03'), ...spansOfDay('2026-12-04'), unended]) {
      server.seed(span)
    }

    mountDerivationApp(server, dayRoute('2026-12-04'))

    const leftOut = await screen.findByRole('region', { name: 'Left out on this day' })
    expect(
      within(leftOut).getByText('No sleep spans from the watch on this day were left out.')
    ).toBeDefined()
  })

  it('should say when the server holds neither the Provenance nor the rule', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const [nightsSleep] = madeOf(night)
    if (nightsSleep !== undefined) {
      server.seed(Schema.encodeSync(Observation.Schema)(nightsSleep.observation))
    }

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        `The server holds no record of how this value was saved. It was worked out by a Device the server holds no record of (Device/${RuleDevice.idOf(SleepPerDay.derivation)}).`
      )
    ).toBeDefined()
  })

  it('should say a value with neither a Provenance nor a device names nothing that worked it out', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const [nightsSleep] = madeOf(night)
    if (nightsSleep === undefined) throw new Error('no night')
    server.seed(Schema.encodeSync(Observation.Schema)({ ...nightsSleep.observation, device: null }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'The server holds no record of how this value was saved. It was worked out by something the value does not name.'
      )
    ).toBeDefined()
  })

  it('should say a Device that is no rule is not one', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    server.seed({
      resourceType: 'Device',
      id: RuleDevice.idOf(SleepPerDay.derivation),
      deviceName: [{ name: 'A bedside lamp', type: 'user-friendly-name' }],
    })

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        `Saved as new on Sun 20 Dec 2026 03:02, worked out by something that is not a rule: Device/${RuleDevice.idOf(SleepPerDay.derivation)}. No person is named as asking for it.`
      )
    ).toBeDefined()
  })

  it('should name what the Provenance says put the value together, and what the value names when that differs', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const made = madeOf(night)
    seedSaved(server, made)
    const [nightsSleep] = made
    if (nightsSleep === undefined) throw new Error('no night')
    const saved = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-20T08:02:00Z') },
      DerivationProvenance.Write.Created({ made: nightsSleep })
    )
    server.seed(
      Schema.encodeSync(Provenance.Schema)({
        ...saved,
        agent: saved.agent.map((agent) => ({
          ...agent,
          who: {
            ...IdentifierAndReference.emptyReference,
            reference: 'Device/an-older-rule',
            display: 'Sleep each day 0',
          },
        })),
      })
    )

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Saved as new on Sun 20 Dec 2026 03:02, worked out by Sleep each day 0 (Device/an-older-rule). The value itself names Sleep each day, version 1 as what worked it out. No person is named as asking for it.'
      )
    ).toBeDefined()
    expect(screen.getByRole('table', { name: "Sources of Night's sleep" })).toBeDefined()
  })

  it('should take an assembler named absolutely at a version as the Device the value names', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const made = madeOf(night)
    seedSaved(server, made)
    const [nightsSleep] = made
    if (nightsSleep === undefined) throw new Error('no night')
    const saved = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-20T08:02:00Z') },
      DerivationProvenance.Write.Created({ made: nightsSleep })
    )
    server.seed(
      Schema.encodeSync(Provenance.Schema)({
        ...saved,
        agent: saved.agent.map((agent) => ({
          ...agent,
          who: {
            ...agent.who,
            reference: `${STUB_FHIR_BASE}/Device/${RuleDevice.idOf(SleepPerDay.derivation)}/_history/1`,
          },
        })),
      })
    )

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Saved as new on Sun 20 Dec 2026 03:02, worked out by Sleep each day, version 1. No person is named as asking for it.'
      )
    ).toBeDefined()
  })

  it('should say a value with a Provenance and no device of its own names nothing that worked it out', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({ ...observation, device: null }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'Saved as new on Sun 20 Dec 2026 03:02, worked out by Sleep each day 1 (Device/' +
          `${RuleDevice.idOf(SleepPerDay.derivation)}). The value itself names nothing that worked it out. No person is named as asking for it.`
      )
    ).toBeDefined()
  })

  it('should write the years of two compared periods that are in different years', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      effectivePeriod: Schema.decodeUnknownSync(Period.Schema)({
        start: '2025-12-02T04:00:00Z',
        end: '2025-12-02T12:00:00Z',
      }),
    }))

    mountDerivationApp(server, dayRoute('2026-12-02'))

    await screen.findByRole('region', { name: "Night's sleep" })
    expect(comparedRow("Night's sleep", 'Effective period')).toEqual([
      'Mon 1 Dec 2025 23:00 to Tue 2 Dec 2025 07:00',
      'Tue 1 Dec 2026 23:00 to Wed 2 Dec 2026 07:00',
    ])
  })

  it('should say what a device that names no Device on this server does say', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const [nightsSleep] = madeOf(night)
    if (nightsSleep === undefined) throw new Error('no night')
    server.seed(
      Schema.encodeSync(Observation.Schema)({
        ...nightsSleep.observation,
        device: { ...IdentifierAndReference.emptyReference, display: 'Sleep each day 1' },
      })
    )

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        'The server holds no record of how this value was saved. It was worked out by Sleep each day 1, which names no Device on this server.'
      )
    ).toBeDefined()
    expect(server.reads.some((url) => url.includes('/Device/'))).toBe(false)
  })

  it('should say apart that the Provenance and the Device could not be read, then Read again', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    const answerReads = server.failReads()

    mountDerivationApp(server, dayRoute('2026-12-02'))

    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    expect(
      await within(nightsSleep).findByText('How this value was saved could not be read.')
    ).toBeDefined()
    expect(
      await within(nightsSleep).findByText(
        'What the value names as what worked it out could not be read.'
      )
    ).toBeDefined()
    const readAgain = within(nightsSleep).getByRole('button', { name: 'Read again' })
    expect(
      within(nightsSleep)
        .getByText('What the value names as what worked it out could not be read.')
        .compareDocumentPosition(readAgain) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    answerReads()

    fireEvent.click(readAgain)

    expect(await within(nightsSleep).findByText(/^Saved as new on/u)).toBeDefined()
    expect(within(nightsSleep).queryByRole('button', { name: 'Read again' })).toBeNull()
  })

  it('should say how a value was saved is being read again, and dim it, while it is', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    mountDerivationApp(server, dayRoute('2026-12-02'))
    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    await within(nightsSleep).findByText(/^Saved as new on/u)
    const releaseReads = server.holdReads()

    // The page comes back into view: what it shows is read again.
    window.dispatchEvent(new Event('visibilitychange'))

    await waitFor(() => {
      expect(
        within(nightsSleep)
          .getByText(/^Saved as new on/u)
          .closest('[aria-busy]')
          ?.getAttribute('aria-busy')
      ).toBe('true')
    })
    expect(within(nightsSleep).getByText(RECORD_READING_AGAIN_LINE)).toBeDefined()

    releaseReads()

    await waitFor(() => {
      expect(
        within(nightsSleep)
          .getByText(/^Saved as new on/u)
          .closest('[aria-busy]')
          ?.getAttribute('aria-busy')
      ).toBe('false')
    })
  })

  it('should dim the state, the values and the left out together while the record is read again, and say so once', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    mountDerivationApp(server, dayRoute('2026-12-02'))
    const nightsSleep = await screen.findByRole('region', { name: "Night's sleep" })
    await within(nightsSleep).findByText(/^Saved as new on/u)
    const releaseSearches = server.holdSearches()
    const releaseReads = server.holdReads()

    window.dispatchEvent(new Event('visibilitychange'))

    await waitFor(() => {
      expect(screen.getAllByText(RECORD_READING_AGAIN_LINE)).toHaveLength(1)
    })
    const busyOf = (element: HTMLElement): string | null =>
      element.closest('[aria-busy="true"]') === null ? 'false' : 'true'
    expect(
      [
        screen.getByText('This day:'),
        nightsSleep,
        screen.getByRole('region', { name: 'Left out on this day' }),
      ].map(busyOf)
    ).toEqual(['true', 'true', 'true'])

    releaseSearches()
    releaseReads()

    await waitFor(() => {
      expect(screen.queryAllByText(RECORD_READING_AGAIN_LINE)).toHaveLength(0)
    })
  })

  it('should say the record could not be read, with Read again', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-02')) server.seed(span)
    server.failSearchesOnceApplied(0)

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await screen.findByText('The record could not be read, so nothing is worked out from it.')
    ).toBeDefined()
    expect(screen.getByRole('button', { name: 'Read again' })).toBeDefined()
    expect(screen.queryByRole('region', { name: "Night's sleep" })).toBeNull()
  })

  it("should not show a Provenance at the value's Provenance id whose target is another value", async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    const made = madeOf(night)
    seedSaved(server, made)
    const [nightsSleep, restfulSleep] = made
    if (nightsSleep === undefined || restfulSleep === undefined) throw new Error('no night')
    const ofRestfulSleep = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-20T08:02:00Z') },
      DerivationProvenance.Write.Created({ made: restfulSleep })
    )
    server.seed(
      Schema.encodeSync(Provenance.Schema)({
        ...ofRestfulSleep,
        id: DerivationProvenance.idOf(SleepPerDay.derivation, nightsSleep.observation.id),
        target: [IdentifierAndReference.referenceTo(restfulSleep.observation)],
      })
    )

    mountDerivationApp(server, dayRoute('2026-12-02'))

    expect(
      await within(await screen.findByRole('region', { name: "Night's sleep" })).findByText(
        /^The server holds no record of how this value was saved\./u
      )
    ).toBeDefined()
  })

  it('should show no page for a day that is no date, not the day it rolls over to', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-03-02')) server.seed(span)

    mountDerivationApp(server, dayRoute('2026-02-30'))

    expect(await screen.findByText(/^There's no page at /u)).toBeDefined()
    expect(screen.queryByText('Monday, 2 March 2026')).toBeNull()
  })

  it('should show no page for a rule the app does not have', async () => {
    mountDerivationApp(serverWithPatients(), `patients/${PATIENT_ID}/rules/not-a-rule/2026-12-02`)

    expect(await screen.findByText(/^There's no page at /u)).toBeDefined()
  })

  it('should say what is true of a day with nothing on it', async () => {
    mountDerivationApp(serverWithPatients(), dayRoute('2026-12-09'))

    expect(
      await screen.findByText(
        'Nothing is worked out for this day, and nothing this rule saved is on it.'
      )
    ).toBeDefined()
    expect(
      screen.getByText('No sleep spans from the watch on this day were left out.')
    ).toBeDefined()
  })
})
