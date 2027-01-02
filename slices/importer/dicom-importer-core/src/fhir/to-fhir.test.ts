import { type DicomHeader, PersonName } from '@wildflowerhealthio/dicom'
import { dicomHeaderArb } from '@wildflowerhealthio/dicom/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  Practitioner,
  type ImagingStudy,
  type ServiceRequest,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedRecord, DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type DicomSettings, makeDicomSettings } from '../settings.ts'
import { DICOM_PRACTITIONER_NAME_SYSTEM, DicomIdentifierSystem } from '../source-system.ts'
import {
  fhirDate,
  fhirDateTime,
  imagingStudyKeyOf,
  orderedInstances,
  patientKeyOf,
  STUDY_FILE_SET_SCOPED_KEYS,
  studyIdentifiersOf,
  studySeries,
  toFhirResources,
  type StudyInstance,
} from './to-fhir.ts'

/**
 * A fixed zone rather than `defaultDicomSettings`, whose `timeZone` is the
 * runtime's own — an assertion on a resolved instant has to name the zone it
 * was resolved against or it passes only on the machine that wrote it.
 * `America/Toronto` observes DST, so it also exercises the offset actually
 * changing across the year.
 */
const zone = DateTime.zoneUnsafeMakeNamed
const TORONTO = zone('America/Toronto')
const VANCOUVER = zone('America/Vancouver')
const SETTINGS: DicomSettings = makeDicomSettings({ timeZone: TORONTO })

const minimalHeader = (overrides: Partial<DicomHeader.Type> = {}): DicomHeader.Type => ({
  specificCharacterSetTerm: 'ISO_IR 6',
  timezoneOffsetFromUtc: undefined,
  patientName: { family: 'Doe', given: 'John', text: 'Doe John' },
  patientId: 'P001',
  issuerOfPatientId: undefined,
  issuerOfPatientIdQualifiers: undefined,
  patientBirthDate: '19800101',
  patientSex: 'M',
  studyInstanceUid: '1.2.3.4.5',
  studyDate: '20240315',
  studyTime: '143022',
  studyDescription: 'CT Chest',
  accessionNumber: 'ACC001',
  issuerOfAccessionNumber: undefined,
  referringPhysicianName: { family: 'Smith', given: 'Jane', text: 'Smith Jane' },
  requestedProcedureDescription: 'CT of Chest',
  hasRequestAttributesSequence: false,
  seriesInstanceUid: '1.2.3.4.5.1',
  seriesNumber: 1,
  seriesDescription: 'Axial',
  modality: 'CT',
  bodyPartExamined: 'CHEST',
  sopInstanceUid: '1.2.3.4.5.1.1',
  sopClassUid: '1.2.840.10008.5.1.4.1.1.2',
  instanceNumber: 1,
  rows: 512,
  columns: 512,
  numberOfFrames: undefined,
  transferSyntaxUid: '1.2.840.10008.1.2.1',
  // The Image Pixel module describes how the frames are encoded; nothing in
  // the FHIR synthesis reads it, so the minimal header leaves it absent.
  samplesPerPixel: undefined,
  photometricInterpretation: undefined,
  planarConfiguration: undefined,
  bitsAllocated: undefined,
  bitsStored: undefined,
  highBit: undefined,
  pixelRepresentation: undefined,
  rescaleIntercept: undefined,
  rescaleSlope: undefined,
  windowCenter: undefined,
  windowWidth: undefined,
  pixelData: undefined,
  manufacturer: 'GE MEDICAL SYSTEMS',
  manufacturerModelName: 'Discovery',
  institutionName: 'Test Hospital',
  fieldsWithNonAsciiText: [],
  parserWarnings: [],
  undecodableIssuers: [],
  ...overrides,
})

/**
 * One file's header as the file set the synthesis takes. Most of these cases are
 * about one header's tags, which a one-instance study states exactly as a
 * single file used to; the study-level cases below build sets of several.
 */
