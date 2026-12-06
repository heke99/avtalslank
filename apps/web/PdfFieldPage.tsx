import React, { useEffect, useRef, useState } from "react";
import type { PageViewport, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { bounded } from "./session";
import { supabase } from "./client";
import { fieldPdfRectangle, visibleFieldBounds, type NormalizedBox as Box } from "../../packages/signing/src/field-layout";

export type PageGeometry = { viewport: PageViewport } & Box;

function viewportBox(field: Box, geometry: PageGeometry) {
  const { viewport } = geometry;
  const box = fieldPdfRectangle(field, geometry);
  const [x1, y1] = viewport.convertToViewportPoint(box.x, box.y);
  const [x2, y2] = viewport.convertToViewportPoint(box.x + box.width, box.y + box.height);
  return {
    x: Math.min(x1, x2) / viewport.width,
    y: Math.min(y1, y2) / viewport.height,
    width: Math.abs(x1 - x2) / viewport.width,
    height: Math.abs(y1 - y2) / viewport.height,
  };
}

export function fieldOverlay(field: Box, geometry: PageGeometry) {
  const box = viewportBox(field, geometry);
  return { left: box.x * 100 + "%", top: box.y * 100 + "%", width: box.width * 100 + "%", height: box.height * 100 + "%" };
}

export function fieldPosition(field: Box, geometry: PageGeometry, x: number, y: number) {
  const { viewport, width, height } = geometry;
  const overlay = viewportBox(field, geometry);
  const [x1, y1] = viewport.convertToPdfPoint(x * viewport.width, y * viewport.height);
  const [x2, y2] = viewport.convertToPdfPoint((x + overlay.width) * viewport.width, (y + overlay.height) * viewport.height);
  const [left, bottom, right, top] = viewport.viewBox;
  const bounds = visibleFieldBounds(geometry, { x: left, y: bottom, width: right - left, height: top - bottom });
  const clamp = (value: number, start: number, end: number) => {
    const min = Math.ceil(start * 10000 - 1e-8) / 10000;
    const max = Math.floor(end * 10000 + 1e-8) / 10000;
    return Math.max(min, Math.min(max, Math.round(value * 10000) / 10000));
  };
  return {
    x: clamp((Math.min(x1, x2) - geometry.x) / width, bounds.x, bounds.x + bounds.width - field.width),
    y: clamp(1 - (Math.max(y1, y2) - geometry.y) / height, bounds.y, bounds.y + bounds.height - field.height),
  };
}

type PdfPreview = {
  pdf: Awaited<PDFDocumentLoadingTask["promise"]>;
  sizes: Box[];
};

function startPdfPreview(path?: string, source?: Blob) {
  let active = true;
  let task: PDFDocumentLoadingTask | undefined;
  async function load(): Promise<PdfPreview> {
    let data = source;
    if (!data) {
      if (!path) throw Error("DOCUMENT_REQUIRED");
      const result = await bounded(supabase.storage.from("al-documents").download(path));
      if (result.error) throw result.error;
      data = result.data;
    }
    const [pdfjs, { PDFDocument }, bytes] = await Promise.all([
      import("pdfjs-dist"), import("pdf-lib"), data.arrayBuffer(),
    ]);
    const original = await PDFDocument.load(bytes);
    if (!active) throw Error("PREVIEW_CLOSED");
    const assets = "/assets/pdfjs-" + pdfjs.version + "/";
    pdfjs.GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
    task = pdfjs.getDocument({
      data: bytes, cMapUrl: assets + "cmaps/", standardFontDataUrl: assets + "standard_fonts/",
      wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/",
    });
    const pdf = await task.promise;
    return { pdf, sizes: original.getPages().map(item => item.getMediaBox()) };
  }
  return {
    result: load(),
    close() {
      active = false;
      void task?.destroy().catch(() => {});
    },
  };
}

export function createPdfPreviewCache() {
  let current: { path: string; preview: ReturnType<typeof startPdfPreview> } | undefined;
  function clear() {
    current?.preview.close();
    current = undefined;
  }
  return {
    clear,
    open(path: string) {
      if (current?.path === path) return current.preview;
      clear();
      const entry = { path, preview: startPdfPreview(path) };
      current = entry;
      void entry.preview.result.catch(() => { if (current === entry) clear(); });
      return entry.preview;
    },
  };
}

export function PdfFieldPage({ path, source, page, onRendered, cache }: {
  path?: string;
  source?: Blob;
  page: number;
  onRendered: (geometry: PageGeometry | undefined) => void;
  cache?: ReturnType<typeof createPdfPreviewCache>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [preview, setPreview] = useState<PdfPreview>();
  const [loadError, setLoadError] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [renderedPage, setRenderedPage] = useState<number>();
  useEffect(() => {
    let active = true;
    const shared = cache && path && !source ? cache : undefined;
    onRendered(undefined);
    setLoadError(false);
    setPreview(undefined);
    const loading = shared && path ? shared.open(path) : startPdfPreview(path, source);
    void loading.result.then(result => {
      if (active) setPreview(result);
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => {
      active = false;
      if (!shared) loading.close();
    };
  }, [path, source, attempt, onRendered, cache]);
  useEffect(() => {
    let active = true;
    let render: RenderTask | undefined;
    setRenderedPage(undefined);
    setRenderError(false);
    if (!preview || !canvas.current) return;
    const target = canvas.current;
    async function draw() {
      if (!preview) return;
      const source = await preview.pdf.getPage(page + 1);
      if (!active) return;
      const base = source.getViewport({ scale: 1 });
      const viewport = source.getViewport({ scale: 1400 / Math.max(base.width, base.height) });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = source.render({ canvas: target, viewport });
      await render.promise;
      if (active) {
        onRendered({ viewport, ...preview.sizes[page] });
        setRenderedPage(page);
      }
    }
    void draw().catch(() => { if (active) setRenderError(true); });
    return () => { active = false; render?.cancel(); };
  }, [preview, page, onRendered]);
  return <>
    <canvas key={page} ref={canvas} hidden={renderedPage !== page} aria-label={"PDF-sida " + (page + 1)} />
    {renderedPage !== page && !loadError && !renderError && <p className="pdf-field-error" role="status">Visar PDF-sidan…</p>}
    {(loadError || renderError) && <div className="pdf-field-error" role="alert">
      <p>PDF-sidan kunde inte visas.</p>
      <button className="secondary" type="button" onClick={() => { if (renderError) cache?.clear(); setAttempt(n => n + 1); }}>Försök öppna PDF igen</button>
    </div>}
  </>;
}
