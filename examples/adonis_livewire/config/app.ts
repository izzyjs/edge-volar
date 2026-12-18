import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig } from '@adonisjs/core/http'

/**
 * Absolute URL of the site, used for Stripe redirects and links in emails.
 */
export const appUrl = env.get('APP_URL')

export const http = defineConfig({
  generateRequestId: true,
  /**
   * Behind a reverse proxy (Hostinger, Nginx, a load balancer) set TRUST_PROXY=true so
   * request.ip() and request.secure() read the forwarded headers. Rate limits depend on it.
   */
  trustProxy: () => env.get('TRUST_PROXY', false),
  allowMethodSpoofing: true,
  useAsyncLocalStorage: false,
  cookie: {
    domain: '',
    path: '/',
    maxAge: '2h',
    httpOnly: true,
    secure: app.inProduction,
    sameSite: 'lax',
  },
})
