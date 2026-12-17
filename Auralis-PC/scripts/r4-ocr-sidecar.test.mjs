import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_OCR_IMAGE_BYTES,
  MAX_OCR_TIMEOUT_MS,
  ocrRecognizePage,
  ocrWarmup,
} from '../src/api/tauri.ts'

function withMockInvoke(handler) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const calls = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (command, args) => {
          calls.push({ command, args })
          return handler(command, args)
        },
      },
    },
  })
  return {
    calls,
    restore() {
      if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
      else delete globalThis.window
    },
  }
}

test('ocrWarmup and ocrRecognizePage forward valid bounded commands to Rust IPC', async () => {
  const mock = withMockInvoke((command, args) => {
    if (command === 'ocr_warmup') {
      return { ready: true, restartCount: 0 }
    }
    if (command === 'ocr_recognize_page') {
      return {
        protocolVersion: 1,
        ok: true,
        taskId: args.command.taskId,
        pageNumber: args.command.pageNumber,
        lines: [{ text: 'recognized', score: 0.99 }],
        timingMs: { det: 10, rec: 5, total: 15 },
      }
    }
    throw new Error(`Unexpected IPC command: ${command}`)
  })

  try {
    const warmup = await ocrWarmup()
    assert.deepEqual(warmup, { ready: true, restartCount: 0 })

    const command = {
      taskId: 'task-ocr-1',
      pageNumber: 2,
      imageBytes: [137, 80, 78, 71],
      timeoutMs: 30_000,
    }
    const result = await ocrRecognizePage(command)
    assert.equal(result.ok, true)
    assert.equal(result.taskId, 'task-ocr-1')
    assert.equal(result.pageNumber, 2)
    assert.deepEqual(mock.calls, [
      { command: 'ocr_warmup', args: {} },
      { command: 'ocr_recognize_page', args: { command } },
    ])
  } finally {
    mock.restore()
  }
})

test('ocrRecognizePage enforces taskId, pageNumber, imageBytes, and timeoutMs bounds before invoking Rust', async () => {
  const mock = withMockInvoke(() => {
    throw new Error('invoke must not be called for invalid OCR commands')
  })

  try {
    const invalidCommands = [
      { taskId: '', pageNumber: 1, imageBytes: [1], timeoutMs: 1000 },
      { taskId: '   ', pageNumber: 1, imageBytes: [1], timeoutMs: 1000 },
      { taskId: ' padded ', pageNumber: 1, imageBytes: [1], timeoutMs: 1000 },
      { taskId: 'a'.repeat(129), pageNumber: 1, imageBytes: [1], timeoutMs: 1000 },
      { taskId: 'task-1', pageNumber: 0, imageBytes: [1], timeoutMs: 1000 },
      { taskId: 'task-1', pageNumber: 1.5, imageBytes: [1], timeoutMs: 1000 },
      { taskId: 'task-1', pageNumber: 1, imageBytes: new Array(MAX_OCR_IMAGE_BYTES + 1).fill(0), timeoutMs: 1000 },
      { taskId: 'task-1', pageNumber: 1, imageBytes: [1], timeoutMs: 0 },
      { taskId: 'task-1', pageNumber: 1, imageBytes: [1], timeoutMs: 10.5 },
      { taskId: 'task-1', pageNumber: 1, imageBytes: [1], timeoutMs: MAX_OCR_TIMEOUT_MS + 1 },
    ]

    for (const command of invalidCommands) {
      assert.throws(() => ocrRecognizePage(command), /OCR_PROTOCOL_INVALID/)
    }
    assert.equal(mock.calls.length, 0)
  } finally {
    mock.restore()
  }
})
