import type { SupabaseClient } from "npm:@supabase/supabase-js@2.110.7";

const signedUrlLifetimeSeconds = 60;

export async function evidenceDownloadGrant(
  db: SupabaseClient,
  file: { path: string; sha256: string },
  filename: string,
) {
  const { data, error } = await db.storage.from("al-final-documents")
    .createSignedUrl(file.path, signedUrlLifetimeSeconds, { download: filename });
  if (error || !data?.signedUrl) throw Error("FINAL_DOCUMENT_NOT_READY");
  return { url: data.signedUrl, sha256: file.sha256 };
}

export async function streamEvidenceArchive(
  db: SupabaseClient,
  file: { path: string; sha256: string },
  request: Request,
  filename: "bevisarkiv.zip" | "evidence.zip",
  fetcher: typeof fetch = globalThis.fetch,
) {
  const range = request.headers.get("Range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
    return new Response(null, { status: 416, headers: { "Cache-Control": "no-store" } });
  }
  const grant = await evidenceDownloadGrant(db, file, filename);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let incoming: Response;
  try {
    incoming = await fetcher(grant.url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.any([controller.signal, request.signal]),
      headers: range ? { Range: range } : undefined,
    });
  } finally {
    clearTimeout(timer);
  }
  if (![200, 206, 416].includes(incoming.status)) {
    await incoming.body?.cancel();
    throw Error("FINAL_DOCUMENT_NOT_READY");
  }
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "X-Content-Type-Options": "nosniff",
    "X-Content-SHA256": file.sha256,
  });
  for (const name of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
    const value = incoming.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(incoming.body, { status: incoming.status, headers });
}
