import app from '@adonisjs/core/services/app'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'

export default class HttpExceptionHandler extends ExceptionHandler {
  /**
   * In debug mode, the exception handler displays verbose errors with pretty
   * printed stack traces.
   */
  protected debug = !app.inProduction

  /**
   * Custom HTML pages for some error codes.
   */
  protected renderStatusPages = app.inProduction || app.inTest

  protected statusPages: Record<StatusPageRange, StatusPageRenderer> = {
    '404': (error, { view }) => {
      return view.render('pages/errors/not_found', { error })
    },
    '500..599': (error, { view }) => {
      return view.render('pages/errors/server_error', { error })
    },
  }

  /**
   * The CLI API always speaks JSON, including for errors and validation.
   */
  async handle(error: any, ctx: HttpContext) {
    if (ctx.request.url().startsWith('/api/')) {
      if (error?.code === 'E_VALIDATION_ERROR') {
        return ctx.response.unprocessableEntity({
          ok: false,
          error: 'Invalid request',
          errors: error.messages,
        })
      }

      const status = typeof error?.status === 'number' ? error.status : 500
      if (status === 429) {
        return super.handle(error, ctx)
      }

      const message =
        status === 404 ? 'Not found' : status >= 500 ? 'Internal server error' : error.message
      if (status >= 500) {
        await this.report(error, ctx)
      }
      return ctx.response.status(status).send({ error: message })
    }

    return super.handle(error, ctx)
  }

  async report(error: unknown, ctx: HttpContext) {
    return super.report(error, ctx)
  }
}
