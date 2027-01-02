// oxlint-disable import/max-dependencies -- drives the whole screen against a test server and reads the plan's file-set records
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import type { FileSetRecord } from '@wildflowerhealthio/importer-core/domain'
import {
  DecodedFileSet,
  DecodeFunction,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { Effect, Option, ParseResult, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ImporterScreen } from './importer-screen.tsx'
import {
  applySettingsToAllLabel,
  choicesNotCarriedOverLine,
  DONT_ADD_LABEL,
  IMPORT_PLAN_LABEL,
  IMPORTING_LABEL,
  onImportLabel,
  READING_AGAIN_MESSAGE,
  SAVE_AS_NEW_LABEL,
  SETTINGS_LABEL,
  SUMMARY_LABEL,
  summaryTitle,
  UNREADABLE_LINE,
} from './plan/wording/plan-text.ts'
import type * as Registry from './registry.ts'
import { dicomFile } from './screen-fixtures.ts'
import { continueLabel } from './sources/sources-text.ts'

/** The label of the option a row's choice selects. */
const selectedLabelOf = (select: HTMLSelectElement): string | null | undefined =>
  select.selectedOptions[0]?.textContent
import { clearRecorded, routingServer } from './screen-server.test-helpers.ts'

/**
 * The import plan page when a settings change changes a record's key, as the
 * LifeLabs health card province changes a Patient's identifier: the
 * reviewer's choice on it is not carried over, and the page says so, through a
 * write asked right after; and when it
 * makes a file set unreadable, as the wrong province makes a LifeLabs
 * report. No real format a jsdom test can read does that, so the DICOM
 * decode is replaced by one that reads each file as one Patient keyed by the
 * equipment time zone and one Observation keyed by the file, and rejects it
 * in {@link REJECTING_ZONE}, through the real Place, page hook and settings
 * picker.
 */

/** The equipment time zone the replaced DICOM decode rejects every file in. */
const REJECTING_ZONE = 'Antarctica/Troll'

/** Each file the replaced DICOM decode read, and the time zone it read it under, in order: "I1.dcm in Pacific/Chatham". */
const decodedFiles: string[] = []

vi.mock('./registry.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Registry>()
  return {
    ...actual,
    formatRegistry: {
      ...actual.formatRegistry,
      dicom: { ...actual.formatRegistry.dicom, decode: decodeKeyedByZone() },
    },
  }
})

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunAuthed => currentRunAuthed }
})

vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4Smart>()
  return { ...actual, useRunSmart: (): RunSmart => currentRunAuthed }
})

let currentRunAuthed: RunSmart
let queryClient: QueryClient

/** A resource of the wire `fields` as a decode yields it: detached, with no id. */
const detached = (fields: object): FileSetRecord.Type['resource'] => ({
  ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: 'detached', ...fields }),
  id: null,
})

