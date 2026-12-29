/**
 * The files the screen tests pick: the canonical DICOM study, the HAR the
 * FHIR pool recognizes, captures of one person off two FHIR servers, and the
 * source file wire the server list serves.
 *
 * @remarks
 * Their own module rather than inline in `importer-screen.test.tsx`: building
 * them is what pulls the file-format packages in, and the screen test sits at
 * the slice's dependency ceiling without them.
 *
 * @packageDocumentation
 */
import { writeDicom, type DicomTagMap } from '@wildflowerhealthio/dicom/test-helpers'
import { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import { emitHar, HarFromJson } from '@wildflowerhealthio/http-archive'
import { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import type { TraceBody } from '@wildflowerhealthio/web-trace-core'
import {
  CAPTURE_FLOOR,
  jsonBody,
  traceExchange,
} from '@wildflowerhealthio/web-trace-core/test-helpers'
import { Effect, Option, Schema } from 'effect'

/** The tags every file of the canonical study shares. */
const STUDY_TAGS: DicomTagMap = {
  StudyInstanceUID: '1.2.3.4.5',
  PatientID: 'P001',
  PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
  Modality: 'CT',
  SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
  AccessionNumber: 'ACC001',
}

/**
 * One `.dcm` of the canonical study, as a `File` for the OS-picker path.
 *
 * @param name - The file's name, as the picker reads it
 * @param tags - What this file states beyond {@link STUDY_TAGS}
 * @returns The written DICOM file
 */
const dicomFile = (name: string, tags: DicomTagMap): File =>
  new File(
    [
      // Re-wrapped through the ambient `Uint8Array`, the same single-realm
      // fix `RealmSafeTextEncoder` makes for jsdom's encoder.
      new Uint8Array(writeDicom({ ...STUDY_TAGS, ...tags })),
    ],
    name,
    { type: 'application/dicom' }
  )

/** One `.dcm` of the canonical study, as a pick: its name and bytes ({@link dicomFile}'s). */
const dicomPick = (name: string, tags: DicomTagMap): PickedFile.NamedBytes => ({
  fileName: name,
  bytes: new Uint8Array(writeDicom({ ...STUDY_TAGS, ...tags })),
  lastModified: Option.none(),
})

/** A stored FHIR-JSON body, as the capture side would hold it. */
const storedJson = (value: unknown): TraceBody => ({
  _tag: 'StoredBody',
  contentType: 'application/fhir+json',
  data: jsonBody(value),
  size: JSON.stringify(value).length,
  hash: 'RBNvo1WzZ4oRRq0W9+hknpT7T8If536DEMBg9hyq/4o=',
})

/** A minimal FHIR searchset wrapping the given resources. */
const searchsetOf = (...resources: readonly unknown[]): Record<string, unknown> => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource })),
})

/**
 * A FHIR server a capture is taken off: its base URL, which the identifier
 * systems of the records read off it derive from, and the id it serves its
 * Patient under.
 */
interface CapturedServer {
  readonly baseUrl: string
  readonly patientId: string
}

/** The server most captures here are taken off. */
const SERVER_A: CapturedServer = {
  baseUrl: 'https://r4.example.org/baseR4',
  patientId: 'pat-7',
}

/** Another server, serving the same person under another id. */
const SERVER_B: CapturedServer = {
  baseUrl: 'https://fhir.clinic.example/r4',
  patientId: 'tb-42',
}

/** A third server, serving the same person under yet another id. */
const SERVER_C: CapturedServer = {
  baseUrl: 'https://fhir.walk-in.example/r4',
  patientId: 'wi-9',
}

/**
 * A HAR the `fhir-r4` importer recognizes: a Patient read and an Observation
 * searchset off one server, built through `web-trace-core`'s own `emitHar` so it
 * is shaped exactly like a real capture. Previews to 1 Patient + 2 Observations.
 *
 * @param server - The server it is taken off
 * @param patient - What the Patient read answers with, beyond its type and id
 * @param observation - What each Observation carries, beyond its type, id,
 *   status and code
 */
