// https://nuxt.com/docs/api/configuration/nuxt-config

/** Electron loads the static build via file:// — absolute `/_nuxt/` in runtime config breaks chunk loading. */
const electronStatic = process.env.NUXT_APP_BASE_URL === './'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  css: ['~/assets/main.css'],
  ssr: false,
  nitro: {
    preset: 'static',
  },
  app: {
    // Use `./` when generating for Electron (file://). Dev uses `/` (default).
    baseURL: process.env.NUXT_APP_BASE_URL || '/',
    // Must stay relative when baseURL is `./` or dynamic imports resolve to `file:///_nuxt/...` (broken).
    buildAssetsDir: electronStatic ? '_nuxt/' : '/_nuxt/',
    head: {
      title: 'FAWE',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'theme-color', content: '#0f1115' },
      ],
    },
  },
  // file:// URLs include absolute filesystem paths; hash routing avoids treating those paths as app routes.
  router: {
    options: {
      hashMode: electronStatic,
    },
  },
})
