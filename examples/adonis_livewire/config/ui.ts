import { defineConfig } from '@izzyjs/ui'

export default defineConfig({
  stack: 'livewire',
  componentsDir: 'resources/views/components/ui',
  jsDir: 'resources/js/izzy',
  registryUrl: 'https://ui.izzyjs.com',
  icons: () => import('@iconify-json/lucide/icons.json', { with: { type: 'json' } }),
})