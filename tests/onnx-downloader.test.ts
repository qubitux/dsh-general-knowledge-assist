import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  OnnxDownloadError,
  OnnxModelDownloader,
  downloadFileResumable,
  getFileDownloadState,
  getMetaFilePath,
  getPartFilePath,
  type DownloadProgress,
} from '../utils/index.ts'

/** Helper to compute SHA-256 hex digest of an in-memory Buffer. */
function sha256Of(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

/** Start a local HTTP mock server and return its base URL and close handle. */
async function startMockServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly baseUrl: string; readonly close: () => Promise<void> }> {
  const server = createServer(handler)
  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()))
      })
    },
  }
}

describe('onnx-downloader', () => {
  const tempDirs: string[] = []
  const servers: Array<() => Promise<void>> = []

  afterEach(async () => {
    while (servers.length > 0) {
      const close = servers.pop()
      await close?.()
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) {
        await rm(dir, { recursive: true, force: true })
      }
    }
  })

  async function createTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'onnx-downloader-test-'))
    tempDirs.push(dir)
    return dir
  }

  it('downloads a file cleanly with SHA-256 verification and progress updates', async () => {
    const payload = randomBytes(128 * 1024)
    const digest = sha256Of(payload)

    const server = await startMockServer((_req, res) => {
      res.writeHead(200, {
        'Content-Length': String(payload.length),
        ETag: '"v1"',
        'Accept-Ranges': 'bytes',
      })
      res.end(payload)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'model_quantized.onnx')
    const progressEvents: DownloadProgress[] = []

    const result = await downloadFileResumable({
      url: `${server.baseUrl}/model_quantized.onnx`,
      destPath,
      sha256: digest,
      progressIntervalMs: 0,
      onProgress: (p) => progressEvents.push(p),
    })

    expect(result.skipped).toBe(false)
    expect(result.resumed).toBe(false)
    expect(result.totalBytes).toBe(payload.length)
    expect(result.sha256).toBe(digest)

    const written = await readFile(destPath)
    expect(written.equals(payload)).toBe(true)
    expect(progressEvents.length).toBeGreaterThan(0)
    expect(progressEvents.at(-1)?.percent).toBe(100)

    const state = await getFileDownloadState(destPath)
    expect(state.completed).toBe(true)
    expect(state.partialBytes).toBe(0)
  })

  it('resumes from an interrupted .part file using HTTP Range 206 after simulated power loss', async () => {
    const payload = randomBytes(256 * 1024)
    const digest = sha256Of(payload)
    const cutPoint = 100 * 1024
    const receivedRanges: Array<string | undefined> = []

    const server = await startMockServer((req, res) => {
      const rangeHeader = req.headers.range
      receivedRanges.push(rangeHeader)

      if (rangeHeader) {
        const match = /^bytes=(\d+)-$/.exec(rangeHeader)
        const start = match ? Number.parseInt(match[1], 10) : 0
        const slice = payload.subarray(start)
        res.writeHead(206, {
          'Content-Length': String(slice.length),
          'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
          ETag: '"model-etag-1"',
        })
        res.end(slice)
        return
      }

      // First request simulates sudden mid-stream drop / power cut after flushing partial data.
      res.writeHead(200, {
        'Content-Length': String(payload.length),
        ETag: '"model-etag-1"',
      })
      res.write(payload.subarray(0, cutPoint), () => {
        setTimeout(() => res.socket?.destroy(), 10)
      })
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'bge-small.onnx')

    // First attempt with maxRetries: 0 fails mid-way, leaving `.part` on disk.
    await expect(
      downloadFileResumable({
        url: `${server.baseUrl}/bge-small.onnx`,
        destPath,
        sha256: digest,
        maxRetries: 0,
      }),
    ).rejects.toThrow(OnnxDownloadError)

    const midState = await getFileDownloadState(destPath)
    expect(midState.completed).toBe(false)
    expect(midState.partialBytes).toBeGreaterThan(0)
    expect(midState.partialBytes).toBeLessThan(payload.length)

    // Second invocation resumes seamlessly from the on-disk `.part` byte offset.
    const resumedResult = await downloadFileResumable({
      url: `${server.baseUrl}/bge-small.onnx`,
      destPath,
      sha256: digest,
      maxRetries: 0,
    })

    expect(resumedResult.resumed).toBe(true)
    expect(resumedResult.totalBytes).toBe(payload.length)
    expect(resumedResult.sha256).toBe(digest)
    expect(receivedRanges[1]).toBe(`bytes=${midState.partialBytes}-`)

    const written = await readFile(destPath)
    expect(written.equals(payload)).toBe(true)
  })

  it('automatically retries and resumes within a single downloadFileResumable call', async () => {
    const payload = randomBytes(160 * 1024)
    const digest = sha256Of(payload)
    let callCount = 0

    const server = await startMockServer((req, res) => {
      callCount++
      const rangeHeader = req.headers.range
      const start = rangeHeader ? Number.parseInt(rangeHeader.replace('bytes=', '').replace('-', ''), 10) : 0

      if (callCount === 1) {
        res.writeHead(200, {
          'Content-Length': String(payload.length),
          ETag: '"auto-retry-v1"',
        })
        res.write(payload.subarray(0, 64 * 1024), () => {
          setTimeout(() => res.socket?.destroy(), 10)
        })
        return
      }

      const slice = payload.subarray(start)
      res.writeHead(206, {
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
        ETag: '"auto-retry-v1"',
      })
      res.end(slice)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'auto-resume.onnx')

    const result = await downloadFileResumable({
      url: `${server.baseUrl}/auto-resume.onnx`,
      destPath,
      sha256: digest,
      maxRetries: 2,
      retryBaseDelayMs: 10,
    })

    expect(callCount).toBe(2)
    expect(result.resumed).toBe(true)
    expect((await readFile(destPath)).equals(payload)).toBe(true)
  })

  it('falls back cleanly to full download when server returns 200 OK (ETag changed via If-Range)', async () => {
    const oldPart = Buffer.from('stale-partial-content')
    const freshPayload = randomBytes(64 * 1024)
    let seenIfRange: string | undefined

    const server = await startMockServer((req, res) => {
      seenIfRange = req.headers['if-range']
      // Simulate server detecting If-Range mismatch and sending full 200 OK.
      res.writeHead(200, {
        'Content-Length': String(freshPayload.length),
        ETag: '"v2-new"',
      })
      res.end(freshPayload)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'updated.onnx')
    const url = `${server.baseUrl}/updated.onnx`

    await writeFile(getPartFilePath(destPath), oldPart)
    await writeFile(
      getMetaFilePath(destPath),
      JSON.stringify({
        url,
        etag: '"v1-old"',
        totalBytes: 99999,
        updatedAt: new Date().toISOString(),
      }),
    )

    const result = await downloadFileResumable({
      url,
      destPath,
      sha256: sha256Of(freshPayload),
    })

    expect(seenIfRange).toBe('"v1-old"')
    expect(result.resumed).toBe(false)
    expect((await readFile(destPath)).equals(freshPayload)).toBe(true)
  })

  it('handles HTTP 416 when .part already contains the complete file', async () => {
    const payload = randomBytes(32 * 1024)
    const digest = sha256Of(payload)

    const server = await startMockServer((_req, res) => {
      res.writeHead(416, {
        'Content-Range': `bytes */${payload.length}`,
      })
      res.end()
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'already-complete.onnx')
    const url = `${server.baseUrl}/already-complete.onnx`

    await writeFile(getPartFilePath(destPath), payload)
    await writeFile(
      getMetaFilePath(destPath),
      JSON.stringify({
        url,
        totalBytes: payload.length,
        updatedAt: new Date().toISOString(),
      }),
    )

    const result = await downloadFileResumable({
      url,
      destPath,
      sha256: digest,
    })

    expect(result.resumed).toBe(true)
    expect(result.totalBytes).toBe(payload.length)
    expect((await readFile(destPath)).equals(payload)).toBe(true)
  })

  it('cleans up corrupt .part file and throws ONNX_DOWNLOAD_CHECKSUM_MISMATCH on bad SHA-256', async () => {
    const payload = Buffer.from('corrupt-onnx-bytes')
    const server = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Length': String(payload.length) })
      res.end(payload)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'corrupt.onnx')

    await expect(
      downloadFileResumable({
        url: `${server.baseUrl}/corrupt.onnx`,
        destPath,
        sha256: '0'.repeat(64),
        maxRetries: 2,
      }),
    ).rejects.toMatchObject({
      code: 'ONNX_DOWNLOAD_CHECKSUM_MISMATCH',
    })

    const state = await getFileDownloadState(destPath)
    expect(state.completed).toBe(false)
    expect(state.partialBytes).toBe(0)
  })

  it('skips download when valid destination already exists and overwrite is false', async () => {
    const payload = Buffer.from('existing-valid-model')
    let hitCount = 0

    const server = await startMockServer((_req, res) => {
      hitCount++
      res.writeHead(200, { 'Content-Length': String(payload.length) })
      res.end(payload)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const destPath = join(dir, 'cached.onnx')
    await writeFile(destPath, payload)

    const result = await downloadFileResumable({
      url: `${server.baseUrl}/cached.onnx`,
      destPath,
      sha256: sha256Of(payload),
    })

    expect(result.skipped).toBe(true)
    expect(hitCount).toBe(0)
  })

  it('downloads a multi-file ONNX model bundle via OnnxModelDownloader', async () => {
    const files: Record<string, Buffer> = {
      'onnx/model_quantized.onnx': randomBytes(48 * 1024),
      'tokenizer.json': Buffer.from(JSON.stringify({ version: '1.0' })),
      'config.json': Buffer.from(JSON.stringify({ hidden_size: 384 })),
    }

    const server = await startMockServer((req, res) => {
      const key = (req.url ?? '').replace(/^\/+/, '')
      const content = files[key]
      if (!content) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      res.writeHead(200, { 'Content-Length': String(content.length) })
      res.end(content)
    })
    servers.push(server.close)

    const dir = await createTempDir()
    const downloader = new OnnxModelDownloader({ maxRetries: 1, retryBaseDelayMs: 10 })

    const bundleResult = await downloader.downloadModel({
      targetDir: dir,
      baseUrl: server.baseUrl,
      concurrency: 2,
      files: [
        { relativePath: 'onnx/model_quantized.onnx', sha256: sha256Of(files['onnx/model_quantized.onnx']) },
        { relativePath: 'tokenizer.json', sha256: sha256Of(files['tokenizer.json']) },
        { relativePath: 'config.json', sha256: sha256Of(files['config.json']) },
      ],
    })

    expect(bundleResult.files).toHaveLength(3)
    for (const [relPath, expected] of Object.entries(files)) {
      const actual = await readFile(join(dir, relPath))
      expect(actual.equals(expected)).toBe(true)
    }
  })
})
