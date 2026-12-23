// Cross-platform zero-dependency clipboard writer used by the Node worker.
import { spawn } from 'node:child_process'

export type ClipboardWriter = (text: string) => Promise<boolean>

let writerOverride: ClipboardWriter | null = null

export function setClipboardWriterForTest(writer: ClipboardWriter | null): void {
  writerOverride = writer
}

function tryCommand(command: string, args: string[], text: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false

    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(ok)
      }
    }

    const proc = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'] })

    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {
        // ignore
      }

      finish(false)
    }, 3_000)

    proc.on('error', () => finish(false))
    proc.on('close', (code) => finish(code === 0))

    try {
      proc.stdin.on('error', () => finish(false))
      proc.stdin.end(text, 'utf8')
    } catch {
      finish(false)
    }
  })
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (writerOverride) {
    return writerOverride(text)
  }

  if (process.platform === 'darwin') {
    return tryCommand('pbcopy', [], text)
  }

  if (process.platform === 'win32') {
    return tryCommand('clip', [], text)
  }

  // Linux / BSD: try Wayland first, then X11 tools
  const linuxCommands: [string, string[]][] = [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
  ]

  for (const [cmd, args] of linuxCommands) {
    const ok = await tryCommand(cmd, args, text)

    if (ok) {
      return true
    }
  }

  return false
}
