import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openPdfDocument } from '../src/services/documentParser/PdfTextAdapter.ts'

function buildMinimalPdf(pageStreams) {
  const objects = []
  const addObject = (body) => {
    objects.push(body)
    return objects.length
  }

  const catalogId = addObject('')
  const pagesId = addObject('')
  const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pageIds = pageStreams.map((stream) => {
    const contentId = addObject(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`)
    return addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
  })
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefOffset = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return new Uint8Array(Buffer.from(pdf, 'utf8'))
}

async function textCharCount(pdf) {
  let chars = 0
  for (let pageNumber = 1; pageNumber <= pdf.pageCount; pageNumber += 1) {
    chars += (await (await pdf.getPage(pageNumber)).getText()).length
  }
  return chars
}

test('classifies a text-layer PDF as extractable text', async () => {
  const bytes = buildMinimalPdf([
    'BT /F1 12 Tf 72 720 Td (Auralis text layer page 1) Tj ET',
    'BT /F1 12 Tf 72 720 Td (Auralis text layer page 2) Tj ET',
  ])
  const pdf = await openPdfDocument(bytes)
  try {
    assert.equal(pdf.pageCount, 2)
    assert.ok(await textCharCount(pdf) > 0)
  } finally {
    await pdf.destroy()
  }
})

test('classifies an image-only PDF without text operators as having no text layer', async () => {
  const bytes = buildMinimalPdf([
    'q 1 0 0 1 0 0 cm Q',
    'q 1 0 0 1 0 0 cm Q',
  ])
  const pdf = await openPdfDocument(bytes)
  try {
    assert.equal(pdf.pageCount, 2)
    assert.equal(await textCharCount(pdf), 0)
  } finally {
    await pdf.destroy()
  }
})
