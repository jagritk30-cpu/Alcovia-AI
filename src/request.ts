import type { RequestHandler } from 'express'
import { z } from 'zod'
import { ToolError } from './errors.ts'

export const envelope = z.strictObject({
  caller_id: z.string().regex(/^\S+$/),
  role: z.enum(['teen', 'parent', 'coach']),
  // Preserve all own keys for each tool's strict argument validation.
  args: z.custom<Record<string, unknown>>(v => v !== null && typeof v === 'object' && !Array.isArray(v)),
})

// A cross-origin HTML form can send an empty POST to /reset without a preflight.
export const checkOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.get('Origin')
  if (req.method === 'POST' && (req.get('Sec-Fetch-Site') === 'cross-site' ||
    (origin !== undefined && origin !== `${req.protocol}://${req.get('Host')}`))) {
    throw new ToolError('forbidden', 'Cross-origin requests are not allowed.')
  }
  next()
}

// JSON.parse silently keeps the last repeated key. Scan complete string tokens
// before parsing so quoted text inside a feedback value cannot act as a key.
// The envelope and its flat args have disjoint sets of field names.
export function checkJson(_req: unknown, _res: unknown, bytes: Buffer, encoding: string) {
  if (encoding !== 'utf-8') throw new Error('Expected UTF-8')
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const seen = new Set<string>()
  for (const [, quoted, colon] of raw.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?/g)) {
    if (!colon) continue
    const key: string = JSON.parse(quoted)
    if (seen.has(key)) throw new Error('Duplicate JSON key')
    seen.add(key)
  }
}
