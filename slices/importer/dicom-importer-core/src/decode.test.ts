import { DicomHeader } from '@wildflowerhealthio/dicom'
import {
  dicomStudyArb,
  withElementsSpliced,
  writeDicom,
  writeStudy,
  type StudyFixture,
  type DicomTagMap,
} from '@wildflowerhealthio/dicom/test-helpers'
import { type ReferenceType, withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  DocumentReference,
  type FhirResource,
  type FhirResourceWithId,
  type ImagingStudy,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  type FileImporter,
  FileSetNote,
  type FormatDecode,
  type PickedFile,
  ProvisionalId,
  type Section,
  SectionedList,
  DecodedResource,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  DateTime,
  Effect,
  Either,
  FastCheck as fc,
  Option,
  Order,
  pipe,
  Schema,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  decodeStudy,
  linkToPatientAndStudy,
  sharedStudyNote,
  sharedStudyNotesOf,
  sopInstanceIdentifier,
  studyGroupKey,
  studyKey,
} from './decode.ts'
import * as DicomDecodeDiagnostics from './dicom-decode-diagnostics.ts'
import { dicomImporter } from './dicom-importer.ts'
import { type DicomSettings, makeDicomSettings } from './settings.ts'
import { DICOM_PRACTITIONER_NAME_SYSTEM, DicomIdentifierSystem } from './source-system.ts'

/**
 * A fixed zone rather than the default, whose `timeZone` is the runtime's own:
 * an assertion on a resolved `started` has to name the zone it was resolved
 * against or it passes only on the machine that wrote it.
 */
const defaultDicomSettings: DicomSettings = makeDicomSettings({
  timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
})

/**
 * A stored source file with the given id — the shape Place hands
 * `linkToPatientAndStudy`. Only its `id` matters here.
 */
const sourceFileWithId = (id: string): PickedFile.SourceFile =>
  Schema.decodeSync(withMandatoryId(DocumentReference.Schema))({
    resourceType: 'DocumentReference',
    id,
    status: 'current',
    content: [{ attachment: { contentType: 'application/dicom' } }],
  })

/**
 * One file of a study — what the decode function hands this decode once it has
 * grouped the pick. The header is parsed by `decodeStudy` itself, so nothing
 * is passed alongside the bytes.
 */
const studyFile = (
  tags: DicomTagMap,
  { fileName = 'sample.dcm', index = 0 } = {}
): PickedFile.Type => ({
  id: `${index}:${fileName}`,
  fileName,
  bytes: writeDicom(tags),
  lastModified: Option.none(),
})

const SAMPLE_TAGS: DicomTagMap = {
  StudyInstanceUID: '1.2.3.4.5',
  SeriesInstanceUID: '1.2.3.4.5.1',
  SOPInstanceUID: '1.2.3.4.5.1.1',
  SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
  PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
  PatientID: 'P001',
  Modality: 'CT',
  StudyDescription: 'Chest CT',
  StudyDate: '20240315',
  StudyTime: '143022',
  AccessionNumber: 'ACC001',
}

const sample = (overrides: DicomTagMap = {}): Arr.NonEmptyReadonlyArray<PickedFile.Type> => [
  studyFile({ ...SAMPLE_TAGS, ...overrides }),
]

/**
 * A decode's records placed as Place places them
 * (`DecodedFileSet.recordsWithProvisionalIdsOf`): each record detached, beside its
 * provisional id, its references as decoded. A minted id is the least of
 * the set's picked files' names and a count afresh on each call, so a set
 * placed twice, its files in any order, mints the same ids, and two sets
 * different ones.
 */
const recordsWithProvisionalIdsOf = (
  decoded: DecodedFileSet.Type
): SectionedList.Type<DecodedFileSet.RecordWithProvisionalId> => {
  let minted = 0
  return Effect.runSync(
    DecodedFileSet.recordsWithProvisionalIdsOf(decoded.sectionedList, () => {
      minted += 1
      const leastFileName = Arr.min(
        Arr.map(decoded.pickedFiles, ({ pickedFile }) => pickedFile.fileName),
        Order.string
      )
      return `${leastFileName}-minted-${minted}`
    })
  )
}

/** The resource of a record under its provisional id, as a format's hooks are given it. */
const underProvisionalId = ({
  resource,
  provisionalId,
}: DecodedFileSet.RecordWithProvisionalId): FhirResourceWithId => ({
  ...resource,
  id: provisionalId.id,
})

/** The resource of the record of `decoded` under `fileSetScopedKey`, placed and detached. */
const resourceUnderFileSetScopedKey = (
  decoded: DecodedFileSet.Type,
  fileSetScopedKey: string
): FhirResource | undefined =>
  SectionedList.rows(recordsWithProvisionalIdsOf(decoded)).find(
    (record) => record.fileSetScopedKey === fileSetScopedKey
  )?.resource

/**
 * The key of the logical reference `heldReference` is, as the decode wrote it
 * (`LogicalReference.tryFromReference`, `LogicalReference.key`); `null` for a
 * literal reference, or none.
 */
const logicalKeyOfHeld = (heldReference: ReferenceType | null | undefined): string | null =>
  pipe(
    Option.fromNullable(heldReference),
    Option.flatMap(LogicalReference.tryFromReference),
    Option.map(LogicalReference.key),
    Option.getOrNull
  )

/**
 * The key of the logical reference naming `resource` by its first identifier
 * (`DecodedResource.firstIdentifierOf`); throws for no resource or one with
 * none, so a comparison with {@link logicalKeyOfHeld} cannot pass empty.
 */
const logicalKeyOfResource = (resource: FhirResource | undefined): string => {
  if (resource === undefined) throw new Error('expected a resource')
  const firstIdentifier = Option.getOrThrowWith(
    DecodedResource.firstIdentifierOf({ ...resource, id: null }),
    () => new Error(`expected a ${resource.resourceType} with an identifier`)
  )
  return LogicalReference.key(LogicalReference.make(resource.resourceType, firstIdentifier))
}

