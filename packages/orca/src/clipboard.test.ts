import path from 'node:path'
import { assert, test } from 'orca/testing'
import { clipboardCommands } from './clipboard.ts'

test('clipboard tools are never resolved through PATH', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    const commands = clipboardCommands(platform)
    const { isAbsolute } = platform === 'win32' ? path.win32 : path.posix

    assert.ok(commands.length > 0)
    assert.ok(
      commands.every(([command]) => isAbsolute(command)),
      platform,
    )
  }
})
