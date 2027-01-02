/**
 * Pure DICOM Part 10 tag reader and element-stream writer:
 * {@link DicomHeader.tryFromDicomFile} wraps `dicom-parser` into a typed
 * {@link DicomHeader.Type}; {@link Part10} reads a file's top-level
 * {@link DataElement}s as raw bytes and writes them back; the
 * {@link TransferSyntax} / {@link SopClass} / {@link PlanarConfiguration} /
 * {@link PixelRepresentation} namespaces put a human-readable name to the
 * enumerated values it carries; {@link HierarchicDesignator} is an issuer
 * sequence item as the file writes it; {@link Modality} the modality terms
 * the standard defines; and {@link SpecificCharacterSet}
 * decodes its text values under the character set the file declares.
 *
 * @packageDocumentation
 */
export * as DataElement from './data-element.ts'
export * as DicomHeader from './dicom-header.ts'
export * as HierarchicDesignator from './hierarchic-designator.ts'
export * as Modality from './modality.ts'
export * as Part10 from './part10.ts'
export * as PersonName from './person-name.ts'
export * as PixelDataDescription from './pixel-data-description.ts'
export * as PixelRepresentation from './pixel-representation.ts'
export * as PlanarConfiguration from './planar-configuration.ts'
export * as SopClass from './sop-class.ts'
export * as SpecificCharacterSet from './specific-character-set.ts'
export * as TransferSyntax from './transfer-syntax.ts'