/** The file-set-scoped keys of a decode's records, in order. */
const fileSetScopedKeysOf = (decoded: DecodedFileSet.Type): readonly string[] =>
  SectionedList.rows(decoded.sectionedList).map(({ fileSetScopedKey }) => fileSetScopedKey)

describe('decodeStudy', () => {
  it('resolves ImagingStudy.started against the settings time zone', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    const study = resourceUnderFileSetScopedKey(result, 'imaging-study')
    expect(study?.resourceType).toBe('ImagingStudy')
    if (study?.resourceType !== 'ImagingStudy') return
    // StudyTime 14:30:22 in Toronto on Mar 15 is EDT (UTC-4).
    expect(study.started).toBe('2024-03-15T18:30:22.000Z')
  })

  it('reads the same file as a different instant under a different zone', async () => {
    const startedIn = async (name: string): Promise<string | null | undefined> => {
      const result = await Effect.runPromise(
        decodeStudy(sample(), makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed(name) }))
      )
      const study = resourceUnderFileSetScopedKey(result, 'imaging-study')
      return study?.resourceType === 'ImagingStudy' ? study.started : undefined
    }
    expect(await startedIn('America/Toronto')).not.toBe(await startedIn('America/Vancouver'))
  })

  it('yields one section with Patient, ServiceRequest, ImagingStudy', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    expect(result.sectionedList.sections).toHaveLength(1)
    expect(fileSetScopedKeysOf(result)).toEqual(['patient', 'service-request', 'imaging-study'])
  })

  it("identifies each picked file as its SOP Instance UID, in FHIR's OID convention", async () => {
    const pickedFiles = sample()
    const result = await Effect.runPromise(decodeStudy(pickedFiles, defaultDicomSettings))
    const [identified] = result.pickedFiles
    expect(identified?.pickedFile).toBe(pickedFiles[0])
    const identifier = Option.getOrUndefined(identified?.identifiedAs ?? Option.none())
    expect(identifier?.system?.href).toBe('urn:ietf:rfc:3986')
    expect(identifier?.value).toBe('urn:oid:1.2.3.4.5.1.1')
    expect(identifier).toEqual(sopInstanceIdentifier('1.2.3.4.5.1.1'))
  })

  it('names no file on an ImagingStudy instance', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    const study = resourceUnderFileSetScopedKey(result, 'imaging-study')
    if (study?.resourceType !== 'ImagingStudy') throw new Error('expected ImagingStudy')
    expect(study.series[0].instance[0].extension).toEqual([])
  })

  it('writes each record detached, keyed by the identifier its file carries', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    const [section] = result.sectionedList.sections
    if (section === undefined) throw expect.fail('expected a section')
    expect(section.rows.map(({ resource }) => resource.id)).toEqual([null, null, null])
    expect(
      section.rows.map(({ resource }) => DecodedResource.firstIdentifierWireOf(resource))
    ).toEqual([
      Option.some({ system: DicomIdentifierSystem.PatientId, value: 'P001' }),
      Option.some({ system: DicomIdentifierSystem.AccessionNumber, value: 'ACC001' }),
      Option.some({ system: 'urn:dicom:uid', value: 'urn:oid:1.2.3.4.5' }),
    ])
  })

  it('gives a Patient a source record id only for a Patient ID under the URI its issuer names', async () => {
    const patientSourceRecordIdOf = async (overrides: DicomTagMap): Promise<unknown> => {
      const result = await Effect.runPromise(decodeStudy(sample(overrides), defaultDicomSettings))
      return Option.map(
        Option.fromNullable(
          SectionedList.rows(result.sectionedList).find(
            ({ resource }) => resource.resourceType === 'Patient'
          )?.sourceRecordId
        ).pipe(Option.flatten),
        ({ system, value }) => [system.href, value]
      )
    }
    expect(
      await patientSourceRecordIdOf({
        IssuerOfPatientIDQualifiersSequence: {
          localNamespaceEntityId: undefined,
          universalEntityId: '2.16.840.1.113883.3.42',
          universalEntityIdType: 'ISO',
        },
      })
    ).toEqual(Option.some(['urn:oid:2.16.840.1.113883.3.42', 'P001']))
    expect(await patientSourceRecordIdOf({})).toEqual(Option.none())
    expect(
      await patientSourceRecordIdOf({ PatientID: undefined, PatientBirthDate: '19800101' })
    ).toEqual(Option.none())
    expect(await patientSourceRecordIdOf({ PatientID: undefined })).toEqual(Option.none())
  })

  it('gives its ServiceRequest and ImagingStudy their accession and Study Instance UID as source record ids', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    expect(
      SectionedList.rows(result.sectionedList).map(({ resource, sourceRecordId }) => [
        resource.resourceType,
        Option.map(sourceRecordId, ({ value }) => value),
      ])
    ).toEqual([
      ['Patient', Option.none()],
      ['ServiceRequest', Option.some('ACC001')],
      ['ImagingStudy', Option.some('urn:oid:1.2.3.4.5')],
    ])
  })

  it.each([
    ['a name and birth date', { PatientID: undefined, PatientBirthDate: '19800101' }],
    ['a name alone', { PatientID: undefined }],
  ])('places a Patient named by %s with no identifier, its ImagingStudy on it', async (_, tags) => {
    const placed = SectionedList.rows(
      recordsWithProvisionalIdsOf(
        await Effect.runPromise(decodeStudy(sample(tags), defaultDicomSettings))
      )
    )
    const patient = placed.find(({ resource }) => resource.resourceType === 'Patient')
    const study = placed.find(({ resource }) => resource.resourceType === 'ImagingStudy')
    expect(
      patient?.resource.resourceType === 'Patient' ? patient.resource.identifier : null
    ).toEqual([])
    expect(
      study?.resource.resourceType === 'ImagingStudy' ? study.resource.subject?.reference : null
    ).toBe(
      patient === undefined
        ? 'no Patient'
        : ProvisionalId.literalReference('Patient', patient.provisionalId)
    )
  })

  it('notes a stated issuer that names no URI, keying its number under the fallback', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({
          IssuerOfPatientIDQualifiersSequence: {
            localNamespaceEntityId: undefined,
            universalEntityId: 'pacs.example.org',
            universalEntityIdType: 'DNS',
          },
          IssuerOfAccessionNumberSequence: {
            localNamespaceEntityId: undefined,
            universalEntityId: '1.02.3',
            universalEntityIdType: 'ISO',
          },
        }),
        defaultDicomSettings
      )
    )
    expect(result.notes).toEqual([
      FileSetNote.attentionNeeded(
        'IssuerOfPatientIDQualifiersSequence states pacs.example.org (DNS), which names no URI — the PatientID is keyed as one whose issuer is not stated.'
      ),
      FileSetNote.attentionNeeded(
        'IssuerOfAccessionNumberSequence states 1.02.3 (ISO), which names no URI — the AccessionNumber is keyed as one whose issuer is not stated.'
      ),
    ])
    expect(
      result.sectionedList.sections[0]?.rows.map(({ resource }) =>
        Option.map(DecodedResource.firstIdentifierWireOf(resource), ({ system }) => system)
      )
    ).toEqual([
      Option.some(DicomIdentifierSystem.PatientId),
      Option.some(DicomIdentifierSystem.AccessionNumber),
      Option.some('urn:dicom:uid'),
    ])
  })

  it('keys the ServiceRequest under the ISO OID Issuer of Accession Number Sequence names', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({
          IssuerOfAccessionNumberSequence: {
            localNamespaceEntityId: 'RADIOLOGY',
            universalEntityId: '2.16.840.1.113883.3.42',
            universalEntityIdType: 'ISO',
          },
        }),
        defaultDicomSettings
      )
    )
    const request = result.sectionedList.sections[0]?.rows.find(
      ({ resource }) => resource.resourceType === 'ServiceRequest'
    )?.resource
    if (request?.resourceType !== 'ServiceRequest') throw expect.fail('expected a ServiceRequest')
    expect(DecodedResource.firstIdentifierWireOf(request)).toEqual(
      Option.some({ system: 'urn:oid:2.16.840.1.113883.3.42', value: 'ACC001' })
    )
    expect(request.identifier[0]?.assigner?.display).toBe('RADIOLOGY')
  })

  it('section title includes modality, description, and date', async () => {
    const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
    expect(result.sectionedList.sections[0].title).toBe('CT Chest CT · 2024-03-15')
  })

  it('notes no ServiceRequest when AccessionNumber is absent', async () => {
    const result = await Effect.runPromise(
      decodeStudy(sample({ AccessionNumber: undefined }), defaultDicomSettings)
    )
    expect(result.notes).toEqual([
      FileSetNote.routine('No AccessionNumber — no ServiceRequest will be created.'),
    ])
    expect(fileSetScopedKeysOf(result)).not.toContain('service-request')
  })

  it('notes that a study no file of which states a StudyDescription is named by its modality and date', async () => {
    // Act
    const result = await Effect.runPromise(
      decodeStudy(sample({ StudyDescription: undefined }), defaultDicomSettings)
    )

    // Assert
    expect(result.notes).toEqual([
      FileSetNote.attentionNeeded(
        'No StudyDescription — the study is named by its modality and date alone.'
      ),
    ])
  })

  it('notes no missing StudyDescription when any file of the study states one', async () => {
    // Arrange — the representative file states none, the other does
    const files: Arr.NonEmptyReadonlyArray<PickedFile.Type> = [
      studyFile({ ...SAMPLE_TAGS, StudyDescription: undefined }, { fileName: 'a.dcm' }),
      studyFile(
        { ...SAMPLE_TAGS, SOPInstanceUID: '1.2.3.4.5.1.2' },
        { fileName: 'b.dcm', index: 1 }
      ),
    ]

    // Act
    const result = await Effect.runPromise(decodeStudy(files, defaultDicomSettings))

    // Assert
    expect(result.notes).toEqual([
      FileSetNote.routine('a.dcm: series 1.2.3.4.5.1, instance 1.2.3.4.5.1.1.'),
      FileSetNote.routine('b.dcm: series 1.2.3.4.5.1, instance 1.2.3.4.5.1.2.'),
    ])
  })

  it('yields zero sections and a note when no patient identity', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ PatientID: undefined, PatientName: undefined, AccessionNumber: undefined }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections).toEqual([])
    expect(result.notes).toEqual([
      FileSetNote.attentionNeeded(
        'No patient identity in the DICOM header (no PatientID or PatientName).'
      ),
    ])
  })

  it('answers each DICOM question about the study’s files', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        [
          studyFile(SAMPLE_TAGS),
          studyFile(
            { ...SAMPLE_TAGS, SOPInstanceUID: '1.2.3.4.5.1.2', TimezoneOffsetFromUTC: '+0100' },
            { fileName: 'second.dcm', index: 1 }
          ),
        ],
        defaultDicomSettings
      )
    )
    expect(result.answeredDecodeDiagnosticQuestions.map(({ id }) => id)).toEqual(
      DicomDecodeDiagnostics.questions.map(({ id }) => id)
    )
    expect(
      result.answeredDecodeDiagnosticQuestions.find(
        ({ id }) => id === 'dicom/stated-offsets-match-the-chosen-zone'
      )?.answer
    ).toEqual(new Map([['no', 1]]))
  })

  it('answers the DICOM questions of a study naming no patient', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ PatientID: undefined, PatientName: undefined, TimezoneOffsetFromUTC: '+0100' }),
        defaultDicomSettings
      )
    )
    expect(
      result.answeredDecodeDiagnosticQuestions.find(
        ({ id }) => id === 'dicom/files-stating-a-utc-offset'
      )?.answer
    ).toEqual(new Map([['yes', 1]]))
  })

  it('treats a delimiters-only PatientName as no patient identity', async () => {
    // What a writer emits for an anonymized name. It is not a name with empty
    // parts: synthesizing one would write `name: [{ text: '' }]` (FHIR `string`
    // forbids an empty value) and derive the same Patient id for every such
    // file, collapsing unrelated studies onto one patient.
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ PatientID: undefined, PatientName: { family: '', given: '', text: '^^^' } }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections).toEqual([])
    expect(result.notes).toEqual([
      FileSetNote.attentionNeeded(
        'No patient identity in the DICOM header (no PatientID or PatientName).'
      ),
    ])
  })

  it('resource keys are stable across the empty settings', async () => {
    const keysOf = async (): Promise<readonly string[]> => {
      const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
      return SectionedList.rows(recordsWithProvisionalIdsOf(result)).map(
        ({ fileSetScopedKey }) => fileSetScopedKey
      )
    }
    expect(await keysOf()).toEqual(await keysOf())
  })

  it('adds an implied Practitioner for the referring physician, named by the PN, and requests the study of it', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ ReferringPhysicianName: { family: 'Smith', given: 'Jane', text: 'Smith Jane' } }),
        defaultDicomSettings
      )
    )

    const resources = SectionedList.rows(recordsWithProvisionalIdsOf(result)).map(
      ({ resource }) => resource
    )
    const physician = resources.find((resource) => resource.resourceType === 'Practitioner')
    const request = resources.find((resource) => resource.resourceType === 'ServiceRequest')

    expect(
      physician?.resourceType === 'Practitioner'
        ? {
            identifier: physician.identifier.map(({ system, value }) => [system?.href, value]),
            name: physician.name.map(({ text }) => text),
          }
        : physician
    ).toEqual({
      identifier: [[DICOM_PRACTITIONER_NAME_SYSTEM, 'Jane Smith']],
      name: ['Jane Smith'],
    })
    expect(
      request?.resourceType === 'ServiceRequest' ? logicalKeyOfHeld(request.requester) : request
    ).toBe(logicalKeyOfResource(physician))
    expect(
      resources.flatMap((resource) =>
        resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
          ? [[resource.resourceType, resource.identifier[0]?.system?.href]]
          : []
      )
    ).toEqual([
      ['Patient', DicomIdentifierSystem.PatientId],
      ['Practitioner', DICOM_PRACTITIONER_NAME_SYSTEM],
    ])
  })

  describe('a study spread across files', () => {
    const twoFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type> = [
      studyFile(
        { ...SAMPLE_TAGS, SeriesInstanceUID: '1.2.3.4.5.2', SeriesNumber: 2, SOPInstanceUID: 'I2' },
        { fileName: 'b.dcm', index: 0 }
      ),
      studyFile(
        { ...SAMPLE_TAGS, SeriesInstanceUID: '1.2.3.4.5.1', SeriesNumber: 1, SOPInstanceUID: 'I1' },
        { fileName: 'a.dcm', index: 1 }
      ),
    ]

    it('is still one section with the same three keys', async () => {
      const result = await Effect.runPromise(decodeStudy(twoFiles, defaultDicomSettings))
      expect(result.sectionedList.sections).toHaveLength(1)
      expect(fileSetScopedKeysOf(result)).toEqual(['patient', 'service-request', 'imaging-study'])
    })

    it('notes what each file contributed, in study order', async () => {
      const result = await Effect.runPromise(decodeStudy(twoFiles, defaultDicomSettings))
      expect(result.notes).toEqual([
        FileSetNote.routine('a.dcm: series 1, instance I1.'),
        FileSetNote.routine('b.dcm: series 2, instance I2.'),
      ])
    })

    it('notes an AccessionNumber the files disagree on, and does not merge them', async () => {
      const conflicting: Arr.NonEmptyReadonlyArray<PickedFile.Type> = [
        twoFiles[0],
        studyFile(
          {
            ...SAMPLE_TAGS,
            SeriesInstanceUID: '1.2.3.4.5.1',
            SeriesNumber: 1,
            SOPInstanceUID: 'I1',
            AccessionNumber: 'ACC002',
          },
          { fileName: 'a.dcm', index: 1 }
        ),
      ]
      const result = await Effect.runPromise(decodeStudy(conflicting, defaultDicomSettings))
      expect(result.notes[0]).toEqual(
        FileSetNote.attentionNeeded(
          'Files disagree on AccessionNumber (ACC002, ACC001) — the ServiceRequest uses ACC002.'
        )
      )
      const request = resourceUnderFileSetScopedKey(result, 'service-request')
      if (request?.resourceType !== 'ServiceRequest') throw new Error('expected a ServiceRequest')
      // One request, built from the first accession in *study* order — a.dcm
      // is series 1 — with the other nowhere on it: the two are not merged.
      const values = request.identifier.map((one) => one.value)
      expect(values).toContain('ACC002')
      expect(values).not.toContain('ACC001')
    })

    it.each([
      {
        case: 'the latest instant its files state',
        stated: [
          { StudyDate: '20240316', StudyTime: '080000' },
          { StudyDate: '20240315', StudyTime: '143022' },
        ],
        expected: Option.some('2024-03-16T12:00:00.000Z'),
      },
      {
        case: 'the start of a day stated with no readable time',
        stated: [{ StudyDate: '20240316', StudyTime: '9999' }, { StudyDate: '20240315' }],
        expected: Option.some('2024-03-16T04:00:00.000Z'),
      },
      {
        case: 'a readable date when another file’s names no real day',
        stated: [{ StudyDate: '20240230', StudyTime: '080000' }, { StudyDate: '20240115' }],
        expected: Option.some('2024-01-15T05:00:00.000Z'),
      },
      {
        case: 'no time when no file states a readable date',
        stated: [{ StudyDate: '20240230' }, { StudyTime: '080000' }],
        expected: Option.none(),
      },
    ])('is as of $case', async ({ stated: [first, second], expected }) => {
      const { StudyDate: _date, StudyTime: _time, ...undated } = SAMPLE_TAGS
      const files: Arr.NonEmptyReadonlyArray<PickedFile.Type> = [
        studyFile({ ...undated, SOPInstanceUID: 'I1', ...first }, { fileName: 'a.dcm', index: 0 }),
        studyFile({ ...undated, SOPInstanceUID: 'I2', ...second }, { fileName: 'b.dcm', index: 1 }),
      ]

      const decoded = await Effect.runPromise(decodeStudy(files, defaultDicomSettings))

      expect(Option.map(DecodedFileSet.asOf(decoded), DateTime.formatIso)).toEqual(expected)
    })

    it('says nothing per file when the study is one file', async () => {
      const result = await Effect.runPromise(decodeStudy(sample(), defaultDicomSettings))
      expect(result.notes).toEqual([])
    })
  })
})

