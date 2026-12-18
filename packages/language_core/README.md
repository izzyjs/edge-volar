# edge-volar

The core of [Edge Volar](https://github.com/izzyjs/edge-volar): Edge templates as TypeScript virtual code for
[Volar](https://volarjs.dev), and the plug-in API of the Edge language server.

- `compile(source, ctx)`: an Edge template to a TypeScript render function, every user expression mapped 1:1 to
  the template, with recovery for unclosed constructs.
- `edgeLanguagePlugin(getCtx)`: the Volar language plug-in for `.edge` files (a TypeScript and an HTML code).
- `edge-volar/types`: the plug-in contract (`EdgePlugin`), for libraries that ship an `edgeLsp` plug-in.
- `edge-volar/views_codegen`: the `@ts` Props views codegen, shared by the server and framework hooks.

Most projects do not install this package: they use the editor extension, or `edge-volar-lsp`. Library authors
writing a plug-in read [docs/plugins.md](https://github.com/izzyjs/edge-volar/blob/main/docs/plugins.md).
