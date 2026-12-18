import { execFileSync } from 'node:child_process'
// Prepares the AdonisJS examples for the editor and the tests: a .env from .env.example, an APP_KEY and the
// codegen (routes, views typings). Run after `npm install` and `npm run build`.
import fs from 'node:fs'

for (const name of ['adonis_hypermedia', 'adonis_livewire']) {
  const cwd = new URL(`../examples/${name}/`, import.meta.url)
  const env = new URL('.env', cwd)
  const ace = (...args: string[]) => execFileSync(process.execPath, ['ace', ...args], { cwd, stdio: 'inherit' })

  if (!fs.existsSync(env)) {
    fs.copyFileSync(new URL('.env.example', cwd), env)
    ace('generate:key')
  }

  ace('codegen')
}