/** The source record id `value` under `system`, as the test decode below states it. */
function zoneIdentifierOf(
  system: string,
  value: string
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> {
  return Option.some({
    ...IdentifierAndReference.makeIdentifier(new URL(system), value),
    system: new URL(system),
    value,
  })
}

/**
 * A DICOM decode keying each file's Patient by the equipment time zone. A
 * function declaration, so the hoisted registry mock can call it.
 */
function decodeKeyedByZone(): DecodeFunction.Type<
  { readonly timeZone: DateTime.TimeZone.Named },
  'dicom'
> {
  return DecodeFunction.make({
    format: 'dicom',
    decodeFileSet: ([file], settings: { readonly timeZone: DateTime.TimeZone.Named }) => {
      decodedFiles.push(`${file.fileName} in ${settings.timeZone.id}`)
      return settings.timeZone.id === REJECTING_ZONE
        ? Effect.fail(
            new ParseResult.ParseError({
              issue: new ParseResult.Type(Schema.Unknown.ast, file.fileName, 'rejected'),
            })
          )
        : Effect.succeed({
            pickedFiles: [DecodedFileSet.unidentified(file)],
            sectionedList: SectionedList.make([
              Section.make('records', [
                {
                  fileSetScopedKey: 'patient',
                  resource: detached({
                    resourceType: 'Patient',
                    identifier: [
                      { system: 'https://zone.example/id', value: settings.timeZone.id },
                    ],
                    name: [{ text: 'Zone Patient' }],
                  }),
                  sourceUrl: Option.none(),
                  sourceRecordId: zoneIdentifierOf('https://zone.example/id', settings.timeZone.id),
                },
                {
                  fileSetScopedKey: 'observation',
                  resource: detached({
                    resourceType: 'Observation',
                    identifier: [{ system: 'https://zone.example/obs', value: file.fileName }],
                    status: 'final',
                    code: { text: 'Zone reading' },
                    subject: { display: 'Zone Patient', reference: 'Patient/zone' },
                  }),
                  sourceUrl: Option.none(),
                  sourceRecordId: zoneIdentifierOf('https://zone.example/obs', file.fileName),
                },
              ]),
            ]),
            notes: [],
            asOfTimes: [],
            answeredDecodeDiagnosticQuestions: [],
          })
    },
  })
}

beforeEach(() => {
  clearRecorded()
  decodedFiles.length = 0
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

describe('ImporterScreen, a settings change that changes a record’s key', () => {
  it('says the choices it could not carry over above the write bar, until the next choice', async () => {
    // Arrange — the Patient and the Observation not added
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), dicomFile('I1.dcm', {}))
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))
    const patient = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel('Zone Patient'),
    })
    const observation = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel('Zone reading'),
    })
    await userEvent.selectOptions(patient, DONT_ADD_LABEL)
    await userEvent.selectOptions(observation, DONT_ADD_LABEL)

    // Act — another time zone, which keys the Patient anew
    const section = screen.getByRole('region', { name: 'DICOM image I1.dcm' })
    await userEvent.click(within(section).getByText(SETTINGS_LABEL))
    const zoneInput = within(section).getByLabelText('Equipment time zone')
    await userEvent.clear(zoneInput)
    await userEvent.type(zoneInput, 'Pacific/Chatham{Enter}')
    await waitFor(() => {
      expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
    })

    // Assert — the Patient's choice is gone and said, the Observation's kept
    expect(screen.getByText(choicesNotCarriedOverLine(1))).toBeDefined()
    expect(
      selectedLabelOf(
        screen.getByRole<HTMLSelectElement>('combobox', { name: onImportLabel('Zone Patient') })
      )
    ).toBe(SAVE_AS_NEW_LABEL)
    expect(selectedLabelOf(observation)).toBe(DONT_ADD_LABEL)

    // Act
    await userEvent.selectOptions(observation, SAVE_AS_NEW_LABEL)

    // Assert
    expect(screen.queryByText(choicesNotCarriedOverLine(1))).toBeNull()
  })
  it('still says the choices it could not carry over while an import asked right after is writing', async () => {
    // Arrange — the server holds the transaction, so the page stays at Writing
    currentRunAuthed = routingServer({ transactionsHeldUntil: new Promise<never>(() => {}) })
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), dicomFile('I1.dcm', {}))
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))
    await userEvent.selectOptions(
      await screen.findByRole<HTMLSelectElement>('combobox', {
        name: onImportLabel('Zone Patient'),
      }),
      DONT_ADD_LABEL
    )
    const section = screen.getByRole('region', { name: 'DICOM image I1.dcm' })
    await userEvent.click(within(section).getByText(SETTINGS_LABEL))
    const zoneInput = within(section).getByLabelText('Equipment time zone')
    await userEvent.clear(zoneInput)
    await userEvent.type(zoneInput, 'Pacific/Chatham{Enter}')
    await waitFor(() => {
      expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
    })

    // Act
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))

    // Assert
    expect({
      writing: screen.queryByRole('button', { name: IMPORTING_LABEL }) !== null,
      said: screen.queryByText(choicesNotCarriedOverLine(1)) !== null,
    }).toEqual({ writing: true, said: true })
  })
})

