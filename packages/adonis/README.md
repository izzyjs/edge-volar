# edge-volar-adonis

AdonisJS for the Edge language server. The server (the VS Code extension, or `edge-volar-lsp --stdio` in other
editors) only knows Edge; this devDependency teaches it AdonisJS:

- the globals AdonisJS hands every template (`auth`, `urlFor`, `route`, `request`, `session`, `flashMessages`,
  `old`, `csrfField`, `cspNonce`, `vite`, `asset`...), each one only when its package is installed;
- templates live in `resources/views`;
- typed `view.render()`: a template declares its props in an `@ts` comment, and an assembler hook generates
  `.adonisjs/server/views.d.ts` from them, as `@adonisjs/inertia` does for pages.

It is a development tool: nothing from it runs in production.

## Install

```sh
node ace add edge-volar-adonis --dev
```

`node ace add --dev` installs it as a devDependency and runs its `configure` (if `--dev` is omitted, `configure`
moves it to `devDependencies`), which:

1. registers the codegen hook in `adonisrc.ts`, as a lazy import (`adonisrc.ts` is also loaded in production,
   where devDependencies are absent; hooks only run in development):
   ```ts
   hooks: {
     init: [indexEntities(), () => import('edge-volar-adonis/index_views')],
   }
   ```
2. patches edge.js's type declarations so `view.render()` reads the generated types (`EdgeViews`). This is a
   preview of a change proposed to edge.js; the hook re-applies it after every install. Files are replaced, not
   edited in place, so pnpm's shared store is left alone.

## Pages: typed by their controller

A page declares nothing. Its state is the locals its controllers pass:

```ts
// app/controllers/posts_controller.ts
return view.render('pages/posts/index', { posts, user: auth.user })
```

```edge
{{-- resources/views/pages/posts/index.edge --}}
@each(post in posts)
  {{ post.title }}
@end
```

- `posts` has the type the controller passes, an unknown name is an error, and Ctrl/Cmd+click opens the key in the
  controller.
- A page rendered from several places (two controllers, or an `if` with two `view.render`) gets each call as its own
  case: a key only some calls pass is `undefined` in the others, and literal values (`screen: 'ok'`) narrow under
  `@if`.
- Only calls with a fixed view name are read. A Livewire component's view (`this.view.render`) is typed by
  `adonisjs-livewire`.
- A page with its own `@ts` Props keeps them instead (see below).

## Components: declare their props

```edge
{{-- @ts
  import type { Post } from '#models/post'
  export interface Props {
    post: Post
    compact?: boolean
  }
--}}
<h2>{{ post.title }}</h2>
```

- In the template, `post` is a `Post` and an unknown name is an error.
- In a component, `$props.get('compact')` is keyed by `Props`.
- `@component('components/post_card', { post })` and the `@postCard({ post })` tag are checked at the call site.
- `view.render('components/post_card', { post })` is checked by `tsc` (after `node ace serve`, `build` or `codegen`).

## Custom layout

```ts
import { indexViews } from 'edge-volar-adonis/index_views'

hooks: {
  init: [indexViews({ source: 'resources/templates', output: '.adonisjs/server/views.d.ts' })],
}
```

A static import like this one loads the package in production too: use it only in apps that install
devDependencies everywhere they run.

## Livewire and Izzy UI

Libraries teach the server about their own templates through the `edgeLsp` field of their `package.json` (see
[docs/plugins.md](https://github.com/izzyjs/edge-volar/blob/main/docs/plugins.md)). `adonisjs-livewire` (2.4+),
`@izzyjs/edge-tags` (1.1+) and `@izzyjs/ui` (0.5+) ship their plug-ins directly in their packages, so installing
them in your app is enough.
