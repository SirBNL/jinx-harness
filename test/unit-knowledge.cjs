#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }

// Minimal D1-compatible wrapper over real node:sqlite (with native FTS5)
function makeD1(db) {
  return {
    prepare(sql) {
      const mk = (bound = []) => ({
        bind: (...args) => mk(args),
        async first() {
          const stmt = db.prepare(sql);
          return stmt.get(...bound) ?? null;
        },
        async all() {
          const stmt = db.prepare(sql);
          return { results: stmt.all(...bound) };
        },
        async run() {
          const stmt = db.prepare(sql);
          const r = stmt.run(...bound);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        }
      });
      return mk();
    }
  };
}

// Helper: build a valid real ZIP (deflated) in memory to test DOCX / XLSX / PPTX parsers authentically
function buildZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

// Helper: build a real multi-page FlateDecode PDF with a Persian ToUnicode CMap!
function buildPersianCMapPdf() {
  // Map glyph codes 0001..0006 to Persian word "سامانیک" (7 chars)
  const word = 'سامانیک';
  const bfcharLines = [...word].map((ch, idx) => {
    const src = (idx + 1).toString(16).toUpperCase().padStart(4, '0');
    const dst = ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `<${src}> <${dst}>`;
  }).join('\n');
  const cmapStream = `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${word.length} beginbfchar\n${bfcharLines}\nendbfchar`;
  const cmapComp = zlib.deflateSync(Buffer.from(cmapStream, 'latin1'));

  const page1Ops = `BT /F1 12 Tf <0001000200030004000500060007> Tj ( - Official UTM Mapping Report Page One) Tj T* (Coordinates: 35.2739 N 59.2195 E) Tj ET`;
  const page1Comp = zlib.deflateSync(Buffer.from(page1Ops, 'latin1'));

  const page2Ops = `BT /F1 12 Tf (Article 12: Cancellation penalty is 15% of contract value and refund takes 14 business days.) Tj ET`;
  const page2Comp = zlib.deflateSync(Buffer.from(page2Ops, 'latin1'));

  const parts = [
    Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Filter /FlateDecode /Length ' + cmapComp.length + ' >>\nstream\n', 'latin1'),
    cmapComp,
    Buffer.from('\nendstream\nendobj\n4 0 obj << /Filter /FlateDecode /Length ' + page1Comp.length + ' >>\nstream\n', 'latin1'),
    page1Comp,
    Buffer.from('\nendstream\nendobj\n5 0 obj << /Filter /FlateDecode /Length ' + page2Comp.length + ' >>\nstream\n', 'latin1'),
    page2Comp,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
  ];
  return new Uint8Array(Buffer.concat(parts));
}