describe('sectionTitle', () => {
  it('is the modality alone when nothing else is stated', async () => {
    // Modality is required of every header, so a study always names at least
    // that — there is no titleless study to fall back for.
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ StudyDescription: undefined, StudyDate: undefined, StudyTime: undefined }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections[0].title).toBe('CT')
  })

  it('names every modality the study’s files state, in study order, picked in any order', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        [
          studyFile(
            {
              ...SAMPLE_TAGS,
              Modality: 'CT',
              StudyDescription: 'Whole body',
              SeriesInstanceUID: '1.2.3.4.5.2',
              SeriesNumber: 2,
              SOPInstanceUID: 'I2',
            },
            { fileName: 'ct.dcm', index: 0 }
          ),
          studyFile(
            {
              ...SAMPLE_TAGS,
              Modality: 'PT',
              StudyDescription: 'Whole body',
              SeriesInstanceUID: '1.2.3.4.5.1',
              SeriesNumber: 1,
              SOPInstanceUID: 'I1',
            },
            { fileName: 'pt.dcm', index: 1 }
          ),
        ],
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections[0].title).toBe('PT CT Whole body · 2024-03-15')
  })

  it('includes modality and date when available', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ Modality: 'MR', StudyDescription: undefined, StudyDate: '20240101' }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections[0].title).toBe('MR · 2024-01-01')
  })

  it('reads the retired YYYY.MM.DD date spelling', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ Modality: 'MR', StudyDescription: undefined, StudyDate: '2024.01.01' }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections[0].title).toBe('MR · 2024-01-01')
  })

  it('leaves out a date that names no real day', async () => {
    const result = await Effect.runPromise(
      decodeStudy(
        sample({ Modality: 'MR', StudyDescription: undefined, StudyDate: '20240230' }),
        defaultDicomSettings
      )
    )
    expect(result.sectionedList.sections[0].title).toBe('MR')
  })
})

