import React, {useEffect, useRef, useState} from "react";
import {createEvidenceZip} from "../../packages/evidence/src/zip";
import {parseContactCsv, inspectContactRows, contactTransferFiles, type ContactInput} from "../../packages/contacts/src/index";
import {accountApi} from "./AccountOperations";
import {displayError} from "./client";
import {bounded} from "./deadline";

type Delimiter = "," | ";";
type Mapping = {name: number; email: number; company: number};
type Receipt = {requestId: string; created: number; skipped: number; archivedSkipped: number};
type HistoryRow = {requestId: string; createdAt: string; result: Receipt};
type ImportFile = {name: string; text: string};
type Props = {orgId: string; writable: boolean; visible: ContactInput[]; onImported: () => Promise<void>};

const columns = {name: "Namnkolumn", email: "E-postkolumn", company: "Företagskolumn"} as const;
type Column = keyof typeof columns;
const labels: Record<Column, string[]> = {
  name: ["namn","name","fullständigt namn","full name"],
  email: ["e-post","email","e-postadress","e-mail","email address"],
  company: ["företag","company","företagsnamn","company name"],
};
const columnKeys = Object.keys(columns) as Column[];

function initialMapping(headers: string[]): Mapping {
  const values = headers.map(header => header.trim().toLocaleLowerCase("sv"));
  const mapping = {name: -1, email: -1, company: -1};
  const used = new Set<number>();
  for (const column of columnKeys) {
    const matches = values.flatMap((header, index) => labels[column].includes(header) ? [index] : []);
    if (matches.length === 1) {
      mapping[column] = matches[0];
      used.add(matches[0]);
    }
  }
  for (const column of ["name", "email"] as const) {
    if (mapping[column] !== -1 || values.some(header => labels[column].includes(header))) continue;
    const available = values.findIndex((header, index) => !used.has(index)
      && !columnKeys.some(other => labels[other].includes(header)));
    if (available !== -1) {
      mapping[column] = available;
      used.add(available);
    }
  }
  return mapping;
}

function readTable(text: string, preferred: Delimiter, detect: boolean) {
  function read(delimiter: Delimiter) {
    const rows = parseContactCsv(text, delimiter);
    if (rows[0].length < 2) throw Error("CSV_MAPPING");
    return {rows, delimiter};
  }
  try { return read(preferred); }
  catch (reason) {
    if (detect) {
      try { return read(preferred === ";" ? "," : ";"); }
      catch { /* Show the error for the selected delimiter. */ }
    }
    throw reason;
  }
}

function validReceipt(value: Receipt, requestId: string, expected?: number): boolean {
  return value?.requestId === requestId && [value.created,value.skipped,value.archivedSkipped]
    .every(count => Number.isSafeInteger(count) && count >= 0)
    && value.archivedSkipped <= value.skipped
    && (expected === undefined || value.created + value.skipped === expected);
}

export function ContactTransfer(props: Props) {
  return <ScopedContactTransfer key={JSON.stringify([props.orgId, props.writable])} {...props}/>;
}

