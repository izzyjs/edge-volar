---
'edge-volar': minor
'edge-volar-lsp': minor
'vscode-edge-volar': minor
---

Add rich hover documentation, HTML custom data providers, and performance optimizations:

- Add optional `componentDocs`, `htmlData`, `TagDefinition.description`/`references`, and `DirectiveSet.references` fields to the plug-in contract (`edge-volar`)
- Add hover documentation for built-in Edge tags, plug-in tags, component tags (`@ui.*`), component elements (`<x-ui.*>`), and HTML directives (`wire:*`) via `volar-service-html` custom data
- Scope HTML custom data per project in multi-root workspaces, deduplicate HTML directive completions, and skip hover inside Edge comments and HTML attribute strings
- Exclude unopened `.edge` templates from the TypeScript program and cache `extraDts`, `tagCache`, and HTML custom data lookups to speed up warm edits and startup