/**
 * The format's decode as the importer exposes it, its file sets apart. Place
 * over it, source files and all, is `importer-core`'s to test.
 */
const decode = dicomImporter.decode

const SETTINGS: DicomSettings = makeDicomSettings({
  timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
})

/** The picks with the ids `claimPicks` stamps them with, in pick order. */
const asBatch = (files: readonly PickedFile.NamedBytes[]): readonly PickedFile.Type[] =>
  files.map((file, index) => ({ ...file, id: `${index}:${file.fileName}` }))

const run = (files: readonly PickedFile.NamedBytes[]): Promise<FormatDecode.Decoded<string>> =>
  Effect.runPromise(decode(asBatch(files), SETTINGS))

/** Every resource of every file set of `result`, placed, under its provisional id. */
const resourcesOf = (result: FormatDecode.Decoded<string>): readonly FhirResourceWithId[] =>
  result.fileSets.flatMap((fileSet) =>
    SectionedList.rows(recordsWithProvisionalIdsOf(fileSet)).map(underProvisionalId)
  )

/** Every decoded resource of one type, across every section. */
const of = <K extends FhirResourceWithId['resourceType']>(
  result: FormatDecode.Decoded<string>,
  resourceType: K
): readonly Extract<FhirResourceWithId, { readonly resourceType: K }>[] =>
  resourcesOf(result).filter(
    (resource): resource is Extract<FhirResourceWithId, { readonly resourceType: K }> =>
      resource.resourceType === resourceType
  )

