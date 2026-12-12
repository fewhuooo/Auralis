import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { PdfTextAdapter, openPdfDocument } from '../src/services/documentParser/PdfTextAdapter.ts'
import { parseDocument } from '../src/services/documentParser/DocumentParser.ts'
import { FileViewerParserBridge } from '../src/services/documentParser/fileViewerBridge.ts'

const root = path.resolve(import.meta.dirname, '..')

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), 'utf8'))
}

test('File Viewer and the local PDF parser resolve one exact PDF.js runtime', async () => {
  const manifest = await readJson('package.json')
  const lock = await readJson('package-lock.json')
  const renderer = lock.packages['node_modules/@file-viewer/renderer-pdf']
  const runtime = lock.packages['node_modules/pdfjs-dist']

  assert.equal(manifest.dependencies['pdfjs-dist'], '5.4.624')
  assert.equal(renderer.dependencies['pdfjs-dist'], '5.4.624')
  assert.equal(runtime.version, '5.4.624')
  assert.equal(lock.packages['node_modules/@file-viewer/renderer-pdf/node_modules/pdfjs-dist'], undefined)

  const adapter = await readFile(path.join(root, 'src/services/documentParser/PdfTextAdapter.ts'), 'utf8')
  assert.match(adapter, /import\('pdfjs-dist\/legacy\/build\/pdf\.mjs'\)/)
  assert.match(adapter, /pdf\.worker\.min\.mjs\?url/)
  assert.match(adapter, /GlobalWorkerOptions\.workerSrc\s*=\s*await resolvePdfWorkerSrc\(\)/)
  assert.doesNotMatch(adapter, /https?:\/\//)
  assert.doesNotMatch(adapter, /disableWorker/)
})

test('PdfTextAdapter.readPage releases page resources for text pages, OCR pages, and failures', async () => {
  const events = []
  const ocrBitmap = new Uint8Array([1, 2, 3])
  const pages = new Map([
    [1, {
      async getText() {
        events.push('page1:getText')
        return 'Extractable page text'
      },
      async renderBitmap() {
        events.push('page1:renderBitmap')
        return new Uint8Array([9])
      },
      cleanup() {
        events.push('page1:cleanup')
      },
    }],
    [2, {
      async getText() {
        events.push('page2:getText')
        return '   '
      },
      async renderBitmap() {
        events.push('page2:renderBitmap')
        return ocrBitmap
      },
      cleanup() {
        events.push('page2:cleanup')
      },
    }],
    [3, {
      async getText() {
        events.push('page3:getText')
        return ''
      },
      async renderBitmap() {
        events.push('page3:renderBitmap')
        throw new Error('PDF_BITMAP_RENDER_FAILED')
      },
      cleanup() {
        events.push('page3:cleanup')
      },
    }],
  ])

  const adapter = new PdfTextAdapter({
    pageCount: 3,
    async getPage(pageNumber) {
      return pages.get(pageNumber)
    },
  })

  const textPage = await adapter.readPage(1)
  assert.equal(textPage.classification, 'text')
  assert.equal(textPage.text, 'Extractable page text')

  const ocrPage = await adapter.readPage(2)
  assert.equal(ocrPage.classification, 'ocr')
  assert.deepEqual(ocrPage.bitmap, ocrBitmap)

  await assert.rejects(() => adapter.readPage(3), /PDF_BITMAP_RENDER_FAILED/)

  assert.deepEqual(events, [
    'page1:getText',
    'page1:cleanup',
    'page2:getText',
    'page2:renderBitmap',
    'page2:cleanup',
    'page3:getText',
    'page3:renderBitmap',
    'page3:cleanup',
  ])
})

function buildMinimalBlankPdfBytes() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n',
  ]
  let content = '%PDF-1.4\n'
  const offsets = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(content, 'ascii'))
    content += obj
  }
  const xrefOffset = Buffer.byteLength(content, 'ascii')
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) {
    content += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return new Uint8Array(Buffer.from(content, 'ascii'))
}

test('openPdfDocument resets canvas backing store and bridges page.cleanup on success and failure', async (t) => {
  const pdfBytes = buildMinimalBlankPdfBytes()
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const probeDoc = await pdfjs.getDocument({ data: pdfBytes.slice() }).promise
  const probePage = await probeDoc.getPage(1)
  const pageProto = Object.getPrototypeOf(probePage)
  await probeDoc.destroy()

  const cleanupSpy = t.mock.method(pageProto, 'cleanup')
  const originalDocument = globalThis.document
  const createdCanvases = []
  let shouldFailBlob = false

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas')
      const canvas = {
        width: 0,
        height: 0,
        observedRenderDimensions: null,
        getContext(kind) {
          if (kind !== '2d') return null
          return new Proxy({}, {
            get(_target, prop) {
              if (prop === 'canvas') return canvas
              if (prop === 'measureText') return () => ({ width: 0 })
              if (prop === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
              return () => undefined
            },
          })
        },
        toBlob(callback) {
          canvas.observedRenderDimensions = { width: canvas.width, height: canvas.height }
          if (shouldFailBlob) {
            callback(null)
            return
          }
          callback({
            async arrayBuffer() {
              return new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer
            },
          })
        },
      }
      createdCanvases.push(canvas)
      return canvas
    },
  }

  let doc
  try {
    doc = await openPdfDocument(pdfBytes)
    const adapter = new PdfTextAdapter(doc)

    const rendered = await adapter.readPage(1)
    assert.equal(rendered.classification, 'ocr')
    assert.deepEqual(rendered.bitmap, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    assert.equal(createdCanvases.length, 1)
    assert.deepEqual(createdCanvases[0].observedRenderDimensions, { width: 200, height: 200 })
    assert.equal(createdCanvases[0].width, 0)
    assert.equal(createdCanvases[0].height, 0)
    assert.equal(cleanupSpy.mock.callCount(), 1)

    shouldFailBlob = true
    await assert.rejects(() => adapter.readPage(1), /PDF_BITMAP_RENDER_FAILED/)
    assert.equal(createdCanvases.length, 2)
    assert.deepEqual(createdCanvases[1].observedRenderDimensions, { width: 200, height: 200 })
    assert.equal(createdCanvases[1].width, 0)
    assert.equal(createdCanvases[1].height, 0)
    assert.equal(cleanupSpy.mock.callCount(), 2)
  } finally {
    await doc?.destroy?.()
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  }
})

