const cleanStem = (name: string) => name.normalize("NFKC").replace(/\.pdf$/i, "")
    .replace(/[^\p{L}\p{N}._ -]/gu, "_").trim().slice(0, 100) || "avtal";

export function signedDocumentName(
  documentId: string,
  documents: ReadonlyArray<{ id: string; name: string }>,
): string {
  const safeId = documentId.replace(/[^a-z0-9-]/gi, "").slice(0, 36);
  const document = documents.find(item => item.id === documentId);
  if (!document) return `signerat-avtal-${safeId || "dokument"}.pdf`;
  const stem = cleanStem(document.name);
  const repeated = documents.filter(item => cleanStem(item.name).toLowerCase() === stem.toLowerCase()).length > 1;
  return `${stem}-signerat${repeated ? "-" + safeId : ""}.pdf`;
}

export function evidencePackageName(title: string, envelopeId: string): string {
  const reference = envelopeId.replace(/[^a-z0-9]/gi, "").slice(0, 12) || "avtal";
  return `${cleanStem(title)}-bevispaket-${reference}.zip`;
}

export function pdfAttachment(filename: string): string {
  const ascii = filename.replace(/[^a-z0-9._ -]/gi, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, character => "%" + character.charCodeAt(0).toString(16))}`;
}
