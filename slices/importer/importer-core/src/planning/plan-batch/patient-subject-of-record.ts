/**
 * The patient subject of a record of an import: what its resource says of
 * whose record it is, as planning reads it.
 *
 * @packageDocumentation
 */
import { PatientSubject } from '@wildflowerhealthio/fhir-r4/resources'

import { IncomingResource } from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'

// SKETCH (source files). This file goes, and its callers read
// `PatientSubject.of` directly. A source file with a `subject` is about that
// patient, as any document is, and one with none is about nobody. So:
// - Grade compares its patient with the patient of the server's document of
//   the same identifier, as for any record. Importing a file again for what
//   is now another patient is then asked about, where today it is not.
// - Suggest treats one that names no patient as it treats any record that
//   names none.
// `formats`' `isSourceFile` is then read by nothing in planning. It stays for
// `claimPicks` (which format a stored file picked off the server is) and the
// server list.
/**
 * The patient subject of `record`'s resource (`PatientSubject.of`), but for
 * a source file (`isSourceFile`), which planning reads as not about one
 * patient, whatever subject it carries.
 *
 * @remarks
 * A source file is the document the import makes to hold one file the
 * reviewer picked. Planning reads no patient of it for two reasons:
 * - Grade compares no patient of it. It is matched by the id derived from
 *   its bytes and name, never by a number a source could reuse for someone
 *   else, so the server document under that id holds the same file, whoever
 *   its patient is matched to.
 * - Suggest does not ask about one that names no patient. Most formats
 *   name no subject on it, and the reviewer picked the file it holds.
 */
const patientSubjectOfRecord = (record: IncomingResource.Type): PatientSubject.Type => {
  const incomingResource = IncomingResource.resourceOf(record)
  return isSourceFile(incomingResource)
    ? PatientSubject.NotAboutOnePatient()
    : PatientSubject.of(incomingResource)
}

export { patientSubjectOfRecord }