const studiesOf = (result: FormatDecode.Decoded<string>): readonly ImagingStudy.Type[] =>
  of(result, 'ImagingStudy')

/** The sections a study was decoded into. */
const studySections = (
  result: FormatDecode.Decoded<string>
): readonly Section.Type<DecodedFileSet.RecordWithProvisionalId>[] =>
  result.fileSets
    .flatMap((fileSet) => recordsWithProvisionalIdsOf(fileSet).sections)
    .filter((section) =>
      section.rows.some(({ fileSetScopedKey }) => fileSetScopedKey === 'imaging-study')
    )

/** Each file set's source file as `linkToPatientAndStudy` links it, minted under `doc`. */
const linkedSourceFilesOf = (
  result: FormatDecode.Decoded<string>
): readonly PickedFile.SourceFile[] =>
  result.fileSets.map((fileSet) =>
    linkToPatientAndStudy(
      sourceFileWithId('doc'),
      SectionedList.map(recordsWithProvisionalIdsOf(fileSet), underProvisionalId)
    )
  )

/** The notes each file set of `result` earns from the others, from its decoded records (`sharedStudyNotesOf`). */
const sharedStudyNotesOfDecode = (
  result: FormatDecode.Decoded<string>
): readonly (readonly FileSetNote.Type[])[] => {
  const resourcesBySet = result.fileSets.map((fileSet) =>
    SectionedList.rows(fileSet.sectionedList).map(({ resource }) => resource)
  )
  return resourcesBySet.map((resources, index) =>
    sharedStudyNotesOf(
      resources,
      resourcesBySet.filter((_, otherIndex) => otherIndex !== index)
    )
  )
}