const oneFileStudy = (header: DicomHeader.Type): readonly StudyInstance[] => [{ header }]

describe('toFhirResources', () => {
  it('writes the same records under the same keys from the same tags (property)', () => {
    fc.assert(
      fc.property(
        dicomHeaderArb().filter((h) => Option.isSome(patientKeyOf(h))),
        (header) => {
          const run1 = Effect.runSync(toFhirResources(oneFileStudy(header), SETTINGS))
          const run2 = Effect.runSync(toFhirResources(oneFileStudy(header), SETTINGS))
          expect(run1.map(DecodedResource.firstIdentifierWireOf)).toEqual(
            run2.map(DecodedResource.firstIdentifierWireOf)
          )
          expect(run1).toEqual(run2)
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('keys two patients of one study and accession to one ImagingStudy and one ServiceRequest (property)', () => {
    fc.assert(
      fc.property(
        dicomHeaderArb().filter((h) => h.accessionNumber !== undefined),
        fc.uniqueArray(fc.stringMatching(/^[A-Z0-9]{1,16}$/), { minLength: 2, maxLength: 2 }),
        (header, [firstPatientId, secondPatientId]) => {
          const keysOf = (
            patientId: string
          ): readonly (readonly [
            string,
            Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded>,
          ])[] =>
            Effect.runSync(toFhirResources(oneFileStudy({ ...header, patientId }), SETTINGS)).map(
              (resource) =>
                [resource.resourceType, DecodedResource.firstIdentifierWireOf(resource)] as const
            )
          const [firstPatient, ...firstRest] = keysOf(firstPatientId)
          const [secondPatient, ...secondRest] = keysOf(secondPatientId)
          expect(firstPatient).not.toEqual(secondPatient)
          expect(firstRest).toEqual(secondRest)
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('emits Patient, ServiceRequest, ImagingStudy when AccessionNumber is present', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader()), SETTINGS)
    )
    const types = resources.map((r) => r.resourceType)
    expect(types).toEqual(['Patient', 'ServiceRequest', 'ImagingStudy'])
  })

  it('omits ServiceRequest when AccessionNumber is absent', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ accessionNumber: undefined })), SETTINGS)
    )
    const types = resources.map((r) => r.resourceType)
    expect(types).toEqual(['Patient', 'ImagingStudy'])
  })

  it('emits no resources when PatientID and PatientName are both absent', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        oneFileStudy(minimalHeader({ patientId: undefined, patientName: undefined })),
        SETTINGS
      )
    )
    expect(resources).toEqual([])
  })

  it('ImagingStudy has basedOn when ServiceRequest is emitted', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader()), SETTINGS)
    )
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    expect(study).toBeDefined()
    if (study?.resourceType !== 'ImagingStudy') return
    expect(study.basedOn.length).toBeGreaterThan(0)
  })

  it('ImagingStudy has no basedOn when ServiceRequest is not emitted', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ accessionNumber: undefined })), SETTINGS)
    )
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    expect(study).toBeDefined()
    if (study?.resourceType !== 'ImagingStudy') return
    expect(study.basedOn).toEqual([])
  })

  it('ImagingStudy instance has no extension', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader()), SETTINGS)
    )
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    expect(study).toBeDefined()
    if (study?.resourceType !== 'ImagingStudy') return
    const instance = study.series[0].instance[0]
    expect(instance.extension).toEqual([])
  })

  it.each([
    ['M', 'male'],
    ['F', 'female'],
    ['O', 'other'],
  ] as const)('maps gender correctly for %s', async (sex, expected) => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ patientSex: sex })), SETTINGS)
    )
    const patient = resources.find((r) => r.resourceType === 'Patient')
    if (patient?.resourceType === 'Patient') {
      expect(patient.gender).toBe(expected)
    }
  })

  it('resolves started against the settings time zone, offset and all', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        oneFileStudy(minimalHeader({ studyDate: '20240315', studyTime: '143022' })),
        SETTINGS
      )
    )
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    if (study?.resourceType === 'ImagingStudy') {
      // 14:30:22 in Toronto on Mar 15 is EDT (UTC-4), so 18:30:22Z.
      expect(study.started).toBe('2024-03-15T18:30:22.000Z')
    }
  })

  it('sets started to date-only when StudyTime is absent', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ studyTime: undefined })), SETTINGS)
    )
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    if (study?.resourceType === 'ImagingStudy') {
      expect(study.started).toBe('2024-03-15')
    }
  })

  it('ServiceRequest code comes from RequestedProcedureDescription', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        oneFileStudy(minimalHeader({ requestedProcedureDescription: 'CT of Chest with Contrast' })),
        SETTINGS
      )
    )
    const sr = resources.find((r) => r.resourceType === 'ServiceRequest')
    if (sr?.resourceType === 'ServiceRequest') {
      expect(sr.code?.text).toBe('CT of Chest with Contrast')
    }
  })

  it('ServiceRequest code falls back to StudyDescription', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        oneFileStudy(minimalHeader({ requestedProcedureDescription: undefined })),
        SETTINGS
      )
    )
    const sr = resources.find((r) => r.resourceType === 'ServiceRequest')
    if (sr?.resourceType === 'ServiceRequest') {
      expect(sr.code?.text).toBe('CT Chest')
    }
  })

  /** The `ServiceRequest` the minimal header gives with `referringPhysicianName`. */
  const requestReferredBy = async (
    referringPhysicianName: DicomHeader.Type['referringPhysicianName']
  ): Promise<ServiceRequest.Type> => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ referringPhysicianName })), SETTINGS)
    )
    const sr = resources.find((r) => r.resourceType === 'ServiceRequest')
    if (sr?.resourceType !== 'ServiceRequest') throw new Error('expected a ServiceRequest')
    return sr
  }

  it('ServiceRequest requester names the referring physician given names first', async () => {
    const sr = await requestReferredBy(PersonName.tryFromPnString('Smith^Jane'))

    expect(sr.requester).toEqual(
      Option.getOrThrow(
        Practitioner.tryReferenceFromName(DICOM_PRACTITIONER_NAME_SYSTEM, 'Jane Smith')
      )
    )
    expect(sr.requester?.identifier).toEqual(
      Option.getOrThrow(Practitioner.nameIdentifier(DICOM_PRACTITIONER_NAME_SYSTEM, 'Jane Smith'))
    )
  })

  it.each([
    { pn: 'Smith^Jane Ann', name: 'Jane Ann Smith' },
    { pn: 'Smith^Jane^Q^Dr^Jr', name: 'Jane Smith' },
    { pn: 'Smith', name: 'Smith' },
    { pn: '^Jane', name: 'Jane' },
  ])('ServiceRequest requester for the PN $pn is named $name', async ({ pn, name }) => {
    const sr = await requestReferredBy(PersonName.tryFromPnString(pn))

    expect(sr.requester).toEqual(
      Option.getOrThrow(Practitioner.tryReferenceFromName(DICOM_PRACTITIONER_NAME_SYSTEM, name))
    )
  })

  it('ServiceRequest has no requester when the PN has neither a given nor a family name', async () => {
    const sr = await requestReferredBy(PersonName.tryFromPnString('^^^Dr'))

    expect(sr.requester).toBeNull()
  })

  it('property: the requester is the name reference to the given names, then the family name', async () => {
    const word = fc.stringMatching(/^[A-Za-z]{1,8}$/)
    await fc.assert(
      fc.asyncProperty(
        word,
        fc.array(word, { minLength: 1, maxLength: 3 }),
        async (family, given) => {
          const sr = await requestReferredBy(
            PersonName.tryFromPnString(`${family}^${given.join(' ')}`)
          )
          expect(sr.requester).toEqual(
            Option.getOrThrow(
              Practitioner.tryReferenceFromName(
                DICOM_PRACTITIONER_NAME_SYSTEM,
                [...given, family].join(' ')
              )
            )
          )
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('Patient name keeps the PN text, family first', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        oneFileStudy(minimalHeader({ patientName: PersonName.tryFromPnString('Doe^John') })),
        SETTINGS
      )
    )
    const patient = resources.find((r) => r.resourceType === 'Patient')
    if (patient?.resourceType !== 'Patient') throw new Error('expected a Patient')
    expect(patient.name.map(({ text, family, given }) => ({ text, family, given }))).toEqual([
      { text: 'Doe John', family: 'Doe', given: ['John'] },
    ])
  })

  it('ServiceRequest has no requester when ReferringPhysicianName is absent', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(oneFileStudy(minimalHeader({ referringPhysicianName: undefined })), SETTINGS)
    )
    const sr = resources.find((r) => r.resourceType === 'ServiceRequest')
    if (sr?.resourceType !== 'ServiceRequest') throw new Error('expected a ServiceRequest')
    expect(sr.requester).toBeNull()
  })
})

