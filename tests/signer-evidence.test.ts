import {test} from 'node:test';import assert from 'node:assert/strict';import {normalizePersonalNumber,forwardedNetwork} from '../packages/signing/src/identity.ts';import {appendApprovalReceipt} from '../packages/signing/src/receipt.ts';import {PDFDocument} from 'pdf-lib';
test('personal number validates calendar and checksum without claiming identity verification',()=>{assert.equal(normalizePersonalNumber('19900101-0017'),'199001010017');for(const value of ['9001010017','199001010018','199002310017','199013010017','<script>'])assert.throws(()=>normalizePersonalNumber(value),/INVALID_SIGNER_IDENTITY/);});
test('network observations are nullable and explicitly unverified even for plausible headers',()=>{assert.deepEqual(forwardedNetwork(new Headers()),{ip:null,source:'unavailable'});assert.equal(forwardedNetwork(new Headers({'x-forwarded-for':'203.0.113.7, 10.0.0.1'})).source,'forwarded_unverified');assert.equal(forwardedNetwork(new Headers({'x-forwarded-for':'999.0.0.1'})).ip,null);});
test('receipt paginates fifty signers and supports names beyond WinAnsi',async()=>{const pdf=await PDFDocument.create();pdf.addPage();const result=await appendApprovalReceipt(await pdf.save(),{envelopeId:crypto.randomUUID(),documentId:crypto.randomUUID(),originalHash:'a'.repeat(64),snapshotHash:'b'.repeat(64),recipients:[],decisions:Array.from({length:50},(_,i)=>({recipientId:String(i),consumedAt:'2026-11-16T00:00:00Z',decision:{consentVersion:'email-approval-v1'},evidence:{name:'Åsa 李',personalNumber:'199001010017',signingHash:'c'.repeat(64),signedAt:'2026-11-16T00:00:00Z',ip:null}}))});assert.ok((await PDFDocument.load(result)).getPageCount()>5);});

test('receipt embeds and shapes Arabic names while preserving Latin names and the source digest', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { sha256Hex } = await import('../packages/crypto/src/hash.ts');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const original = await pdf.save();
  const originalHash = await sha256Hex(original);
  const names = ['Åsa Åström', 'Łukasz Żółć', 'محمد أحمد', 'ليلى مُحَمَّد', 'Åsa '.repeat(24).trim()];
  const receipt = await appendApprovalReceipt(original, {
    envelopeId: 'avtal', documentId: 'dokument', originalHash, snapshotHash: 'b'.repeat(64),
    recipients: [], decisions: names.map((name, index) => ({
      recipientId: String(index), consumedAt: '2026-12-06', decision: { consentVersion: '1' }, evidence: { name },
    })),
  });
  const task = getDocument({ data: receipt, useSystemFonts: true });
  try {
    const rendered = await task.promise;
    const pages = await Promise.all(Array.from({ length: rendered.numPages }, async (_, index) =>
      (await (await rendered.getPage(index + 1)).getTextContent()).items));
    const items = pages.flat().filter(item => 'str' in item);
    const text = items.map(item => item.str + (item.hasEOL ? ' ' : '')).join('').normalize('NFC').replace(/\s+/gu, ' ');
    for (const name of names) assert.ok(text.includes(name.normalize('NFC')), name);
    assert.deepEqual(items.filter(item => item.dir === 'rtl').map(item => item.str.normalize('NFC')),
      names.slice(2, 4).map(name => name.normalize('NFC')));
    assert.ok(text.includes(originalHash));
    assert.equal(await sha256Hex(original), originalHash);
  } finally {
    await task.destroy();
  }
});

test('minimal receipt omits email, personnummer and IP without rewriting private evidence', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const input = await PDFDocument.create(); input.addPage();
  const evidence = {name:'Anna Test',personalNumber:'199001010017',ip:'203.0.113.15',signedAt:'2026-12-07T08:00:00Z',signingHash:'a'.repeat(64)};
  const original = 'f'.repeat(64);
  const bytes = await appendApprovalReceipt(await input.save(), {
    envelopeId:'verifikat', documentId:'fullmakt', originalHash:original, snapshotHash:'b'.repeat(64), minimal:true,
    recipients:[{id:'person',email:'private@example.invalid'}],
    decisions:[{recipientId:'person',decision:{consentVersion:'1'},evidence}],
  });
  const task = getDocument({data:bytes,useSystemFonts:true});
  try {
    const pdf = await task.promise;
    const elements = (await (await pdf.getPage(2)).getTextContent()).items;
    const text = elements.flatMap(item=>'str' in item ? [item.str] : []).join(' ');
    assert.ok(text.includes('Anna Test'));
    assert.ok(text.includes(original));
    assert.ok(text.includes('2026-12-07T08:00:00Z'));
    for (const secret of [evidence.ip,evidence.personalNumber,'private@example.invalid']) assert.ok(!text.includes(secret));
    assert.equal(evidence.ip,'203.0.113.15');
  } finally { await task.destroy(); }
});
