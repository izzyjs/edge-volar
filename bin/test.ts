import { assert } from '@japa/assert'
import { processCLIArgs, configure, run } from '@japa/runner'

processCLIArgs(process.argv.slice(2))

configure({
  suites: [
    { name: 'language_core', files: ['packages/language_core/tests/**/*.spec.ts'] },
    { name: 'language_server', files: ['packages/language_server/tests/*.spec.ts'], timeout: 60_000 },
    { name: 'examples', files: ['packages/language_server/tests/examples/*.spec.ts'], timeout: 60_000 },
    { name: 'adonis', files: ['packages/adonis/tests/**/*.spec.ts'] },
    { name: 'vscode', files: ['packages/vscode/tests/**/*.spec.ts'] },
  ],
  plugins: [assert()],
})

await run()
