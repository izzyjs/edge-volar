import type { HttpContext } from '@adonisjs/core/http'
import type User from '#models/user'

export type Post = {
  id: number
  title: string
  excerpt: string
  author: User
  tags: string[]
  published: boolean
}

export default class PostsController {
  async index({ view, auth }: HttpContext) {
    const posts: Post[] = []
    return view.render('pages/posts/index', { posts, user: auth?.user })
  }
}