/** A study fixture's files, ready to pick. */
const picksOf = (fixture: StudyFixture): readonly PickedFile.NamedBytes[] =>
  writeStudy(fixture).map((written) => ({ ...written, lastModified: Option.none() }))

const TAGS = {
  StudyInstanceUID: '1.2.3.4.5',
  PatientID: 'P001',
  PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
  Modality: 'CT',
  SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
} as const

/** One file of the canonical study, varied by whichever tags a case cares about. */
const file = (fileName: string, overrides: DicomTagMap = {}): PickedFile.NamedBytes => ({
  fileName,
  bytes: writeDicom({
    ...TAGS,
    SeriesInstanceUID: '1.2.3.4.5.1',
    SOPInstanceUID: `1.2.3.4.5.1.${fileName}`,
    ...overrides,
  }),
  lastModified: Option.none(),
})

describe('the DICOM decode', () => {
  it('reads N files of one study as one ImagingStudy', async () => {
    const result = await run([
      file('1', { SeriesInstanceUID: '1.2.3.4.5.1', SeriesNumber: 1, SOPInstanceUID: 'I1' }),
      file('2', { SeriesInstanceUID: '1.2.3.4.5.1', SeriesNumber: 1, SOPInstanceUID: 'I2' }),
      file('3', { SeriesInstanceUID: '1.2.3.4.5.2', SeriesNumber: 2, SOPInstanceUID: 'I3' }),
    ])
    const [study, ...rest] = studiesOf(result)
    expect(rest).toEqual([])
    expect(study.numberOfSeries).toBe(2)
    expect(study.numberOfInstances).toBe(3)
    expect(of(result, 'Patient')).toHaveLength(1)
    expect(studySections(result)).toHaveLength(1)
  })

  it('links each source file to the patient and the study its set decoded to', async () => {
    const result = await run([
      file('1', { SOPInstanceUID: 'I1', InstanceNumber: 1 }),
      file('2', { SOPInstanceUID: 'I2', InstanceNumber: 2 }),
    ])
    const [study] = studiesOf(result)
    const [patient] = of(result, 'Patient')
    for (const sourceFile of linkedSourceFilesOf(result)) {
      expect(sourceFile.subject?.reference).toBe(`Patient/${patient.id}`)
      expect(sourceFile.context?.related.map(({ reference }) => reference)).toEqual([
        `ImagingStudy/${study.id}`,
      ])
    }
  })

  it("displays a source file's study reference as the study's section title", async () => {
    const result = await run([
      file('1', { SOPInstanceUID: 'I1', StudyDescription: 'Chest', StudyDate: '20240302' }),
    ])
    expect(
      linkedSourceFilesOf(result).map((sourceFile) =>
        sourceFile.context?.related.map(({ display }) => display)
      )
    ).toEqual([['CT Chest · 2024-03-02']])
  })

  it('splits a pick spanning two studies into two file sets', async () => {
    const result = await run([
      file('1', { StudyInstanceUID: '1.2.3.4.5', SOPInstanceUID: 'I1' }),
      file('2', { StudyInstanceUID: '9.9.9.9.9', SOPInstanceUID: 'I2' }),
    ])
    const studies = studiesOf(result)
    expect(studies).toHaveLength(2)
    expect(new Set(studies.map((one) => one.id)).size).toBe(2)
    expect(studySections(result)).toHaveLength(2)
  })

  it('decodes one study whose files name different patients as two sets, keying one ImagingStudy', async () => {
    const result = await run([
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1' }),
      file('2', { PatientID: 'P002', SOPInstanceUID: 'I2' }),
    ])
    // Two reviewable file sets under two patients; the Study Instance UID is
    // the study's key, so both file-set records are one ImagingStudy (accepted), and
    // each set says so.
    expect(studySections(result)).toHaveLength(2)
    expect(new Set(of(result, 'Patient').map((one) => one.id)).size).toBe(2)
    const studies = studiesOf(result)
    expect(studies).toHaveLength(2)
    expect(new Set(studies.map((one) => one.id)).size).toBe(1)
    expect(new Set(studies.map((one) => logicalKeyOfHeld(one.subject)))).toEqual(
      new Set(of(result, 'Patient').map(logicalKeyOfResource))
    )
    expect(sharedStudyNotesOfDecode(result)).toEqual([
      [sharedStudyNote(TAGS.StudyInstanceUID)],
      [sharedStudyNote(TAGS.StudyInstanceUID)],
    ])
  })

  it('notes each of two shared studies in one pick by its own Study Instance UID', async () => {
    const result = await run([
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1' }),
      file('2', { PatientID: 'P002', SOPInstanceUID: 'I2' }),
      file('3', { PatientID: 'P003', SOPInstanceUID: 'I3', StudyInstanceUID: '9.9.9' }),
      file('4', { PatientID: 'P004', SOPInstanceUID: 'I4', StudyInstanceUID: '9.9.9' }),
    ])
    expect(sharedStudyNotesOfDecode(result)).toEqual([
      [sharedStudyNote(TAGS.StudyInstanceUID)],
      [sharedStudyNote(TAGS.StudyInstanceUID)],
      [sharedStudyNote('9.9.9')],
      [sharedStudyNote('9.9.9')],
    ])
  })

  it('notes the shared study when one Patient ID is issued under two spellings', async () => {
    const result = await run([
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1' }),
      file('2', {
        PatientID: 'P001',
        SOPInstanceUID: 'I2',
        IssuerOfPatientIDQualifiersSequence: {
          localNamespaceEntityId: undefined,
          universalEntityId: '2.16.840.1.113883.3.42',
          universalEntityIdType: 'ISO',
        },
      }),
    ])
    expect(sharedStudyNotesOfDecode(result)).toEqual([
      [sharedStudyNote(TAGS.StudyInstanceUID)],
      [sharedStudyNote(TAGS.StudyInstanceUID)],
    ])
  })

  it('notes nothing shared when two sets state different Study Instance UIDs', async () => {
    const result = await run([
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1' }),
      file('2', { PatientID: 'P002', SOPInstanceUID: 'I2', StudyInstanceUID: '9.9.9' }),
    ])
    expect(sharedStudyNotesOfDecode(result)).toEqual([[], []])
  })

  it('keys one ServiceRequest for two patients stating one accession', async () => {
    const result = await run([
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1', AccessionNumber: 'ACC001' }),
      file('2', { PatientID: 'P002', SOPInstanceUID: 'I2', AccessionNumber: 'ACC001' }),
    ])
    const requests = of(result, 'ServiceRequest')
    expect(requests).toHaveLength(2)
    expect(new Set(requests.map((one) => one.id)).size).toBe(1)
    for (const study of studiesOf(result)) {
      expect(study.basedOn.map(logicalKeyOfHeld)).toEqual([logicalKeyOfResource(requests[0])])
    }
  })

  it('decodes one study whose files name two patients by a name alone as two sets', async () => {
    const result = await run([
      file('1', { PatientID: undefined, SOPInstanceUID: 'I1' }),
      file('2', {
        PatientID: undefined,
        PatientName: { family: 'Roe', given: 'Jane', text: 'Roe Jane' },
        SOPInstanceUID: 'I2',
      }),
    ])
    expect(studySections(result)).toHaveLength(2)
    expect(of(result, 'Patient').map(({ name }) => name.map(({ text }) => text))).toEqual([
      ['Doe John'],
      ['Roe Jane'],
    ])
  })

  // With no Patient ID, the printed name and a valid birth date say who the
  // patient is: files alike in both are one set, files of one name and two
  // birth dates two, as they write two Patients.
  it('decodes one study whose files name one patient by a name and birth date as one set, and two birth dates as two', async () => {
    const byNameAndBirthDate = { PatientID: undefined, PatientBirthDate: '19800101' }
    const alike = await run([
      file('1', { ...byNameAndBirthDate, SOPInstanceUID: 'I1' }),
      file('2', { ...byNameAndBirthDate, SOPInstanceUID: 'I2' }),
    ])
    expect(studySections(alike)).toHaveLength(1)
    const twoBirthDates = await run([
      file('1', { ...byNameAndBirthDate, SOPInstanceUID: 'I1' }),
      file('2', { ...byNameAndBirthDate, PatientBirthDate: '19810101', SOPInstanceUID: 'I2' }),
    ])
    expect(studySections(twoBirthDates)).toHaveLength(2)
    expect(of(twoBirthDates, 'Patient').map(({ birthDate }) => birthDate)).toEqual([
      '1980-01-01',
      '1981-01-01',
    ])
  })

  it('places the same study picked twice, or from two discs, under the same ids', async () => {
    const idsOf = async (
      files: readonly PickedFile.NamedBytes[]
    ): Promise<readonly (readonly string[])[]> => {
      const result = await run(files)
      return ['Patient', 'ServiceRequest', 'ImagingStudy'].map((resourceType) =>
        resourcesOf(result)
          .filter((resource) => resource.resourceType === resourceType)
          .map(({ id }) => id)
      )
    }
    // The Patient ID's issuer is stated as a URI, so the Patient is that
    // hospital's record, and its id is derived too.
    const issued = {
      AccessionNumber: 'ACC001',
      IssuerOfPatientIDQualifiersSequence: {
        localNamespaceEntityId: undefined,
        universalEntityId: '2.16.840.1.113883.3.42',
        universalEntityIdType: 'ISO',
      },
    }
    const firstDisc = [
      file('1', { SOPInstanceUID: 'I1', ...issued }),
      file('2', { SOPInstanceUID: 'I2', ...issued }),
    ]
    const secondDisc = [
      { ...file('2', { SOPInstanceUID: 'I2', ...issued }), fileName: 'IM0001' },
      { ...file('1', { SOPInstanceUID: 'I1', ...issued }), fileName: 'IM0002' },
    ]
    const first = await idsOf(firstDisc)
    expect(first.map((ids) => ids.length)).toEqual([1, 1, 1])
    expect(await idsOf(firstDisc)).toEqual(first)
    expect(await idsOf(secondDisc)).toEqual(first)
  })

  it('reports an unparsable file on its own, leaving the study readable', async () => {
    const result = await run([
      file('1', { SOPInstanceUID: 'I1' }),
      {
        fileName: 'junk.dcm',
        bytes: new Uint8Array([0x00, 0x01, 0x02]),
        lastModified: Option.none(),
      },
    ])
    expect(result.unreadableFiles.map(({ pickedFile }) => pickedFile.fileName)).toEqual([
      'junk.dcm',
    ])
    expect(studiesOf(result)).toHaveLength(1)
  })

  it('reports a file in ISO 2022 code extensions on its own, leaving the study readable', async () => {
    // `Yamada^Tarou=` then `山田^太郎` in ISO 2022 IR 87 — PS3.5 H.3.1.
    const yamada = withElementsSpliced(
      writeDicom({
        ...TAGS,
        PatientName: undefined,
        SpecificCharacterSet: '\\ISO 2022 IR 87',
        SeriesInstanceUID: '1.2.3.4.5.1',
        SOPInstanceUID: 'I2',
      }),
      [
        {
          tag: 0x0010_0010,
          vr: 'PN',
          value: new Uint8Array([
            ...new TextEncoder().encode('Yamada^Tarou='),
            0x1b,
            0x24,
            0x42,
            0x3b,
            0x33,
            0x45,
            0x44,
            0x1b,
            0x28,
            0x42,
            0x5e,
            0x1b,
            0x24,
            0x42,
            0x42,
            0x40,
            0x4f,
            0x3a,
            0x1b,
            0x28,
            0x42,
          ]),
        },
      ]
    )
    const result = await run([
      file('1', { SOPInstanceUID: 'I1' }),
      { fileName: 'yamada.dcm', bytes: yamada, lastModified: Option.none() },
    ])
    expect(result.unreadableFiles.map(({ pickedFile }) => pickedFile.fileName)).toEqual([
      'yamada.dcm',
    ])
    expect(result.unreadableFiles[0]?.error.message).toContain('ISO 2022')
    expect(studiesOf(result)).toHaveLength(1)
  })

  describe('over a generated study', () => {
    const decodedStudy = async (
      fixture: StudyFixture,
      files: readonly PickedFile.NamedBytes[]
    ): Promise<ImagingStudy.Type> => {
      const result = await run(files)
      expect(result.unreadableFiles).toEqual([])
      const [study, ...rest] = studiesOf(result)
      expect(rest).toEqual([])
      expect(study.identifier.map((one) => one.value)).toContain(
        `urn:oid:${fixture.studyInstanceUid}`
      )
      return study
    }

    it('has one instance per file, one series per distinct SeriesInstanceUID', async () => {
      await fc.assert(
        fc.asyncProperty(dicomStudyArb(), async (fixture) => {
          const study = await decodedStudy(fixture, picksOf(fixture))
          expect(study.numberOfInstances).toBe(fixture.files.length)
          expect(study.numberOfSeries).toBe(fixture.seriesUidsInOrder.length)
          expect(study.series.flatMap((one) => one.instance)).toHaveLength(fixture.files.length)
        }),
        { numRuns: numRunsFor({ base: 20 }) }
      )
    })

    it('orders series and instances by their numbers, whatever order the files came in', async () => {
      await fc.assert(
        fc.asyncProperty(dicomStudyArb(), async (fixture) => {
          const study = await decodedStudy(fixture, picksOf(fixture).toReversed())
          expect(study.series.map((one) => one.uid)).toEqual(fixture.seriesUidsInOrder)
          expect(study.series.flatMap((one) => one.instance.map((each) => each.uid))).toEqual(
            fixture.instanceUidsInOrder
          )
        }),
        { numRuns: numRunsFor({ base: 20 }) }
      )
    })

    it('yields identical resources for any file order (property)', async () => {
      await fc.assert(
        fc.asyncProperty(dicomStudyArb(), async (fixture) => {
          const files = picksOf(fixture)
          const forward = await run(files)
          const reversed = await run(files.toReversed())
          const bodies = (result: FormatDecode.Decoded<string>): readonly unknown[] =>
            resourcesOf(result).toSorted((left, right) => left.id.localeCompare(right.id))
          expect(bodies(reversed)).toEqual(bodies(forward))
        }),
        { numRuns: numRunsFor({ base: 20 }) }
      )
    })
  })
})