type Synthesized = Effect.Effect.Success<ReturnType<typeof toFhirResources>>[number]

/** The resources one header synthesizes, by type. */
const resourcesOfHeader = (
  header: DicomHeader.Type
): {
  readonly patient: Extract<Synthesized, { resourceType: 'Patient' }> | undefined
  readonly serviceRequest: Extract<Synthesized, { resourceType: 'ServiceRequest' }> | undefined
  readonly imagingStudy: Extract<Synthesized, { resourceType: 'ImagingStudy' }> | undefined
} => {
  const resources = Effect.runSync(toFhirResources(oneFileStudy(header), SETTINGS))
  const ofType = <T extends Synthesized['resourceType']>(
    resourceType: T
  ): Extract<Synthesized, { resourceType: T }> | undefined =>
    resources.find(
      (resource): resource is Extract<Synthesized, { resourceType: T }> =>
        resource.resourceType === resourceType
    )
  return {
    patient: ofType('Patient'),
    serviceRequest: ofType('ServiceRequest'),
    imagingStudy: ofType('ImagingStudy'),
  }
}

/** The decoded `Identifier` a wire spells, to assert a whole synthesized one against. */
const identifierOf = Schema.decodeSync(IdentifierAndReference.IdentifierSchema)

/** The decoded `Reference` a wire spells. */
const referenceOf = Schema.decodeSync(IdentifierAndReference.ReferenceSchema)