describe('ImporterScreen, a settings change that makes a file set unreadable', () => {
  it('keeps the study its section and its Settings, says its file could not be read, and reads it once its settings are put right', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), dicomFile('I1.dcm', {}))
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))
    await screen.findByRole('combobox', { name: onImportLabel('Zone reading') })
    const summary = screen.getByRole('region', { name: SUMMARY_LABEL })

    // Act — a time zone the study is rejected in
    await setTimeZone(REJECTING_ZONE)
    const unreadable = pageNow(summary)

    // Act — a time zone it is read in
    await setTimeZone('Pacific/Chatham')
    const readAgain = pageNow(summary)

    // Assert
    expect({ unreadable, readAgain }).toEqual({
      unreadable: {
        title: summaryTitle(0, 1),
        fileLines: [['I1.dcm', UNREADABLE_LINE]],
        settings: `${SETTINGS_LABEL}${REJECTING_ZONE}`,
        observationShown: false,
      },
      readAgain: {
        title: summaryTitle(3, 1),
        fileLines: [['I1.dcm', readAgain.fileLines[0]?.[1]]],
        settings: `${SETTINGS_LABEL}Pacific/Chatham`,
        observationShown: true,
      },
    })
    expect(readAgain.fileLines[0]?.[1]).not.toBe(UNREADABLE_LINE)
  })
})

describe('ImporterScreen, one study’s settings applied to every study', () => {
  it('reads again, in one read again, only the study not yet read under them, and then offers them no more', async () => {
    // Arrange — two studies, the first set to Chatham
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), [
      dicomFile('I1.dcm', { SOPInstanceUID: 'I1' }),
      dicomFile('I2.dcm', { SOPInstanceUID: 'I2' }),
    ])
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(2) }))
    await screen.findAllByRole('combobox', { name: onImportLabel('Zone reading') })
    await setTimeZone('Pacific/Chatham')
    const decodedBefore = decodedFiles.length
    const firstStudy = screen.getByRole('region', { name: 'DICOM image I1.dcm' })

    // Act
    await userEvent.click(
      within(firstStudy).getByRole('button', {
        name: applySettingsToAllLabel(2, 'DICOM images'),
      })
    )
    await waitFor(() => {
      expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
    })

    // Assert
    expect({
      decodedByApplyToAll: decodedFiles.slice(decodedBefore),
      settingsLines: ['I1.dcm', 'I2.dcm'].map(settingsLineOf),
      applyToAllShown: screen.queryAllByRole('button', { name: /^Apply to all/u }).length,
    }).toEqual({
      decodedByApplyToAll: ['I2.dcm in Pacific/Chatham'],
      settingsLines: [`${SETTINGS_LABEL}Pacific/Chatham`, `${SETTINGS_LABEL}Pacific/Chatham`],
      applyToAllShown: 0,
    })
  })
})

describe('ImporterScreen, two studies set one at a time to one time zone', () => {
  it('offers neither of them Apply to all, their settings being equal', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), [
      dicomFile('I1.dcm', { SOPInstanceUID: 'I1' }),
      dicomFile('I2.dcm', { SOPInstanceUID: 'I2' }),
    ])
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(2) }))
    await screen.findAllByRole('combobox', { name: onImportLabel('Zone reading') })
    await setTimeZone('Pacific/Chatham', 'I1.dcm')
    const applyToAllShownWhileTheyDiffer = screen.queryAllByRole('button', {
      name: /^Apply to all/u,
    }).length

    // Act
    await setTimeZone('Pacific/Chatham', 'I2.dcm')

    // Assert
    expect({
      applyToAllShownWhileTheyDiffer,
      settingsLines: ['I1.dcm', 'I2.dcm'].map(settingsLineOf),
      applyToAllShown: screen.queryAllByRole('button', { name: /^Apply to all/u }).length,
    }).toEqual({
      applyToAllShownWhileTheyDiffer: 2,
      settingsLines: [`${SETTINGS_LABEL}Pacific/Chatham`, `${SETTINGS_LABEL}Pacific/Chatham`],
      applyToAllShown: 0,
    })
  })
})

