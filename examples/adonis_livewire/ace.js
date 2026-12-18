/*
|--------------------------------------------------------------------------
| JavaScript entrypoint for running ace commands
|--------------------------------------------------------------------------
|
| TypeScript source is executed through the @poppinss/ts-exec loader.
|
*/
import '@poppinss/ts-exec'

await import('./bin/console.js')
