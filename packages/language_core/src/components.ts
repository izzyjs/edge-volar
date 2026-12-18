// Component tags are discovered from disk exactly as edge.js does (loader.listComponents):
// <views>/components/**/*.edge -> tag name (camelCase per segment, "index" dropped after the first).
import fs from 'node:fs'
import path from 'node:path'

function camel(value: string) {
  return value
    .replace(/[-_\s]+(.)?/g, (_, c?: string) => (c ? c.toUpperCase() : ''))
    .replace(/^(.)/, (c) => c.toLowerCase())
}

/** Tag name ('ui.button') -> view name ('components/ui/button') for every component under viewsDir. */
export function listComponentTags(viewsDir: string): Record<string, string> {
  const root = path.join(viewsDir, 'components')
  const out: Record<string, string> = {}

  if (!fs.existsSync(root)) {
    return out
  }

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.name.endsWith('.edge')) {
        const rel = path
          .relative(root, full)
          .split(path.sep)
          .join('/')
          .replace(/\.edge$/, '')

        const tag = rel
          .split('/')
          .filter((segment, i) => i === 0 || segment !== 'index')
          .map(camel)
          .join('.')

        out[tag] = `components/${rel}`
      }
    }
  }

  walk(root)

  return out
}
