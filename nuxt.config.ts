import { execFileSync } from 'node:child_process'

// UTC CalVer from the last change that affects FAWE, like Budget Tracker's
// version on martinman.dev. Uncommitted previews and exports without Git use
// the build time, so a dirty tree never shows a stamp it doesn't match.
function faweBuild() {
  const sources = ['app', 'public', 'scripts', 'nuxt.config.ts', 'package.json']
  const git = (...args: string[]) =>
    execFileSync('git', [...args, '--', ...sources], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  let stamp = new Date()
  try {
    const seconds = git('log', '-1', '--format=%ct')
    if (seconds && !git('status', '--porcelain')) stamp = new Date(Number(seconds) * 1000)
  } catch {
    /* Standalone source export. */
  }
  const iso = stamp.toISOString()
  return iso.slice(2, 10).replaceAll('-', '.') + '.' + iso.slice(11, 19).replaceAll(':', '')
}

// https://nuxt.com/docs/api/configuration/nuxt-config

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  css: ['~/assets/main.css'],
  ssr: false,
  nitro: {
    preset: 'static',
  },
  runtimeConfig: {
    public: {
      // Pinned here so every build worker inlines the same stamp as the client bundle.
      faweBuild: (process.env.NUXT_PUBLIC_FAWE_BUILD = faweBuild()),
    },
  },
  app: {
    // Set NUXT_APP_BASE_URL=/some/path/ when hosting outside the domain root.
    baseURL: process.env.NUXT_APP_BASE_URL || '/',
    head: {
      title: 'FAWE',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'theme-color', content: '#0f1115' },
        // Never leak document URLs or names to other sites.
        { name: 'referrer', content: 'no-referrer' },
      ],
    },
  },
})