(async () => {
  const kb = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'knowledge.js')).href);
  const { knowledgeTools } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'tools', 'knowledge.js')).href);

  test('normalizeText & extractEntities unify Persian/Arabic letters, digits, ZWNJ, and clauses', () => {
    const n = kb.normalizeText('مادّهٔ ۱۲ — قراردادِ نرم‌افزاریِ شركت كاوه (۲۵٪ جریمه تا تاریخ ۱۴۰۴/۰۵/۰۱)');
    assert.equal(n.includes('12'), true);
    assert.equal(n.includes('شرکت کاوه'), true);
    assert.equal(n.includes('25%'), true);
    assert.equal(n.includes('1404/05/01'), true);

    const ent = kb.extractEntities('ماده ۱۲: جریمه دیرکرد ۲۵% تا تاریخ 1404/05/01 معادل 50,000,000 تومان — info@smnic.ir');
    assert.match(ent, /ماده 12/);
    assert.match(ent, /25%/);
    assert.match(ent, /1404\/05\/01/);
    assert.match(ent, /info@smnic\.ir/);
  });

  test('256-dim Int8 concept vector bridges Persian <-> English synonyms cleanly', () => {
    const vFa = kb.computeConceptVector('در صورت فسخ قرارداد، جریمه و خسارت تاخیر معادل بیست درصد مبلغ کل است.');
    const vEn = kb.computeConceptVector('cancellation termination penalty damages fee');
    const vUnrelated = kb.computeConceptVector('chocolate cake recipe baking oven flour sugar');
    const simRelated = kb.cosineInt8(vFa, vEn);
    const simUnrelated = kb.cosineInt8(vFa, vUnrelated);
    assert.equal(vFa.length, 256);
    assert.equal(kb.decodeVec(kb.encodeVec(vFa)).length, 256);
    assert.ok(simRelated > 0.35, `Expected strong cross-lingual concept similarity, got ${simRelated}`);
    assert.ok(simRelated > simUnrelated + 0.25, `Expected ${simRelated} >> ${simUnrelated}`);
  });

  test('extractPdfDocument decodes FlateDecode streams, Persian ToUnicode CMap, page numbers & detects scanned PDFs', () => {
    const pdfBytes = buildPersianCMapPdf();
    const parsed = kb.parseDocumentBytes({ filename: 'samanic-contract.pdf', mime: 'application/pdf', data: pdfBytes });
    assert.equal(parsed.format, 'pdf');
    assert.equal(parsed.scanned, false);
    assert.equal(parsed.pages.length, 2);
    assert.equal(parsed.pages[0].text.includes('سامانیک'), true);
    assert.equal(parsed.pages[1].text.includes('Article 12'), true);

    const scannedPdf = new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page /Subtype /Image >> stream\nXXXX\nendstream endobj\n%%EOF', 'latin1'));
    const scannedParsed = kb.parseDocumentBytes({ filename: 'scan.pdf', mime: 'application/pdf', data: scannedPdf });
    assert.equal(scannedParsed.scanned, true);
  });

  test('parseDocumentBytes extracts real ZIP-compressed DOCX (headings + tables + pages), XLSX & PPTX', () => {
    const docxZip = buildZip({
      'word/document.xml':
        '<w:document><w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>فصل اول: شرایط قرارداد</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>پیمانکار متعهد به تحویل پروژه ظرف ۳۰ روز کاری است.</w:t></w:r></w:p>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>مرحله</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>مبلغ</w:t></w:r></w:p></w:tc></w:tr>' +
        '<w:tr><w:tc><w:p><w:r><w:t>پیش‌پرداخت</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40%</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
        '<w:p><w:r><w:br w:type="page"/><w:t>صفحه دوم: شرایط فسخ</w:t></w:r></w:p>' +
        '</w:body></w:document>'
    });
    const docx = kb.parseDocumentBytes({ filename: 'agreement.docx', data: docxZip });
    assert.equal(docx.format, 'docx');
    assert.equal(docx.pages.length, 2);
    assert.match(docx.pages[0].text, /# فصل اول: شرایط قرارداد/);
    assert.match(docx.pages[0].text, /\| پیش‌پرداخت \| 40% \|/);

    const xlsxZip = buildZip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Prices2026" sheetId="1"/></sheets></workbook>',
      'xl/sharedStrings.xml': '<sst><si><t>Service</t></si><si><t>Price</t></si><si><t>UTM Survey</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>4500000</v></c></row>' +
        '</sheetData></worksheet>'
    });
    const xlsx = kb.parseDocumentBytes({ filename: 'tariff.xlsx', data: xlsxZip });
    assert.equal(xlsx.format, 'xlsx');
    assert.equal(xlsx.pages[0].sectionPath, 'Sheet: Prices2026');
    assert.match(xlsx.pages[0].text, /\| UTM Survey \| 4500000 \|/);

    const pptxZip = buildZip({
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Q4 Architecture Roadmap</a:t></a:r></a:p><a:p><a:r><a:t>Zero-downtime SQLite WAL replication</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Budget Summary</a:t></a:r></a:p><a:p><a:r><a:t>Total Cloud Spend: $12,000</a:t></a:r></a:p></p:sld>'
    });
    const pptx = kb.parseDocumentBytes({ filename: 'deck.pptx', data: pptxZip });
    assert.equal(pptx.format, 'pptx');
    assert.equal(pptx.pages.length, 2);
    assert.match(pptx.pages[1].sectionPath, /Slide 2: Budget Summary/);
  });

  test('chunkDocument preserves hierarchical breadcrumbs and repeats CSV headers on every chunk', () => {
    const csvLines = ['id,service,city,fee'];
    for (let i = 1; i <= 80; i++) csvLines.push(`${i},UTM-Survey-${i},Torbat-Heydarieh,${i * 100000}`);
    const parsedCsv = kb.parseDocumentBytes({ filename: 'services.csv', text: csvLines.join('\n') });
    const { chunks } = kb.chunkDocument({ pages: parsedCsv.pages, title: 'Services', targetChars: 600, overlapChars: 60 });
    assert.ok(chunks.length >= 4, `Expected >=4 chunks, got ${chunks.length}`);
    for (const ch of chunks) {
      assert.ok(ch.text.startsWith('id,service,city,fee\n'), 'Every CSV chunk must preserve header row');
    }
  });

  test('SQLite FTS5 hybrid engine ingests, deduplicates, and answers exact Persian, fuzzy typo & cross-lingual queries with citations', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const env = { DB: makeD1(sqlite) };

    const contractMd = [
      '# قرارداد توسعه سامانه سامانیک',
      'این قرارداد میان شرکت فناوری سامانیک (کارفرما) و تیم مهندسی (پیمانکار) در تاریخ ۱۴۰۴/۰۲/۱۰ منعقد می‌شود.',
      '',
      '## ماده ۱: موضوع قرارداد',
      'طراحی و پیاده‌سازی سامانه نقشه‌برداری UTM، کاداستر و استعلامات ملکی شهرداری تربت حیدریه با معماری ماژولار.',
      '',
      '## ماده ۷: محرمانگی و مالکیت فکری',
      'تمامی کدهای منبع (Source Code)، پایگاه داده و مستندات فنی متعلق به کارفرما بوده و پیمانکار موظف به حفظ محرمانگی کامل به مدت ۵ سال است.',
      '',
      '## ماده ۱۲: شرایط فسخ و جریمه دیرکرد',
      'در صورت تأخیر غیرموجه بیش از ۱۵ روز کاری در تحویل نهایی، جریمه و خسارت دیرکرد معادل ۱۰٪ از مبلغ کل قرارداد (۲۵۰,۰۰۰,۰۰۰ تومان) کسر خواهد شد. هر طرف می‌تواند با اخطار کتبی ۱۴ روزه اقدام به فسخ قرارداد نماید.',
      '',
      '## ماده ۱۵: حل اختلاف و داوری',
      'کلیه اختلافات ناشی از تفسیر یا اجرای این قرارداد ابتدا از طریق مذاکره و در صورت عدم توافق از طریق داوری مرضی‌الطرفین حل‌وفصل می‌گردد.'
    ].join('\n');

    const ing1 = await kb.ingestDocument(env, {
      chatId: 1001,
      userId: 501,
      filename: 'samanic-contract.md',
      title: 'قرارداد سامانیک',
      text: contractMd,
      tags: ['قرارداد', 'حقوقی']
    });
    assert.equal(ing1.ok, true);
    assert.equal(ing1.deduped, false);
    assert.equal(ing1.fts5, true);
    assert.ok(ing1.chunkCount >= 1);
    assert.ok(ing1.outline.length >= 4);

    // SHA-256 deduplication check
    const ing2 = await kb.ingestDocument(env, {
      chatId: 1001,
      userId: 501,
      filename: 'samanic-contract.md',
      text: contractMd,
      tags: ['مهم']
    });
    assert.equal(ing2.ok, true);
    assert.equal(ing2.deduped, true);
    assert.equal(ing2.docId, ing1.docId);

    // 1. Exact Persian legal clause query
    const rClause = await kb.searchKnowledge(env, { chatId: 1001, userId: 501, query: 'ماده ۱۲ جریمه دیرکرد چقدره؟' });
    assert.equal(rClause.ok, true);
    assert.equal(rClause.engine, 'hybrid-fts5');
    assert.ok(rClause.hits.length >= 1);
    assert.match(rClause.hits[0].text, /۱۰٪|250,000,000|۲۵۰,۰۰۰,۰۰۰/);
    assert.match(rClause.hits[0].citation, /samanic-contract\.md/);

    // 2. Fuzzy typo tolerance ("سمانیک" -> "سامانیک")
    const rTypo = await kb.searchKnowledge(env, { chatId: 1001, userId: 501, query: 'سمانیک کاداستر' });
    assert.ok(rTypo.hits.length >= 1);
    assert.match(rTypo.hits[0].text, /سامانیک/);

    // 3. Cross-lingual conceptual query (English query -> Persian contract clause!)
    const rCross = await kb.searchKnowledge(env, { chatId: 1001, userId: 501, query: 'termination cancellation penalty damages' });
    assert.ok(rCross.hits.length >= 1);
    assert.match(rCross.hits[0].text, /فسخ|جریمه/);

    // 4. Outline & slice reading
    const outlineRes = await kb.readDocumentSlice(env, { chatId: 1001, userId: 501, docId: ing1.docId, mode: 'outline' });
    assert.equal(outlineRes.ok, true);
    assert.ok(outlineRes.outline.some((o) => o.title.includes('ماده ۱۲')));

    // 5. Ambient archive summary for system prompt
    const amb = await kb.buildAmbientArchiveSummary(env, { chatId: 1001, userId: 501 });
    assert.equal(amb.length, 1);
    assert.match(amb[0], /samanic-contract\.md/);

    sqlite.close();
  });

  test('multi-tenant isolation blocks User B & guest chats from User A private documents, and delete cascades cleanly', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const env = { DB: makeD1(sqlite) };

    const ing = await kb.ingestDocument(env, {
      chatId: 777,
      userId: 111,
      filename: 'secret-salary.md',
      text: 'Confidential executive compensation plan: Base salary $240,000 plus equity bonus.'
    });
    assert.equal(ing.ok, true);

    // Different chat/user MUST see zero hits and cannot read or delete
    const otherSearch = await kb.searchKnowledge(env, { chatId: 888, userId: 222, query: 'compensation salary 240000' });
    assert.equal(otherSearch.hits.length, 0);

    const otherRead = await kb.readDocumentSlice(env, { chatId: 888, userId: 222, docId: ing.docId });
    assert.equal(otherRead.ok, false);

    const otherDel = await kb.deleteDocument(env, { chatId: 888, userId: 222, docId: ing.docId });
    assert.equal(otherDel.ok, false);

    // Guest tool call must be rejected
    const searchTool = knowledgeTools.find((t) => t.meta.name === 'kb_search');
    const guestRes = await searchTool.handler({ env, chat: { id: 777, type: 'private' }, user: { id: 111 }, source: 'guest' }, { query: 'salary' });
    assert.ok(guestRes.error && /guest/i.test(guestRes.error));

    // Owner delete cascades kb_documents, kb_chunks, and kb_chunks_fts
    const del = await kb.deleteDocument(env, { chatId: 777, userId: 111, docId: ing.docId });
    assert.equal(del.ok, true);
    const leftChunks = sqlite.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get();
    const leftFts = sqlite.prepare('SELECT COUNT(*) AS n FROM kb_chunks_fts').get();
    assert.equal(leftChunks.n, 0);
    assert.equal(leftFts.n, 0);

    sqlite.close();
  });

  test('kb_ingest -> kb_list -> kb_search -> kb_read -> kb_delete tool lifecycle works end-to-end with binary PDF attachment', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const env = { DB: makeD1(sqlite) };
    const files = new Map();
    files.set('report.pdf', { name: 'report.pdf', mime: 'application/pdf', data: buildPersianCMapPdf() });
    const ctx = { env, chat: { id: 9001, type: 'private' }, user: { id: 42 }, source: 'private', files };

    const byName = new Map(knowledgeTools.map((t) => [t.meta.name, t]));

    const ing = await byName.get('kb_ingest').handler(ctx, { from_attachment: 'report.pdf', tags: ['utm', 'pdf'] });
    assert.equal(ing.ok, true);
    assert.equal(ing.pageCount, 2);

    const listed = await byName.get('kb_list').handler(ctx, {});
    assert.equal(listed.total, 1);
    assert.equal(listed.documents[0].filename, 'report.pdf');

    const hit = await byName.get('kb_search').handler(ctx, { query: 'جریمه فسخ 15%', doc_id: ing.docId });
    assert.equal(hit.ok, true);
    assert.ok(hit.hits.length >= 1);
    assert.equal(hit.hits[0].page, 2);

    const page1 = await byName.get('kb_read').handler(ctx, { doc_id: ing.docId, page: 1 });
    assert.equal(page1.ok, true);
    assert.equal(page1.slices.length >= 1, true);
    assert.match(page1.slices[0].text, /سامانیک/);

    const del = await byName.get('kb_delete').handler(ctx, { doc_id: ing.docId });
    assert.equal(del.ok, true);

    sqlite.close();
  });

  for (const t of queue) {
    try {
      await t.fn();
      passed++;
      console.log(' ✓ ' + t.name);
    } catch (e) {
      failed++;
      console.log(' ✗ ' + t.name + '\n   ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n   ') : String(e)));
    }
  }

  console.log('─'.repeat(50));
  if (failed) {
    console.log(`❌ ${passed}/${passed + failed} checks passed (${failed} failed)`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${passed}/${passed} checks passed`);
  }
})();
