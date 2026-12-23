import { boringnodePreset } from '@boringnode/tooling/oxlint'

export default boringnodePreset({
  ignorePatterns: ['**/tests/fixtures/**', 'examples/**', '**/build/**', '**/dist/**', '**/release/**', '**/.orca/**'],
  rules: {
    // The compiler narrows edge-lexer tokens and TypeScript nodes by their `type`/`kind`, so assertions are its
    // normal way of working, not a shortcut around the checker.
    'anti-slop/require-safety-comment-for-type-assertion': 'off',
    // Plug-ins and package.json files are JSON read at runtime: the loader checks their shape with typeof.
    'anti-slop/no-runtime-typeof': 'off',
    'anti-slop/no-unsafe-dictionary-type': 'off',
    'anti-slop/no-unknown-parameters': 'off',
    // One visitor walks the whole Edge syntax tree: splitting it would scatter the mapping logic.
    'eslint/complexity': 'off',
    // Public functions keep explicit return types: they are the API plug-ins and the server build on.
    'anti-slop/no-known-value-widening': 'off',
    'eslint/max-depth': 'off',
  },
})
