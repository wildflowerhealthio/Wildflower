import { CopiedName, DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * The DICOM format's own decode diagnostic questions, about a study's files,
 * answered from their parsed headers and the settings the study is decoded
 * under.
 *
 * @remarks
 * The finished `ImagingStudy` keeps only what the synthesis chose: the
 * representative file's patient, each series' first file's attributes, one
 * instance per file. The headers still hold what every file states, and the
 * header reader's own findings (`parserWarnings`, `fieldsWithNonAsciiText`),
 * so each question is answered from them.
 *
 * Patient names, ids, dates, descriptions and UIDs are values and never a
 * word. The one word read from a file is its modality, shown only when it is
 * a term the standard defines (`Modality.isDefinedTerm`).
 *
 * @packageDocumentation
 */
import { type DicomHeader, Modality, SpecificCharacterSet } from '@wildflowerhealthio/dicom'
import { Array as Arr, Equal, Match, Option, Order, Utils } from 'effect'

import { readsAsClockTime, statedOffsetMatchesZone } from './fhir/dates.ts'
import type { IssuedIdentifier } from './fhir/issuer.ts'
import {
  isWrittenTextField,
  patientDetailsWireOf,
  representativeOf,
  seriesDetailsWireOf,
  seriesRepresentativeOf,
  studyIdentifiersOf,
  studySeries,
} from './fhir/to-fhir.ts'
import type { StudyInstance, StudySeries } from './fhir/to-fhir.ts'
import type { DicomSettings } from './settings.ts'
import { DicomIdentifierSystem } from './source-system.ts'

/** What a DICOM question is asked of: one study's files, in study order, and the settings it is decoded under. */
interface StudyAndSettings {
  readonly files: readonly StudyInstance[]
  readonly settings: DicomSettings
}

/** Whether two wires written from headers are equal, field by field. */
const writeAlike = (left: object, right: object): boolean =>
  Utils.structuralRegion(() => Equal.equals(left, right))

/** Who issues a Patient ID, as `dicom/patient-ids-have-an-issuer` words it. */
const PatientIdIssuerWord = {
  /** Its issuer names a URI, which is the system it is keyed in. */
  universal: 'universal issuer',
  /** Its issuer is named, but by no URI: a local namespace, or a universal id that resolved to none. */
  local: 'local issuer',
  none: 'none',
} as const

/**
 * Who issues a Patient ID, from how `issuedIdentifierOf` keyed it: in
 * `DicomIdentifierSystem.PatientId` unless its issuer names a URI, its
 * issuer's other name displayed as the assigner.
 */
const patientIdIssuerWordOf = ({ key, assignerDisplay }: IssuedIdentifier): string =>
  Match.value({
    isKeyedUnderItsIssuer: key.system !== DicomIdentifierSystem.PatientId,
    namesAnIssuer: Option.isSome(assignerDisplay),
  }).pipe(
    Match.when({ isKeyedUnderItsIssuer: true }, () => PatientIdIssuerWord.universal),
    Match.when({ namesAnIssuer: true }, () => PatientIdIssuerWord.local),
    Match.orElse(() => PatientIdIssuerWord.none)
  )

/** The Patient ID a study's `Patient` is keyed by, under its issuer; `None` when it is keyed by name. */
const issuedPatientIdOf = (files: readonly StudyInstance[]): Option.Option<IssuedIdentifier> =>
  Option.filter(
    studyIdentifiersOf(files).patient,
    ({ key }) => key.system !== DicomIdentifierSystem.PatientNameBirthDate
  )

/**
 * Whether each file writes the same `Patient` details as the study's
 * representative, the file they are written from.
 */
const agreementsOnThePatient = (files: readonly StudyInstance[]): readonly boolean[] => {
  const writtenDetails = Option.map(representativeOf(files), ({ header }) =>
    patientDetailsWireOf(header)
  )
  return files.map(({ header }) =>
    Option.exists(writtenDetails, (details) => writeAlike(details, patientDetailsWireOf(header)))
  )
}

/** Whether each file of `series` describes it as its representative, the file it is described by, does. */
const agreementsOnTheSeries = (series: StudySeries): readonly boolean[] => {
  const writtenDetails = seriesDetailsWireOf(seriesRepresentativeOf(series).header)
  return series.instances.map(({ header }) =>
    writeAlike(writtenDetails, seriesDetailsWireOf(header))
  )
}

/**
 * Whether the text the import writes from `header` is plain ASCII: none of
 * its written text fields holds a byte beyond it.
 */
const writesOnlyAsciiText = (header: DicomHeader.Type): boolean =>
  !header.fieldsWithNonAsciiText.some(isWrittenTextField)

/** How a study time is written, as `dicom/how-study-times-are-written` words it. */
const StudyTimeWord = {
  /** `HHMM[SS[.F]]` naming a real clock time: what `dicomInstant` reads. */
  hoursAndMinutes: 'hours and minutes or longer',
  hoursAlone: 'hours alone',
  withColons: 'with colons',
  absent: 'absent',
  somethingElse: 'something else',
} as const

/** A `TM` of an hour alone: `14`. */
const HOURS_ALONE = /^\d{2}$/

/** A time written with colons, which `TM` does not allow: `14:30:22`. */
const WITH_COLONS = /^\d{2}:\d{2}/

/** How `studyTime` is written, never the time itself. */
const studyTimeWordOf = (studyTime: string | undefined): string =>
  Match.value(studyTime).pipe(
    Match.when(Match.undefined, () => StudyTimeWord.absent),
    Match.when(readsAsClockTime, () => StudyTimeWord.hoursAndMinutes),
    Match.when(
      (tm) => HOURS_ALONE.test(tm),
      () => StudyTimeWord.hoursAlone
    ),
    Match.when(
      (tm) => WITH_COLONS.test(tm),
      () => StudyTimeWord.withColons
    ),
    Match.orElse(() => StudyTimeWord.somethingElse)
  )

/** The word a file's modality is counted under: itself when the standard defines it, else `other`. */
const modalityWordOf = (modality: string): string =>
  Modality.isDefinedTerm(modality) ? modality : CopiedName.OTHER

/** The instance numbers of `series`, when every one of its files states one. */
const instanceNumbersOf = (series: StudySeries): Option.Option<Arr.NonEmptyReadonlyArray<number>> =>
  Option.flatMap(
    Option.all(series.instances.map(({ header }) => Option.fromNullable(header.instanceNumber))),
    Option.liftPredicate(Arr.isNonEmptyReadonlyArray<number>)
  )

/** Whether `instanceNumbers` are every number from the least to the greatest: `3, 4, 5`, not `3, 5`. */
const isRunWithNoGap = (instanceNumbers: Arr.NonEmptyReadonlyArray<number>): boolean =>
  Arr.max(instanceNumbers, Order.number) - Arr.min(instanceNumbers, Order.number) + 1 ===
  Arr.dedupe(instanceNumbers).length

/** Every DICOM question, each asked of one study's files and its settings. */
const questions: readonly DecodeDiagnosticQuestion.Answerable<StudyAndSettings>[] = [
  // The header reader reads (0008,0201); `fhir/dates.ts` reads a study time in the settings' zone.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/files-stating-a-utc-offset',
      asks: 'Does each file state a Timezone Offset From UTC?',
      tells: 'How often files carry their own offset, which the decode does not use.',
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        files,
        ({ header }) => header.timezoneOffsetFromUtc !== undefined
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/stated-offsets-match-the-chosen-zone',
      asks: 'Does each offset a file states match the chosen time zone on the study’s date?',
      tells:
        'Where not, the study’s time is read in a zone the files say is wrong, and may be hours off.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'These images state a time zone that differs from the one chosen, so the study’s time may be hours off.',
      },
    }),
    ({ files, settings }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(files, ({ header }) =>
          statedOffsetMatchesZone(
            {
              da: header.studyDate,
              tm: header.studyTime,
              statedOffset: header.timezoneOffsetFromUtc,
            },
            settings.timeZone
          )
        ),
        (matches) => matches
      )
  ),
  // `fhir/to-fhir.ts` keys a Patient ID with no universal issuer in one system for every hospital.
  // No expectation: most studies name no universal issuer.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/patient-ids-have-an-issuer',
      asks: 'What issues each study’s Patient ID: a universal issuer, a local one, or none?',
      tells:
        'With no universal issuer, two hospitals’ patients with one number, or two anonymized studies, become one patient.',
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countByWord(
        Option.toArray(issuedPatientIdOf(files)),
        patientIdIssuerWordOf
      )
  ),
  // `fhir/to-fhir.ts` writes the `Patient` from the study's representative file.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/files-agree-on-the-patient',
      asks: 'Do the files of each study agree on the patient’s name, birth date and sex?',
      tells: 'Where not, the first file’s are written and the rest unseen.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'The images of a study disagree about the patient’s name, birth date or sex; the first image’s are used.',
      },
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(agreementsOnThePatient(files), (agrees) => agrees)
  ),
  // `specific-character-set.ts` (`dicom`) decodes as Latin-1 under the default repertoire.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/undeclared-text-is-ascii',
      asks: 'Is each file that declares no character set plain ASCII in the text the import writes?',
      tells:
        'Any other is read as Latin-1, and a UTF-8 name is mangled, perhaps in the patient’s key.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'Some text in these images may be garbled, because the images do not say how their text is encoded.',
      },
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        files.filter(
          ({ header }) =>
            header.specificCharacterSetTerm === SpecificCharacterSet.DEFAULT_REPERTOIRE_TERM
        ),
        ({ header }) => writesOnlyAsciiText(header)
      )
  ),
  // `fhir/dates.ts` reads `HHMM[SS[.F]]`; hour-only and `HH:MM:SS` read as absent.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/how-study-times-are-written',
      asks: 'How does each file write its study time: hours and minutes or longer, hours alone, with colons, absent, or something else?',
      tells: 'Any but the first and absent drops the study’s time and keeps its date.',
      expecting: { only: [StudyTimeWord.hoursAndMinutes, StudyTimeWord.absent] },
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countByWord(files, ({ header }) => studyTimeWordOf(header.studyTime))
  ),
  // `fhir/to-fhir.ts` counts an instance per file.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/instances-are-picked-once',
      asks: 'Is each SOP Instance UID in one file of the study?',
      tells: 'The same image picked twice counts as two instances.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Object.values(Arr.groupBy(files, ({ header }) => header.sopInstanceUid)),
        (filesOfOneInstance) => filesOfOneInstance.length === 1
      )
  ),
  // Every file is counted as an image; a report’s content is never read.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/files-by-modality',
      asks: 'Which modalities do files carry?',
      tells:
        'How many files are structured reports, documents, key objects or presentation states, whose content is not read.',
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countByWord(files, ({ header }) => modalityWordOf(header.modality))
  ),
  // `fhir/to-fhir.ts` describes a series by its first file.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/series-files-agree',
      asks: 'Do the files of each series agree on modality, description and body part?',
      tells: 'Where not, the first file’s are written.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        studySeries(files).flatMap(agreementsOnTheSeries),
        (agrees) => agrees
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/series-have-no-gaps',
      asks: 'Of the series whose files all state an instance number, are each one’s numbers a run with no gap?',
      tells:
        'A gap suggests part of the study was picked; a later partial pick replaces the earlier one.',
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(studySeries(files), instanceNumbersOf),
        isRunWithNoGap
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'dicom/files-with-parser-warnings',
      asks: 'Does each file parse without a warning?',
      tells: 'How many files the parser read with a warning, which no note reports.',
    }),
    ({ files }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        files,
        ({ header }) => header.parserWarnings.length === 0
      )
  ),
]

export { questions }
export type { StudyAndSettings }
