import { boringnodePreset } from '@boringnode/tooling/oxfmt'

export default boringnodePreset({
  useTabs: false,
  semi: false,
  // the examples are apps as their starter kits generate them, formatted by their own tooling
  ignorePatterns: [
    'examples/**',
    '**/tests/fixtures/**',
    '**/build/**',
    '**/dist/**',
    '**/release/**',
    '**/.orca/**',
    'packages/tree-sitter/src/**',
    'packages/orca/language-configuration.json',
    'packages/orca/syntaxes/**',
  ],
})
