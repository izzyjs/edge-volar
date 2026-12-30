// Keeps orca-plugin.json's version equal to package.json's. `changeset version` only bumps the latter,
// and a manifest rewritten during the publish build would mark the recorded commit as `-dirty`.
import fs from 'node:fs'

const root = new URL('../', import.meta.url)
const read = (file: string) => JSON.parse(fs.readFileSync(new URL(file, root), 'utf8'))

const { version } = read('package.json')
const manifest = read('orca-plugin.json')

if (manifest.version !== version) {
  manifest.version = version
  fs.writeFileSync(new URL('orca-plugin.json', root), `${JSON.stringify(manifest, null, 2)}\n`)
}
