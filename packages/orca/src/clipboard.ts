// Cross-platform zero-dependency clipboard writer used by the Node worker.
import { spawn } from 'node:child_process'
import path from 'node:path'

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

    const proc = spawn(command, args, {
      // The tools' own helpers (wl-copy runs xdg-mime) must not resolve into the workspace either
      cwd: path.dirname(command),
      env: process.platform === 'win32' ? process.env : { ...process.env, PATH: '/usr/bin:/bin' },
      stdio: ['pipe', 'ignore', 'ignore'],
    })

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

/** Absolute system paths only: a `PATH` lookup could run a binary planted in the workspace. */
export function clipboardCommands(platform: NodeJS.Platform): [string, string[]][] {
  if (platform === 'darwin') {
    return [['/usr/bin/pbcopy', []]]
  }

  if (platform === 'win32') {
    return [[path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'clip.exe'), []]]
  }

  // Linux / BSD: try Wayland first, then X11 tools
  const tools: [string, string[]][] = [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
  ]

  // shortcut: fixed system directories, add more if a distro installs these elsewhere
  const dirs = ['/usr/bin', '/usr/local/bin', '/run/current-system/sw/bin']

  return tools.flatMap(([tool, args]) => dirs.map((dir): [string, string[]] => [`${dir}/${tool}`, args]))
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (writerOverride) {
    return writerOverride(text)
  }

  for (const [command, args] of clipboardCommands(process.platform)) {
    const copied = await tryCommand(command, args, text)

    if (copied) {
      return true
    }
  }

  return false
}
