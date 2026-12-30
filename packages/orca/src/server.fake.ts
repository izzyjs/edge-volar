// Test helper: a language server that records its PID, ignores SIGTERM and never finishes `initialize`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

async function until(done: () => boolean, what: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs

  while (!done()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`)
    }

    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export const waitDead = (pids: number[]): Promise<void> => until(() => !pids.some(alive), `${pids} to die`, 1_000)

/** `error` answers `initialize` with an error; `child` also spawns a process of its own. */
export function fakeServer(mode: 'hang' | 'error' | 'child' = 'hang') {
  const temp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-')))
  const root = temp()
  const serverDir = temp()
  const serverPath = path.join(serverDir, 'server.cjs')
  const log = path.join(serverDir, 'pids')
  fs.writeFileSync(path.join(root, 'home.edge'), '')
  fs.writeFileSync(log, '')

  fs.writeFileSync(
    serverPath,
    `const fs = require('node:fs')
    const record = (pid) => fs.appendFileSync(${JSON.stringify(log)}, pid + ' ' + process.cwd() + '\\n')
    process.on('SIGTERM', () => {})
    setInterval(() => {}, 1000)
    record(process.pid)
    if (${JSON.stringify(mode)} === 'child') {
      const args = ['-e', 'setInterval(() => {}, 1000)']
      record(require('node:child_process').spawn(process.execPath, args, { stdio: 'ignore' }).pid)
    }
    process.stdin.once('data', () => {
      if (${JSON.stringify(mode)} === 'error') {
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'nope' } })
        process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n' + body)
      }
    })`,
  )

  const entries = () =>
    fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => ({ pid: Number.parseInt(line, 10), cwd: line.slice(line.indexOf(' ') + 1) }))

  const pids = () => entries().map((entry) => entry.pid)

  return {
    root,
    serverDir,
    serverPath,
    entries,
    pids,
    async started(count: number): Promise<number[]> {
      await until(() => pids().length >= count, `${count} server(s) to start`, 5_000)

      return pids()
    },
    cleanup(): void {
      // Only PIDs this helper's own server recorded
      for (const pid of pids().filter(alive)) {
        process.kill(pid, 'SIGKILL')
      }

      fs.rmSync(root, { recursive: true, force: true })
      fs.rmSync(serverDir, { recursive: true, force: true })
    },
  }
}
