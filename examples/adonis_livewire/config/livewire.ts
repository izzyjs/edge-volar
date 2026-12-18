import { defineConfig } from 'adonisjs-livewire'

const livewireConfig = defineConfig({
  class_namespace: 'app/livewire',
  layout: 'components.layouts.main',
  injectAssets: true,
  navigate: {
    showProgressBar: true,
    progressBarColor: '#5A67D8',
  },
})

export default livewireConfig