const ISO_ISSUER = {
  localNamespaceEntityId: undefined,
  universalEntityId: '2.16.840.1.113883.3.42',
  universalEntityIdType: 'ISO',
} as const

describe('record keys', () => {
  it('keys a Patient by its Patient ID, a local issuer as its assigner', () => {
    const { patient } = resourcesOfHeader(minimalHeader({ issuerOfPatientId: 'GENERAL HOSPITAL' }))
    expect(patient?.identifier).toEqual([
      identifierOf({
        system: DicomIdentifierSystem.PatientId,
        value: 'P001',
        assigner: { display: 'GENERAL HOSPITAL' },
      }),
    ])
  })

  it('keys a Patient under the ISO OID its Issuer of Patient ID Qualifiers names', () => {
    const { patient } = resourcesOfHeader(
      minimalHeader({ issuerOfPatientId: 'GENERAL', issuerOfPatientIdQualifiers: ISO_ISSUER })
    )
    expect(patient?.identifier).toEqual([
      identifierOf({
        system: 'urn:oid:2.16.840.1.113883.3.42',
        value: 'P001',
        assigner: { display: 'GENERAL' },
      }),
    ])
  })

  it('gives a Patient with no Patient ID no key, whatever name and birth date it states', () => {
    const keyOf = (
      overrides: Partial<DicomHeader.Type>
    ): Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded> =>
      patientKeyOf(minimalHeader({ patientId: undefined, ...overrides }))
    expect(keyOf({})).toEqual(Option.none())
    expect(keyOf({ patientBirthDate: '19800230' })).toEqual(Option.none())
    expect(keyOf({ patientBirthDate: undefined })).toEqual(Option.none())
  })

  // A name identifies nobody, with a birth date or without: matching takes a
  // shared identifier as certain, so two patients of one name, or a namesake
  // born the same day, would be taken as one with nobody asked. The study's
  // Patient is still made, and its records name it by its file-set-scoped key.
  it.each([
    ['a name and a valid birth date', '19800101', '1980-01-01'],
    ['a name alone', undefined, null],
  ])(
    'writes a Patient named by %s with no identifier, its study naming it by its file-set-scoped key',
    (_, patientBirthDate, birthDate) => {
      const { patient, serviceRequest, imagingStudy } = resourcesOfHeader(
        minimalHeader({ patientId: undefined, patientBirthDate })
      )
      expect(patient?.identifier).toEqual([])
      expect(patient?.name.map(({ text }) => text)).toEqual(['Doe John'])
      expect(patient?.birthDate).toBe(birthDate)
      const byFileSetScopedKey = {
        reference: DecodedRecord.literalTo(STUDY_FILE_SET_SCOPED_KEYS.Patient),
        type: 'Patient',
        identifier: null,
        display: 'Doe John',
      }
      expect(
        [imagingStudy?.subject, serviceRequest?.subject].map((subject) => ({
          reference: subject?.reference,
          type: subject?.type,
          identifier: subject?.identifier,
          display: subject?.display,
        }))
      ).toEqual([byFileSetScopedKey, byFileSetScopedKey])
    }
  )

  it('keys a ServiceRequest by its Accession Number, typed ACSN, under the ISO OID its issuer names', () => {
    const { serviceRequest } = resourcesOfHeader(
      minimalHeader({ issuerOfAccessionNumber: ISO_ISSUER })
    )
    expect(serviceRequest?.identifier).toEqual([
      identifierOf({
        type: {
          coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' }],
        },
        system: 'urn:oid:2.16.840.1.113883.3.42',
        value: 'ACC001',
      }),
    ])
  })

  it('keys a ServiceRequest whose issuer is a local namespace alone under the fallback', () => {
    const { serviceRequest } = resourcesOfHeader(
      minimalHeader({
        issuerOfAccessionNumber: {
          localNamespaceEntityId: 'RADIOLOGY',
          universalEntityId: undefined,
          universalEntityIdType: undefined,
        },
      })
    )
    expect(serviceRequest?.identifier[0]?.system?.href).toBe(DicomIdentifierSystem.AccessionNumber)
    expect(serviceRequest?.identifier[0]?.value).toBe('ACC001')
    expect(serviceRequest?.identifier[0]?.assigner?.display).toBe('RADIOLOGY')
  })

  it('keys an ImagingStudy by its Study Instance UID and names the others by their keys, displayed', () => {
    const header = minimalHeader({ issuerOfAccessionNumber: ISO_ISSUER })
    const { imagingStudy } = resourcesOfHeader(header)
    expect(imagingStudyKeyOf(header)).toEqual({
      system: 'urn:dicom:uid',
      value: 'urn:oid:1.2.3.4.5',
    })
    expect(imagingStudy?.identifier).toEqual([
      identifierOf({ system: 'urn:dicom:uid', value: 'urn:oid:1.2.3.4.5' }),
    ])
    expect(imagingStudy?.subject).toEqual(
      referenceOf({
        type: 'Patient',
        identifier: { system: DicomIdentifierSystem.PatientId, value: 'P001' },
        display: 'Doe John',
      })
    )
    expect(imagingStudy?.basedOn).toEqual([
      referenceOf({
        type: 'ServiceRequest',
        identifier: { system: 'urn:oid:2.16.840.1.113883.3.42', value: 'ACC001' },
        display: 'CT of Chest',
      }),
    ])
  })

  it('keys one Patient for one Patient ID under two local issuers', () => {
    const keyOf = (
      issuerOfPatientId: string
    ): Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded> =>
      patientKeyOf(minimalHeader({ issuerOfPatientId }))
    expect(keyOf('NORTH')).toEqual(keyOf('SOUTH'))
  })
})

