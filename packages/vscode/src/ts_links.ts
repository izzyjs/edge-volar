// Pure helpers to find clickable Edge template links in .ts / .js files:
//   view.render('pages/home') / edge.renderSync('emails.welcome') -> resources/views/pages/home.edge
//   router.livewire('/login', 'auth.login')                       -> resources/views/livewire/auth/login.edge
import fs from 'node:fs'
import path from 'node:path'

export interface TemplateLinkMatch {
  /** Start offset of the view name (inside quotes). */
  start: number
  /** End offset of the view name (inside quotes). */
  end: number
  /** Resolved absolute path to the .edge file on disk. */
  target: string
}

const RENDER_PATTERN = /\b(?:view|edge)\.render(?:Sync)?\(\s*(['"])([^'"\n]+)\1/g
const LIVEWIRE_ROUTE_PATTERN = /\.livewire\(\s*(['"])[^'"\n]+\1\s*,\s*(['"])([^'"\n]+)\2/g

/** Finds the nearest project root (folder containing tsconfig.json or package.json) for a file. */
export function findProjectRoot(filePath: string): string | undefined {
  for (let dir = path.dirname(filePath); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'tsconfig.json')) || fs.existsSync(path.join(dir, 'package.json'))) {
      return dir
    }

    if (path.dirname(dir) === dir) {
      return undefined
    }
  }
}

/** View directories to search for a project: configured views from edge-lsp.config.json plus common defaults. */
export function viewRootsFor(projectRoot: string): string[] {
  const dirs: string[] = []
  const configPath = path.join(projectRoot, 'edge-lsp.config.json')

  if (fs.existsSync(configPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { views?: unknown }

      if (Array.isArray(cfg.views)) {
        for (const v of cfg.views) {
          if (typeof v === 'string') {
            dirs.push(path.resolve(projectRoot, v))
          }
        }
      }
    } catch {
      // ignore malformed user config
    }
  }

  for (const fallback of ['resources/views', 'views']) {
    const abs = path.join(projectRoot, fallback)

    if (!dirs.includes(abs) && fs.existsSync(abs)) {
      dirs.push(abs)
    }
  }

  return dirs
}

function resolveViewFile(name: string, viewRoots: string[]): string | undefined {
  const cleaned = name.replace(/^[^:]+::/, '').replace(/\.edge$/, '')
  const candidates = [cleaned, cleaned.replace(/\./g, '/')]

  for (const root of viewRoots) {
    for (const candidate of candidates) {
      for (const file of [path.join(root, `${candidate}.edge`), path.join(root, candidate, 'index.edge')]) {
        if (fs.existsSync(file)) {
          return file
        }
      }
    }
  }

  return undefined
}

/** Finds all template references in a TS/JS source that resolve to an existing .edge file. */
export function findTemplateLinks(source: string, viewRoots: string[]): TemplateLinkMatch[] {
  if (!viewRoots.length) {
    return []
  }

  const links: TemplateLinkMatch[] = []

  for (const m of source.matchAll(RENDER_PATTERN)) {
    const name = m[2]
    const target = resolveViewFile(name, viewRoots)

    if (!target) {
      continue
    }

    const start = m.index + m[0].length - name.length - 1
    links.push({ start, end: start + name.length, target })
  }

  for (const m of source.matchAll(LIVEWIRE_ROUTE_PATTERN)) {
    const name = m[3]
    const target = resolveViewFile(`livewire/${name}`, viewRoots) ?? resolveViewFile(name, viewRoots)

    if (!target) {
      continue
    }

    const start = m.index + m[0].length - name.length - 1
    links.push({ start, end: start + name.length, target })
  }

  return links
}
