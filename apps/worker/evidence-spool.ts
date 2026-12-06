import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { EvidenceManifest, EvidenceManifestEntry } from "../../packages/evidence/src/index.ts";
import { evidenceCrc32, evidenceZipLayout } from "../../packages/evidence/src/zip.ts";

export async function createEvidenceSpool() {
  const directory = await mkdtemp(join(tmpdir(), "avtalslank-evidence-"));
  const files: Array<{ entry: EvidenceManifestEntry; diskPath: string; crc: number }> = [];
  const text = new TextEncoder();
  async function add(path: string, bytes: Uint8Array, mediaType: string) {
    const diskPath = join(directory, String(files.length));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await writeFile(diskPath, bytes, { flag: "wx" });
    files.push({ entry: { path, sha256, bytes: bytes.byteLength, mediaType }, diskPath, crc: evidenceCrc32(bytes) });
    return sha256;
  }
  return {
    add,
    async finish(caseId: string, metadata: Record<string, string>) {
      const manifest: EvidenceManifest = {
        schema: "avtalslank.evidence-package.v1",
        signatureCaseId: caseId,
        createdAt: new Date().toISOString(),
        entries: files.map(file => file.entry).sort((a, b) => a.path.localeCompare(b.path, "en")),
        metadata,
      };
      await add("checksums.sha256", text.encode(manifest.entries.map(e => `${e.sha256}  ${e.path}`).join("\n") + "\n"), "text/plain");
      await add("manifest.json", text.encode(JSON.stringify(manifest)), "application/json");
      const { entries, trailer } = evidenceZipLayout(files.map(file => ({
        path: file.entry.path, size: file.entry.bytes, crc: file.crc, source: file,
      })));
      const archive = join(directory, "evidence.zip");
      const archiveHash = createHash("sha256");
      await pipeline(async function* () {
        for (const { header, source } of entries) {
          archiveHash.update(header);
          yield header;
          const fileHash = createHash("sha256");
          let size = 0;
          for await (const chunk of createReadStream(source.diskPath)) {
            fileHash.update(chunk);
            archiveHash.update(chunk);
            size += chunk.length;
            yield chunk;
          }
          if (size !== source.entry.bytes || fileHash.digest("hex") !== source.entry.sha256) {
            throw Error("EVIDENCE_ARCHIVE_INVALID");
          }
        }
        for (const bytes of trailer) {
          archiveHash.update(bytes);
          yield bytes;
        }
      }, createWriteStream(archive, { flags: "wx" }));
      return {
        archive: await openAsBlob(archive, { type: "application/zip" }),
        sha256: archiveHash.digest("hex"),
        manifest,
      };
    },
    close: () => rm(directory, { recursive: true, force: true }),
  };
}