describe('reference displays', () => {
  it('displays each subject as the name the Patient record goes by', () => {
    // Act
    const { serviceRequest, imagingStudy } = resourcesOfHeader(minimalHeader())

    // Assert
    expect([serviceRequest?.subject.display, imagingStudy?.subject.display]).toEqual([
      'Doe John',
      'Doe John',
    ])
  })

  it('leaves each subject undisplayed when the file states no patient name', () => {
    // Act
    const { serviceRequest, imagingStudy } = resourcesOfHeader(
      minimalHeader({ patientName: undefined })
    )

    // Assert
    expect([serviceRequest?.subject.display, imagingStudy?.subject.display]).toEqual([null, null])
  })

  it('displays basedOn as the order’s procedure, else the study’s description, else its accession number', () => {
    // Arrange
    const headers = [
      minimalHeader(),
      minimalHeader({ requestedProcedureDescription: undefined }),
      minimalHeader({ requestedProcedureDescription: undefined, studyDescription: undefined }),
    ]

    // Act
    const displays = headers.map((header) =>
      resourcesOfHeader(header).imagingStudy?.basedOn.map(({ display }) => display)
    )

    // Assert
    expect(displays).toEqual([['CT of Chest'], ['CT Chest'], ['Accession ACC001']])
  })
})

