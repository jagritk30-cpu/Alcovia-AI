import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { onTestFinished } from 'vitest'
import { createApp } from '../src/app.ts'

export function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'alcovia-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'actions.jsonl')
  const api = request(createApp(path))
  const log = () => existsSync(path) ? readFileSync(path, 'utf8') : ''
  return {
    api, path, log,
    records: () => log().split('\n').filter(Boolean).map(line => JSON.parse(line)),
    call: (tool: string, caller_id: string, role: string, args: object = {}) =>
      api.post('/tools/' + tool).send({ caller_id, role, args }),
  }
}