describe('ImporterScreen, a time zone typed into a study’s Settings', () => {
  it('never shows the zone it replaces while the plan is read again under it', async () => {
    // Arrange
    currentRunAuthed = routingServer({})
    render(<ImporterScreen />, { wrapper: withQueryClient })
    await userEvent.upload(screen.getByLabelText('Import file'), dicomFile('I1.dcm', {}))
    await userEvent.click(await screen.findByRole('button', { name: continueLabel(1) }))
    await screen.findByRole('combobox', { name: onImportLabel('Zone reading') })
    const section = screen.getByRole('region', { name: 'DICOM image I1.dcm' })
    await userEvent.click(within(section).getByText(SETTINGS_LABEL))
    const zoneInput = within(section).getByLabelText<HTMLInputElement>('Equipment time zone')
    const replacedZone = zoneInput.value
    await userEvent.clear(zoneInput)
    const shown = valuesShownIn(zoneInput)

    // Act
    await userEvent.type(zoneInput, 'Pacific/Chatham{Enter}')
    await waitFor(() => {
      expect(settingsLineOf('I1.dcm')).toBe(`${SETTINGS_LABEL}Pacific/Chatham`)
    })
    await waitFor(() => {
      expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
    })

    // Assert
    expect({ replacedShown: shown.includes(replacedZone), now: zoneInput.value }).toEqual({
      replacedShown: false,
      now: 'Pacific/Chatham',
    })
  })
})

/**
 * Every value set on `input` from now on, by React or by a keystroke, in
 * order: a value shown for a render and replaced in the next is still here.
 * Wraps the instance's own `value` property, which React's change tracking
 * has put there, so React and user-event still read and write through it.
 */
const valuesShownIn = (input: HTMLInputElement): readonly string[] => {
  const shown: string[] = []
  const own =
    Object.getOwnPropertyDescriptor(input, 'value') ??
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  Object.defineProperty(input, 'value', {
    configurable: true,
    get(this: HTMLInputElement) {
      return own?.get?.call(this)
    },
    set(this: HTMLInputElement, value: string) {
      shown.push(value)
      own?.set?.call(this, value)
    },
  })
  return shown
}

/** The Settings summary of the study of the one file `fileName`: "Settings" and what its settings say. */
const settingsLineOf = (fileName: string): string | null =>
  within(screen.getByRole('region', { name: `DICOM image ${fileName}` }))
    .getByText(SETTINGS_LABEL)
    .closest('summary')?.textContent ?? null

/** The time zone of the study of the one file `fileName`, I1.dcm by default, set to `timeZone` in its Settings, once the plan read again under it is up. */
const setTimeZone = async (timeZone: string, fileName = 'I1.dcm'): Promise<void> => {
  const section = screen.getByRole('region', { name: `DICOM image ${fileName}` })
  const details = within(section).getByText(SETTINGS_LABEL).closest('details')
  if (details?.open !== true) await userEvent.click(within(section).getByText(SETTINGS_LABEL))
  const zoneInput = within(section).getByLabelText('Equipment time zone')
  await userEvent.clear(zoneInput)
  await userEvent.type(zoneInput, `${timeZone}{Enter}`)
  await waitFor(() => {
    expect(statusLine()).not.toBe(READING_AGAIN_MESSAGE)
  })
}

/** What the page says of the study: the summary's title and file lines, its section's Settings line, and whether its Observation is listed. */
const pageNow = (
  summary: HTMLElement
): {
  readonly title: string | null
  readonly fileLines: readonly (readonly (string | null)[])[]
  readonly settings: string | null
  readonly observationShown: boolean
} => ({
  title: within(summary).getByRole('heading').textContent,
  fileLines: within(summary)
    .getAllByRole('listitem')
    .map((item) => [...item.children].map((child) => child.textContent)),
  settings:
    within(screen.getByRole('region', { name: 'DICOM image I1.dcm' }))
      .getByText(SETTINGS_LABEL)
      .closest('summary')?.textContent ?? null,
  observationShown:
    screen.queryByRole('combobox', { name: onImportLabel('Zone reading') }) !== null,
})

/** The write bar's text beside Import: what the write holds, or that the files are read again; or the sentence in its place. */
const statusLine = (): string | null =>
  within(screen.getByRole('region', { name: IMPORT_PLAN_LABEL })).getByRole('status').textContent

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