function ScopedContactTransfer({orgId, writable, visible, onImported}: Props) {
  const [table, setTable] = useState<string[][]>([]);
  const [delimiter, setDelimiter] = useState<Delimiter>(";");
  const [source, setSource] = useState<ImportFile>();
  const [mapping, setMapping] = useState<Mapping>({name:-1,email:-1,company:-1});
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [importError, setImportError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [refreshError, setRefreshError] = useState(false);
  const [exportError, setExportError] = useState("");
  const [result, setResult] = useState<Receipt>();
  const [history, setHistory] = useState<HistoryRow[]>();
  const readVersion = useRef(0);
  const currentDelimiter = useRef<Delimiter>(delimiter);
  const importPending = useRef(false);
  const historyPending = useRef(0);
  const historyVersion = useRef(0);
  const refreshPending = useRef(false);
  const latestRefresh = useRef(onImported);
  latestRefresh.current = onImported;
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {active.current = false; readVersion.current++;};
  }, []);

  function newPreview() {
    setTable([]);
    setResult(undefined);
    setFileError("");
    setImportError("");
    setRefreshError(false);
    setRequestId(crypto.randomUUID());
  }

  function parse(text: string, selected: Delimiter, detect = false) {
    try {
      const parsed = readTable(text, selected, detect);
      currentDelimiter.current = parsed.delimiter;
      setDelimiter(parsed.delimiter);
      setTable(parsed.rows);
      setMapping(initialMapping(parsed.rows[0]));
    } catch (reason) {
      setFileError((reason as Error).message === "CSV_MAPPING"
        ? "CSV-filen behöver separata kolumner för namn och e-post. Kontrollera avgränsaren."
        : displayError(reason));
    }
  }

  async function readFile(file: File) {
    if (importPending.current) return;
    const attempt = ++readVersion.current;
    newPreview();
    setSource(undefined);
    setReading(false);
    if (file.size > 262144) {
      setFileError("CSV-filen får vara högst 256 KB.");
      return;
    }
    setReading(true);
    try {
      const text = new TextDecoder("utf-8", {fatal:true}).decode(await bounded(file.arrayBuffer()));
      if (attempt !== readVersion.current) return;
      setSource({name:file.name,text});
      parse(text, currentDelimiter.current, true);
    } catch (reason) {
      if (attempt === readVersion.current) setFileError((reason as Error).message === "REQUEST_TIMEOUT"
        ? displayError(reason) : "Filen måste vara en UTF-8-kodad CSV-fil.");
    } finally {
      if (attempt === readVersion.current) setReading(false);
    }
  }

  let preview: ReturnType<typeof inspectContactRows> = [];
  let mappingError = "";
  try { if (table.length) preview = inspectContactRows(table, mapping); }
  catch (reason) { mappingError = displayError(reason); }
  const invalidRows = preview.filter(row => row.errors.length).length;
  const payload = {organizationId:orgId,requestId,rows:preview.map(row => row.contact)};
  const tooLarge = new TextEncoder().encode(JSON.stringify(payload)).length > 64000;

  async function loadHistory(afterImport = false) {
    if (historyPending.current && !afterImport) return;
    const version = ++historyVersion.current;
    historyPending.current = version;
    const current = () => active.current && historyPending.current === version;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const rows = await accountApi("/v1/contacts/imports", orgId);
      if (!Array.isArray(rows) || rows.some(row => typeof row?.requestId !== "string"
        || !Number.isFinite(Date.parse(row.createdAt)) || !validReceipt(row.result, row.requestId))) throw Error("INVALID_RESPONSE");
      if (current()) setHistory(rows);
    } catch (reason) {
      if (current()) setHistoryError("Historiken kunde inte hämtas. " + displayError(reason));
    } finally {
      if (current()) {
        historyPending.current = 0;
        setHistoryLoading(false);
      }
    }
  }

  async function reloadContacts() {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshing(true);
    try {
      await latestRefresh.current();
      if (active.current) setRefreshError(false);
    } catch {
      if (active.current) setRefreshError(true);
    } finally {
      refreshPending.current = false;
      if (active.current) setRefreshing(false);
    }
  }

  async function confirmImport() {
    if (!writable || importPending.current || reading || !preview.length || invalidRows || mappingError || tooLarge || result) return;
    importPending.current = true;
    setImporting(true);
    setImportError("");
    try {
      const data = await accountApi("/v1/contacts/imports", orgId, payload);
      if (!validReceipt(data, requestId, preview.length)) throw Error("INVALID_RESPONSE");
      if (!active.current) return;
      setResult(data);
      await Promise.all([reloadContacts(), loadHistory(true)]);
    } catch (reason) {
      if (active.current) setImportError(displayError(reason));
    } finally {
      importPending.current = false;
      if (active.current) setImporting(false);
    }
  }

  function exportContacts() {
    setExportError("");
    try {
      const parts = contactTransferFiles(visible);
      const zip = parts.length > 1;
      const bytes = zip ? createEvidenceZip(parts.map((part,index) => ({
        path: "kontakter-" + (index + 1) + ".csv", bytes: new TextEncoder().encode(part),
      }))).slice().buffer : parts[0];
      const url = URL.createObjectURL(new Blob([bytes], {type:zip?"application/zip":"text/csv;charset=utf-8"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = zip ? "avtalslank-kontakter.zip" : "avtalslank-kontakter.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setExportError("Exporten kunde inte hämtas. " + displayError(reason)); }
  }

  return <section className="contact-transfer">
    <h3>Import och export</h3>
    <p>CSV med högst 200 kontakter per import. Befintliga e-postadresser, även arkiverade, lämnas oförändrade. Ingen inbjudan eller e-post skickas. Större exporter delas upp i CSV-filer i ett ZIP-arkiv.</p>
    <button type="button" className="secondary" disabled={!visible.length} onClick={exportContacts}>Exportera visade kontakter ({visible.length})</button>
    <p className="muted">Exporten omfattar de kontakter som visas i listan.</p>
    {exportError && <p role="alert">{exportError}</p>}
    {writable && <>
      <label>CSV-fil<input aria-label="CSV-fil med kontakter" type="file" accept=".csv,text/csv" disabled={importing} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void readFile(file);
      }}/></label>
      {reading && <p aria-live="polite">Läser in CSV-filen…</p>}
      {source && <p>Vald fil {source.name}</p>}
      <label>Avgränsare<select aria-label="CSV-avgränsare" disabled={importing || Boolean(result)} value={delimiter} onChange={event => {
        const selected = event.target.value as Delimiter;
        currentDelimiter.current = selected;
        setDelimiter(selected);
        if (source) {newPreview(); parse(source.text, selected);}
      }}><option value=";">Semikolon</option><option value=",">Komma</option></select></label>
      {fileError && <p role="alert">{fileError}</p>}
      {table.length > 0 && <>
        <div className="two-columns">{columnKeys.map(column => <label key={column}>{columns[column]}
          <select aria-label={columns[column]} disabled={importing || Boolean(result)} value={mapping[column]} onChange={event => {
            if (importPending.current) return;
            const index = Number(event.target.value);
            setMapping(current => ({...current,[column]:index}));
            setImportError("");
            setRequestId(crypto.randomUUID());
          }}>
            <option value={-1}>{column === "company" ? "Ingen företagskolumn" : "Välj kolumn"}</option>
            {table[0].map((header,index) => <option key={index} value={index}>{index+1}. {header || "(utan rubrik)"}</option>)}
          </select>
        </label>)}</div>
        {mappingError && <p role="alert">{mappingError}</p>}
        {tooLarge && <p role="alert">Importen är för stor för ett anrop. Dela upp den i mindre filer.</p>}
        {preview.length > 0 && <>
          <h4>Förhandsgranskning – {preview.length} kontakter</h4>
          {invalidRows > 0 && <p aria-live="polite">{invalidRows} av {preview.length} kontakter har fel att rätta.</p>}
          <p className="muted">Förhandsgranskningstabellen kan rullas i sidled.</p>
          <div className="table-wrap" role="region" aria-label="Förhandsgranskning av kontaktimport" tabIndex={0}>
            <table><thead><tr><th>CSV-post</th><th>Namn</th><th>E-post</th><th>Företag</th><th>Kontroll</th></tr></thead>
              <tbody>{preview.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.contact.name}</td>
                <td>{row.contact.email}</td><td>{row.contact.company}</td><td>{row.errors.join(" ") || "OK"}</td></tr>)}</tbody>
            </table>
          </div>
          <p>Ingen kontakt sparas förrän du bekräftar importen. Alla fel behöver rättas först.</p>
          <small>Importreferens {requestId}. Om svaret avbryts kan du försöka igen med samma förhandsgranskning.</small>
        </>}
        <button type="button" className="primary" disabled={importing || !preview.length || Boolean(invalidRows || mappingError || tooLarge || result)} onClick={() => void confirmImport()}>
          Bekräfta kontaktimport
        </button>
      </>}
      {importing && !result && <p aria-live="polite">Sparar kontaktimporten…</p>}
      {importError && <p role="alert">{importError}</p>}
      {result && <p role="status">Import klar: {result.created} nya, {result.skipped} befintliga hoppades över ({result.archivedSkipped} arkiverade).</p>}
      {refreshError && <>
        <p role="status">Importen sparades. Kontaktlistan kunde inte uppdateras.</p>
        <button type="button" className="secondary" disabled={refreshing} onClick={() => void reloadContacts()}>Uppdatera kontakterna efter import</button>
      </>}
    </>}
    <button type="button" className="secondary" disabled={historyLoading} onClick={() => void loadHistory()}>Hämta importhistorik</button>
    {historyLoading && <p aria-live="polite">Hämtar importhistorik…</p>}
    {historyError && <p role="alert">{historyError}</p>}
    {history?.length === 0 && !historyError && <p>Ingen kontaktimport finns i historiken.</p>}
    {history?.map(row => <p key={row.requestId}>{new Date(row.createdAt).toLocaleString("sv-SE", {timeZone:"Europe/Stockholm"})} · {row.result.created} nya, {row.result.skipped} överhoppade<small>Referens {row.requestId}</small></p>)}
  </section>;
}
