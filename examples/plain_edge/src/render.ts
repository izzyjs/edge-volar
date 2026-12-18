import { Edge } from 'edge.js'

const edge = Edge.create()
edge.mount(new URL('../views', import.meta.url))

console.log(await edge.render('home', { title: 'Edge without AdonisJS', users: [{ name: 'Ada' }] }))
