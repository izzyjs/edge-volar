# edge-volar-lsp

The Edge language server, built on [Volar](https://volarjs.dev): diagnostics, completion, hover and go-to for
`.edge` templates, with TypeScript and HTML underneath.

```sh
npm install -D edge-volar-lsp
npx edge-volar-lsp --stdio
```

Point your editor's LSP client at that command for the `edge` file type. VS Code users install the
[Edge (Volar) extension](https://marketplace.visualstudio.com/items?itemName=izzyjs.vscode-edge-volar) instead,
which bundles the server.

The server looks for projects (folders with a `tsconfig.json`) under the workspace, loads the plug-ins of each
one from its dependencies (`edgeLsp` field) and writes its typings into `node_modules/.edge-lsp`. Pass
`initializationOptions: { trusted: false }` to run without plug-ins and without writing to disk.
