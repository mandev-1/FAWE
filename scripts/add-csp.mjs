/**
 * Post-build hardening for the static site in .output/public:
 *  - injects a strict Content-Security-Policy <meta> into every HTML page, with
 *    SHA-256 hashes of the inline scripts Nuxt generates (they change per build);
 *  - writes `_headers` (Netlify / Cloudflare Pages format) with the same policy
 *    plus headers that can only be sent by the server.
 *
 * The policy allows only this site's own files: no third-party scripts, no
 * network requests elsewhere, no framing. Everything the app handles stays local.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const OUT = path.resolve('.output/public')

function directives(scriptHashes, { forMeta }) {
  const d = [
    "default-src 'none'",
    // 'wasm-unsafe-eval' lets pdf.js decode JPEG 2000 images (WebAssembly only, not JS eval).
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(' ')}`,
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "connect-src 'self' blob: data:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
  ]
  // frame-ancestors is ignored in <meta>; only the HTTP header can enforce it.
  if (!forMeta) d.push("frame-ancestors 'none'")
  return d.join('; ')
}

function inlineScriptHashes(html) {
  const hashes = new Set()
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const [, attrs, body] = m
    if (/\bsrc=/i.test(attrs) || /type="application\/json"/i.test(attrs)) continue
    hashes.add(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
  }
  return [...hashes]
}

const files = (await readdir(OUT)).filter((f) => f.endsWith('.html'))
const allHashes = new Set()
for (const f of files) {
  const file = path.join(OUT, f)
  let html = await readFile(file, 'utf8')
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
  const hashes = inlineScriptHashes(html)
  hashes.forEach((h) => allHashes.add(h))
  const meta = `<meta http-equiv="Content-Security-Policy" content="${directives(hashes, { forMeta: true })}">`
  // Must come before any script so it applies to all of them.
  html = html.replace(/<meta charset="utf-8">/i, (m) => `${m}${meta}`)
  if (!html.includes(meta)) throw new Error(`Could not insert CSP into ${f}`)
  await writeFile(file, html)
}

const headers = `/*
  Content-Security-Policy: ${directives([...allHashes], { forMeta: false })}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()
  Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
`
await writeFile(path.join(OUT, '_headers'), headers)
console.log(`CSP added to ${files.length} page(s); wrote _headers.`)
