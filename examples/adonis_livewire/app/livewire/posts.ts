import { Component } from 'adonisjs-livewire'

type Post = {
  id: number
  title: string
  excerpt: string
  author: { name: string }
  tags: string[]
  published: boolean
}

export default class Posts extends Component {
  search = ''

  posts: Post[] = [
    { id: 1, title: 'Typed Edge templates', excerpt: 'Hover, go-to and errors in .edge files.', author: { name: 'Ana' }, tags: ['edge', 'lsp'], published: true },
    { id: 2, title: 'Livewire without the guesswork', excerpt: 'wire:click knows your methods.', author: { name: 'Bruno' }, tags: ['livewire'], published: false },
  ]

  publish(id: number) {
    const post = this.posts.find((p) => p.id === id)
    if (post) post.published = true
  }

  remove(id: number) {
    this.posts = this.posts.filter((p) => p.id !== id)
  }

  async render() {
    return this.view.render('livewire/posts', {})
  }
}
