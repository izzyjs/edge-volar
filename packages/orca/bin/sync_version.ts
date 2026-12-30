// Keeps orca-plugin.json's version equal to package.json's. `changeset version` only bumps the latter,
// and a manifest rewritten during the publish build would mark the recorded commit as `-dirty`.
import fs from 'node:fs'

const root = new URL('../', import.meta.url)
const manifestUrl = new URL('orca-plugin.json', root)
const { version } = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'))
const source = fs.readFileSync(manifestUrl, 'utf8')

// Replace only the version string: re-serialising the manifest would undo oxfmt's formatting.
const next = source.replace(/^( {2}"version": )"[^"]*"/m, `$1"${version}"`)

if (next !== source) {
  fs.writeFileSync(manifestUrl, next)
}