const recognizedHar = (
  { baseUrl, patientId }: CapturedServer,
  patient: object,
  observation: object
): string =>
  Effect.runSync(
    Schema.encode(HarFromJson)(
      emitHar(
        [
          traceExchange({
            requestId: 'req-0',
            url: `${baseUrl}/Patient/${patientId}?_format=json`,
            headers: [['content-type', 'application/fhir+json']],
            body: storedJson({ resourceType: 'Patient', id: patientId, ...patient }),
            startedAtMillis: CAPTURE_FLOOR,
          }),
          traceExchange({
            requestId: 'req-1',
            url: `${baseUrl}/Observation?subject%3APatient=${patientId}&_count=250`,
            headers: [['content-type', 'application/fhir+json']],
            body: storedJson(
              searchsetOf(
                {
                  resourceType: 'Observation',
                  id: 'obs-1',
                  status: 'final',
                  code: { text: 'Weight' },
                  ...observation,
                },
                {
                  resourceType: 'Observation',
                  id: 'obs-2',
                  status: 'final',
                  code: { text: 'Height' },
                  ...observation,
                }
              )
            ),
            startedAtMillis: CAPTURE_FLOOR + 1000,
          }),
        ],
        { sessionId: 'test-session' }
      )
    )
    // `emitHar` writes `request.method: 'UNKNOWN'` (the capture side never
    // observed a verb); rewrite the wire so the FHIR pool's `verb: ['GET']`
    // matchers claim these entries, mirroring what a real capture that
    // observed the method would carry through.
  ).replaceAll('"method":"UNKNOWN"', '"method":"GET"')

/** The recognized HAR with a bare Patient and Observations whose `subject` is that Patient. */
const RECOGNIZED_HAR: string = recognizedHar(
  SERVER_A,
  {},
  { subject: { reference: 'Patient/pat-7' } }
)

/** What every capture of Tyra Banks says of her. */
const TYRA_BANKS = { name: [{ family: 'Banks', given: ['Tyra'] }], birthDate: '1990-01-02' }

/**
 * A capture of Tyra Banks, born 1990-01-02, off `server`: her Patient, with
 * whatever `patient` adds, and Observations whose `subject` is that Patient,
 * shown as her name, with whatever `observation` adds.
 */
const tyraBanksHar = (
  server: CapturedServer,
  patient: object = {},
  observation: object = {}
): string =>
  recognizedHar(
    server,
    { ...TYRA_BANKS, ...patient },
    {
      subject: { reference: `Patient/${server.patientId}`, display: 'Tyra Banks' },
      ...observation,
    }
  )

/**
 * The recognized HAR with a named, dated Patient — so its demographics derive
 * an identifier — and Observations whose `subject` is that Patient.
 */
const NAMED_PATIENT_HAR: string = tyraBanksHar(SERVER_A)

/** One source file already on the server: its minted id and the wire it is served as. */
interface StoredSourceFile {
  readonly id: string
  readonly fileName: string
  readonly wire: unknown
}

/**
 * The source file a file of this format would be stored as, minted exactly as Place mints it.
 *
 * @param format - The format's source file constants, from its registry entry
 * @param fileName - The stored file's name
 * @param text - The stored file's contents
 * @returns The source file's id and the FHIR JSON a server would serve
 *
 * @remarks
 * Minted rather than hand-built, because the point of a server-picked file is
 * that re-picking it mints *the same* sourceFile: the id is deterministic in the
 * bytes, the name and the coding system, so the row a re-decode produces is the
 * one already stored and the server diff reads it as `unchanged`.
 */
const storedSourceFile = async (
  format: PickedFile.FormatValue,
  fileName: string,
  text: string
): Promise<StoredSourceFile> => {
  const bytes = new Uint8Array(new TextEncoder().encode(text))
  const resource = await Effect.runPromise(
    Schema.encode(PickedFile.FromDocumentReference)({
      id: `0:${fileName}`,
      fileName,
      bytes,
      lastModified: Option.none(),
    }).pipe(Effect.provideService(PickedFile.Format, format))
  )
  const wire = await Effect.runPromise(Schema.encode(DocumentReference.Schema)(resource))
  return { id: resource.id, fileName, wire }
}

/**
 * The source file of {@link storedSourceFile}, as a server holds it whose
 * attachment carries no `hash`: one Choose files cannot tell from another
 * file before its bytes are read.
 */
const storedSourceFileWithNoHash = async (
  format: PickedFile.FormatValue,
  fileName: string,
  text: string
): Promise<StoredSourceFile> => {
  const stored = await storedSourceFile(format, fileName, text)
  const resource = Schema.decodeUnknownSync(DocumentReference.Schema)(stored.wire)
  const wire = await Effect.runPromise(
    Schema.encode(DocumentReference.Schema)({
      ...resource,
      content: resource.content.map((content) => ({
        ...content,
        attachment: { ...content.attachment, hash: null },
      })),
    })
  )
  return { ...stored, wire }
}

export {
  dicomFile,
  dicomPick,
  NAMED_PATIENT_HAR,
  RECOGNIZED_HAR,
  SERVER_A,
  SERVER_B,
  SERVER_C,
  storedSourceFile,
  storedSourceFileWithNoHash,
  tyraBanksHar,
}
export type { CapturedServer, DicomTagMap, StoredSourceFile }