describe('fhirDate', () => {
  it('formats YYYYMMDD as YYYY-MM-DD', () => {
    expect(fhirDate('20240315')).toBe('2024-03-15')
  })

  it('returns undefined for short strings', () => {
    expect(fhirDate('2024')).toBeUndefined()
  })

  it('returns undefined for undefined', () => {
    expect(fhirDate(undefined)).toBeUndefined()
  })

  it('returns undefined for a date the calendar does not have', () => {
    expect(fhirDate('20240230')).toBeUndefined()
  })
})

describe('fhirDateTime', () => {
  it('resolves date and time against the zone and writes the instant in UTC', () => {
    expect(fhirDateTime('20240315', '143022', TORONTO)).toBe('2024-03-15T18:30:22.000Z')
  })

  it('applies the zone in force on that date, not a fixed offset', () => {
    // Jan 15 is EST (UTC-5) in Toronto; Mar 15 is EDT (UTC-4).
    expect(fhirDateTime('20240115', '143022', TORONTO)).toBe('2024-01-15T19:30:22.000Z')
  })

  it('reads the same wall clock as a different instant in a different zone', () => {
    const toronto = fhirDateTime('20240315', '143022', TORONTO)
    const vancouver = fhirDateTime('20240315', '143022', VANCOUVER)
    expect(toronto).not.toBe(vancouver)
  })

  it('returns date-only when time is absent', () => {
    expect(fhirDateTime('20240315', undefined, TORONTO)).toBe('2024-03-15')
  })

  it('returns date-only when time is too short to name a minute', () => {
    expect(fhirDateTime('20240315', '14', TORONTO)).toBe('2024-03-15')
  })

  it('never emits a time without an offset (property)', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1900-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z') }),
        fc.constantFrom(TORONTO, VANCOUVER, zone('UTC'), zone('Australia/Eucla')),
        (date, timeZone) => {
          const iso = date.toISOString()
          const da = iso.slice(0, 10).replaceAll('-', '')
          const tm = iso.slice(11, 19).replaceAll(':', '')
          const value = fhirDateTime(da, tm, timeZone)
          expect(value).toBeDefined()
          // FHIR R4 dateTime: a time-of-day obliges a `Z` or a ±HH:MM offset.
          if (value !== undefined && value.includes('T')) {
            expect(/(Z|[+-]\d{2}:\d{2})$/.test(value)).toBe(true)
          }
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

/**
 * A study spread across files: the same study and patient in every header,
 * differing only in what a file legitimately differs in.
 */
const instanceOf = (overrides: Partial<DicomHeader.Type>): StudyInstance => ({
  header: minimalHeader(overrides),
})

describe('toFhirResources over a study of several files', () => {
  const twoSeries: readonly StudyInstance[] = [
    instanceOf({
      seriesInstanceUid: 'S2',
      seriesNumber: 2,
      sopInstanceUid: 'I3',
      instanceNumber: 1,
    }),
    instanceOf({
      seriesInstanceUid: 'S1',
      seriesNumber: 1,
      sopInstanceUid: 'I2',
      instanceNumber: 2,
    }),
    instanceOf({
      seriesInstanceUid: 'S1',
      seriesNumber: 1,
      sopInstanceUid: 'I1',
      instanceNumber: 1,
    }),
  ]

  const studyOf = async (
    instances: readonly StudyInstance[]
  ): Promise<typeof ImagingStudy.Schema.Type> => {
    const resources = await Effect.runPromise(toFhirResources(instances, SETTINGS))
    const study = resources.find((r) => r.resourceType === 'ImagingStudy')
    if (study?.resourceType !== 'ImagingStudy') throw new Error('expected one ImagingStudy')
    return study
  }

  it('yields one ImagingStudy whose counts are the real ones', async () => {
    const resources = await Effect.runPromise(toFhirResources(twoSeries, SETTINGS))
    expect(resources.filter((r) => r.resourceType === 'ImagingStudy')).toHaveLength(1)
    expect(resources.filter((r) => r.resourceType === 'Patient')).toHaveLength(1)
    const study = await studyOf(twoSeries)
    expect(study.numberOfSeries).toBe(2)
    expect(study.numberOfInstances).toBe(3)
  })

  it('groups instances by SeriesInstanceUID, ordered by number', async () => {
    const study = await studyOf(twoSeries)
    expect(study.series.map((one) => one.uid)).toEqual(['S1', 'S2'])
    expect(study.series[0].instance.map((one) => one.uid)).toEqual(['I1', 'I2'])
    expect(study.series[1].instance.map((one) => one.uid)).toEqual(['I3'])
  })

  it('carries every distinct modality of the study', async () => {
    const study = await studyOf([
      instanceOf({
        seriesInstanceUid: 'S1',
        seriesNumber: 1,
        sopInstanceUid: 'I1',
        modality: 'CT',
      }),
      instanceOf({
        seriesInstanceUid: 'S2',
        seriesNumber: 2,
        sopInstanceUid: 'I2',
        modality: 'PT',
      }),
      instanceOf({
        seriesInstanceUid: 'S3',
        seriesNumber: 3,
        sopInstanceUid: 'I3',
        modality: 'CT',
      }),
    ])
    expect(study.modality.map((one) => one.code)).toEqual(['CT', 'PT'])
  })

  it('starts at the earliest acquisition the study states', async () => {
    const study = await studyOf([
      instanceOf({
        sopInstanceUid: 'I1',
        instanceNumber: 1,
        studyDate: '20240315',
        studyTime: '143022',
      }),
      instanceOf({
        sopInstanceUid: 'I2',
        instanceNumber: 2,
        studyDate: '20240315',
        studyTime: '090000',
      }),
    ])
    // 09:00:22-less — 09:00 in Toronto on Mar 15 is EDT (UTC-4).
    expect(study.started).toBe('2024-03-15T13:00:00.000Z')
  })

  it('starts at a whole second before a fraction past it', async () => {
    const study = await studyOf([
      instanceOf({
        sopInstanceUid: 'I1',
        instanceNumber: 1,
        studyDate: '20240315',
        studyTime: '143022.5',
      }),
      instanceOf({
        sopInstanceUid: 'I2',
        instanceNumber: 2,
        studyDate: '20240315',
        studyTime: '143022',
      }),
    ])
    expect(study.started).toBe('2024-03-15T18:30:22.000Z')
  })

  it('synthesizes identical resources whatever order the files were picked in', async () => {
    const forward = await Effect.runPromise(toFhirResources(twoSeries, SETTINGS))
    const reversed = await Effect.runPromise(toFhirResources(twoSeries.toReversed(), SETTINGS))
    expect(reversed).toEqual(forward)
  })

  it('is order-independent for any shuffling of a generated study (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 1, max: 6 }), { minLength: 2, maxLength: 6 }),
        async (instanceNumbers) => {
          const instances = instanceNumbers.map((number) =>
            instanceOf({
              seriesInstanceUid: `S${number % 2}`,
              seriesNumber: number % 2,
              sopInstanceUid: `I${number}`,
              instanceNumber: number,
            })
          )
          const one = await Effect.runPromise(toFhirResources(instances, SETTINGS))
          const other = await Effect.runPromise(toFhirResources(instances.toReversed(), SETTINGS))
          expect(other).toEqual(one)
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('builds one ServiceRequest from the first accession when files disagree', async () => {
    const instances = [
      instanceOf({ sopInstanceUid: 'I1', instanceNumber: 1, accessionNumber: 'ACC-A' }),
      instanceOf({ sopInstanceUid: 'I2', instanceNumber: 2, accessionNumber: 'ACC-B' }),
    ]
    expect(
      studyIdentifiersOf(orderedInstances(instances)).accessions.map(({ key }) => key.value)
    ).toEqual(['ACC-A', 'ACC-B'])
    const resources = await Effect.runPromise(toFhirResources(instances, SETTINGS))
    const requests = resources.filter((r) => r.resourceType === 'ServiceRequest')
    expect(requests).toHaveLength(1)
    expect(requests[0].identifier.map((one) => one.value)).toEqual(['ACC-A'])
  })

  it('counts one accession number under two issuers as a disagreement', () => {
    const instances = [
      instanceOf({ sopInstanceUid: 'I1', instanceNumber: 1, accessionNumber: 'ACC-A' }),
      instanceOf({
        sopInstanceUid: 'I2',
        instanceNumber: 2,
        accessionNumber: 'ACC-A',
        issuerOfAccessionNumber: ISO_ISSUER,
      }),
    ]
    expect(
      studyIdentifiersOf(orderedInstances(instances)).accessions.map(({ key }) => key.system)
    ).toEqual([DicomIdentifierSystem.AccessionNumber, 'urn:oid:2.16.840.1.113883.3.42'])
  })

  it('emits a ServiceRequest when only a later file states the accession', async () => {
    const resources = await Effect.runPromise(
      toFhirResources(
        [
          instanceOf({ sopInstanceUid: 'I1', instanceNumber: 1, accessionNumber: undefined }),
          instanceOf({ sopInstanceUid: 'I2', instanceNumber: 2, accessionNumber: 'ACC-B' }),
        ],
        SETTINGS
      )
    )
    expect(resources.map((r) => r.resourceType)).toEqual([
      'Patient',
      'ServiceRequest',
      'ImagingStudy',
    ])
  })
})

describe('studySeries', () => {
  it('sorts a series with no SeriesNumber after every numbered one', () => {
    const ordered = studySeries([
      instanceOf({ seriesInstanceUid: 'A', seriesNumber: undefined, sopInstanceUid: 'I1' }),
      instanceOf({ seriesInstanceUid: 'B', seriesNumber: 9, sopInstanceUid: 'I2' }),
    ])
    expect(ordered.map((one) => one.uid)).toEqual(['B', 'A'])
  })

  it('keeps every instance, including two files sharing a SOPInstanceUID', () => {
    const instances = [
      instanceOf({ sopInstanceUid: 'I1', instanceNumber: 1, sopClassUid: '1.2.2' }),
      instanceOf({ sopInstanceUid: 'I1', instanceNumber: 1, sopClassUid: '1.2.1' }),
    ]
    expect(orderedInstances(instances).map((one) => one.header.sopClassUid)).toEqual([
      '1.2.1',
      '1.2.2',
    ])
  })
})