describe('the DICOM importer', () => {
  it('exposes the same importer shape every other format does', () => {
    // The decode is the format's own, built from its `groupBy`: what a
    // consumer holds is the same `FileImporter.Type` every format exposes.
    const importer: FileImporter.Type<DicomSettings, 'dicom'> = dicomImporter
    expect(importer.format).toBe('dicom')
  })
})

describe('studyGroupKey', () => {
  /** The key a picked file states, or the failure that keeps it out of every set. */
  const keyOf = (picked: PickedFile.NamedBytes): Either.Either<string, unknown> =>
    studyGroupKey({ ...picked, id: `0:${picked.fileName}` })

  it('gives the files of one study one key, whatever order they were picked in', () => {
    const keys = [
      file('2', { SOPInstanceUID: 'I2', InstanceNumber: 2 }),
      file('1', { SOPInstanceUID: 'I1', InstanceNumber: 1 }),
    ].map(keyOf)
    expect(keys.every(Either.isRight)).toBe(true)
    expect(new Set(keys.map((key) => (Either.isRight(key) ? key.right : null))).size).toBe(1)
  })

  it('keys a study by its UID and its patient, so a differing patient splits it', () => {
    const keys = [
      file('1', { PatientID: 'P001', SOPInstanceUID: 'I1' }),
      file('2', { PatientID: 'P002', SOPInstanceUID: 'I2' }),
    ].map(keyOf)
    expect(new Set(keys.map((key) => (Either.isRight(key) ? key.right : null))).size).toBe(2)
  })

  it('leaves a file whose header does not parse out of every set', () => {
    const outcome = keyOf({
      fileName: 'junk.dcm',
      bytes: new Uint8Array([0, 1, 2]),
      lastModified: Option.none(),
    })
    expect(Either.isLeft(outcome)).toBe(true)
  })

  it('property: every file of a generated study states the same key', () => {
    fc.assert(
      fc.property(dicomStudyArb(), (fixture) => {
        const keys = picksOf(fixture).map(keyOf)
        expect(keys.every(Either.isRight)).toBe(true)
        const values = keys.map((key) => (Either.isRight(key) ? key.right : null))
        expect(new Set(values).size).toBe(1)
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('studyKey', () => {
  it('names the study UID and the patient it is filed under', () => {
    const parsed = DicomHeader.tryFromDicomFile(writeDicom(SAMPLE_TAGS))
    expect(Either.isRight(parsed)).toBe(true)
    if (!Either.isRight(parsed)) return
    expect(studyKey(parsed.right)).toContain(SAMPLE_TAGS.StudyInstanceUID ?? '')
    expect(studyKey(parsed.right)).not.toBe(parsed.right.studyInstanceUid)
  })
})
