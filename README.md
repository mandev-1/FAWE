# FAWE

Sign PDFs and Excel workbooks in the browser: place signature / stamp images
(backgrounds removed automatically) and text, fill in worksheet cells, and
download the result. Everything runs client-side — files are never uploaded.

## Development

```bash
npm install
npm run dev        # http://localhost:3000, opens the browser
```

## Build & deploy

```bash
npm run generate   # static site in .output/public
```

Upload the contents of `.output/public` to any static host. To serve from a
sub-path (e.g. `example.com/fawe/`), build with
`NUXT_APP_BASE_URL=/fawe/ npm run generate`.

`npm run generate` also runs [`scripts/add-csp.mjs`](scripts/add-csp.mjs), which
adds a strict Content-Security-Policy to every page and writes
`.output/public/_headers` (used as-is by Netlify and Cloudflare Pages).

## Where user data is stored

The app remembers the user's signatures, the last opened document and the work
on it (placed signatures, filled cells) in the browser's **IndexedDB**, i.e. in
the browser profile on the user's own disk. It is:

- never sent anywhere — the app makes no network requests with user data;
- readable only by pages served from the same origin (scheme + host + port);
- **encrypted at rest** — every record is sealed with AES-256-GCM under a key
  wrapped by a hybrid of a random device secret and an ML-KEM-768 shared
  secret (FIPS 203, post-quantum, via `@noble/post-quantum`). The key material
  lives in a separate IndexedDB database (`fawe-keys`), so the data database
  (`fawe-local`) alone is unreadable;
- validated when read back (types checked by file signature, sizes limited),
  so corrupted or tampered records are dropped instead of being used;
- deleted with **Forget saved data** in the side panel, or by clearing the
  site's data in the browser (this also erases the keys, making any copied
  data permanently unreadable).

Because the keys live on the same device (there is no user passphrase), anyone
who can use the same OS account and browser profile can still read the data.
Shared computers should use *Forget saved data* (or a private window, where
nothing is kept after closing).

## Hosting checklist (important)

Because any script running on the app's origin could read the stored data:

1. **Serve over HTTPS only.**
2. **Give the app its own origin** (e.g. `sign.example.com`). Don't host other
   apps, user uploads or third-party widgets on the same host.
3. **Send the security headers** from `.output/public/_headers` as real HTTP
   headers. Netlify / Cloudflare Pages do this automatically; for other servers
   copy them, e.g. nginx:

   ```nginx
   add_header Content-Security-Policy "<value from _headers>" always;
   add_header X-Content-Type-Options nosniff always;
   add_header Referrer-Policy no-referrer always;
   add_header Cross-Origin-Opener-Policy same-origin always;
   add_header Cross-Origin-Resource-Policy same-origin always;
   add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()" always;
   add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
   ```

   The CSP contains hashes of the build's inline scripts, so take the value from
   each new build. The `<meta>` CSP in the pages works without server config,
   but only the header can block framing (`frame-ancestors`).
4. **Don't add analytics, tag managers or CDN scripts** — the CSP blocks them
   on purpose.