test('parseDocument and FileViewerParserBridge strip NUL characters from extracted text blocks', async () => {
  const blocks = []
  await parseDocument(
    {
      file: { name: 'nul-bytes.pdf', type: 'application/pdf' },
      pdf: {
        pageCount: 1,
        async getPage() {
          return {
            async getText() { return 'Hello\u0000 World\n\u0000' },
            async renderBitmap() { return new Uint8Array([1, 2, 3]) },
            cleanup() {},
          }
        },
      },
    },
    async (block) => { blocks.push(block) },
  )
  assert.deepEqual(blocks.map((block) => block.text), ['Hello World'])

  const bridge = new FileViewerParserBridge({
    value: {
      async prepare() {},
      extractChunks() {
        return [
          {
            id: 'c1',
            text: 'Part\u0000 A',
            startLine: 1,
            anchor: { id: 'a1', index: 0, line: 1, text: 'Part\u0000 A' },
          },
          {
            id: 'c2',
            text: '\u0000  \u0000',
            startLine: 2,
            anchor: { id: 'a2', index: 1, line: 2, text: '\u0000' },
          },
        ]
      },
      extractAnchors() { return [] },
      async renderPageBitmap() { throw new Error('unexpected bitmap fallback') },
      dispose() {},
    },
  })
  await bridge.prepare({ name: 'notes.docx' })
  assert.deepEqual(bridge.extractChunks().map((chunk) => chunk.text), ['Part A'])
})

test('FileViewerParserBridge.dispose() is safe before prepare and when called twice', async () => {
  const emptyBridge = new FileViewerParserBridge({ value: null })
  assert.doesNotThrow(() => emptyBridge.dispose())

  let disposeCalls = 0
  const mountedBridge = new FileViewerParserBridge({
    value: {
      async prepare() {},
      extractChunks() { return [] },
      extractAnchors() { return [] },
      async renderPageBitmap() { throw new Error('unused') },
      dispose() { disposeCalls += 1 },
    },
  })
  assert.doesNotThrow(() => mountedBridge.dispose())
  assert.doesNotThrow(() => mountedBridge.dispose())
  assert.equal(disposeCalls, 2)
})

test('parseDocument aborts promptly on options.signal with DOCUMENT_CANCELLED and forwards signal to renderPageBitmap', async () => {
  const pdfController = new AbortController()
  const pdfPagesRequested = []
  await assert.rejects(
    parseDocument(
      {
        file: { name: 'abort.pdf', type: 'application/pdf' },
        pdf: {
          pageCount: 2,
          async getPage(pageNumber) {
            pdfPagesRequested.push(pageNumber)
            return {
              async getText() { return `Page ${pageNumber}` },
              async renderBitmap() { return new Uint8Array([1]) },
              cleanup() {},
            }
          },
        },
      },
      async () => {
        pdfController.abort()
      },
      { signal: pdfController.signal },
    ),
    /DOCUMENT_CANCELLED/,
  )
  assert.deepEqual(pdfPagesRequested, [1])

  const officeController = new AbortController()
  const bitmapCalls = []
  await assert.rejects(
    parseDocument(
      {
        file: { name: 'scan.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
        ocr: {
          model: 'test-ocr',
          async recognizePage() { return { lines: ['text'], timingMs: { det: 1, rec: 1, total: 2 } } },
        },
        office: {
          pageCount: 2,
          bridge: {
            async prepare() {},
            async extractOrFallback() { return { outcome: 'bitmap-fallback', chunks: [], anchors: [] } },
            async renderPageBitmap(pageNumber, signal) {
              bitmapCalls.push({ pageNumber, signal })
              officeController.abort()
              return new Uint8Array([1, 2, 3])
            },
            dispose() {},
          },
        },
      },
      async () => {},
      { signal: officeController.signal },
    ),
    /DOCUMENT_CANCELLED/,
  )
  assert.equal(bitmapCalls.length, 1)
  assert.equal(bitmapCalls[0].pageNumber, 1)
  assert.equal(bitmapCalls[0].signal, officeController.signal)
})
