/* What lets the system be installed as an app, on a computer or a phone.

   A browser offers "Install" for a site that links a web app manifest: a small
   JSON file naming the app, its icons and the address it opens at. There are two
   here, because there are two front doors:

     staff    the whole system, opening at the sign-in page
     portal   a borrower's "My loans", opening at /portal

   index.html links the staff one and carries the portal one beside it
   (data-portal); src/lib/install.js swaps them on the borrower pages.

   The files are written into assets/ under names that carry a hash of their
   contents, like everything else Vite builds, for two reasons: assets/ is the
   one folder Django serves from the build, and nginx tells browsers to keep it
   for a year. They are named .json, a type every server here already knows.

   Nothing is cached for offline use and there is no service worker: every page
   is live borrower and ledger data, so the installed app is the site in its own
   window, and a new release is picked up the same way a browser tab picks it up. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ICONS = [
  { file: 'app-icon-192', sizes: '192x192', purpose: 'any' },
  { file: 'app-icon-512', sizes: '512x512', purpose: 'any' },
  { file: 'app-icon-maskable-512', sizes: '512x512', purpose: 'maskable' },
]

// `at` is the address inside the site; it is also the app's identity, so the
// two install side by side and a release never turns one into a new app.
const APPS = {
  staff: {
    at: '',
    name: 'Zinmad Capital Loan Management',
    short_name: 'Zinmad LMS',
    description: 'Borrowers, loans, repayments and the books, for Zinmad Capital staff.',
  },
  portal: {
    at: 'portal',
    name: 'Zinmad Capital · My loans',
    short_name: 'My loans',
    description: 'Your Zinmad Capital loans, statements and agreement.',
  },
}

const hashed = (name, ext, source) =>
  `${name}.${createHash('sha256').update(source).digest('hex').slice(0, 8)}.${ext}`

export default function appManifest() {
  let base = '/'
  let files = [] // { fileName, type, source }: what the build writes and the dev server answers with
  let tags = []

  return {
    name: 'lms:app-manifest',

    configResolved(config) {
      base = config.base
      const dir = config.build.assetsDir
      files = []
      const add = (name, ext, type, source) => {
        const fileName = `${dir}/${hashed(name, ext, source)}`
        files.push({ fileName, type, source })
        return base + fileName
      }

      const icons = ICONS.map(({ file, sizes, purpose }) => {
        const path = fileURLToPath(new URL(`./src/brand/${file}.png`, import.meta.url))
        return { src: add(file, 'png', 'image/png', readFileSync(path)), sizes, type: 'image/png', purpose }
      })

      const manifest = ({ at, ...words }) =>
        JSON.stringify({
          id: base + at,
          ...words,
          start_url: base + at,
          scope: base + at,
          display: 'standalone',
          // White behind the icon while the app opens: the ground the logo is drawn for.
          background_color: '#ffffff',
          // The same as the theme-color in index.html: the window's title bar.
          theme_color: '#0f141d',
          icons,
        })

      const staff = add('app', 'json', 'application/json', manifest(APPS.staff))
      const portal = add('app-portal', 'json', 'application/json', manifest(APPS.portal))

      tags = [
        { tag: 'link', attrs: { rel: 'manifest', href: staff, 'data-portal': portal }, injectTo: 'head' },
        // The name under the icon on an iPhone, which reads it from here.
        {
          tag: 'meta',
          attrs: {
            name: 'apple-mobile-web-app-title',
            content: APPS.staff.short_name,
            'data-portal': APPS.portal.short_name,
          },
          injectTo: 'head',
        },
      ]
    },

    // The dev server has no build to read them from.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url || '').split('?')[0]
        const file = files.find((f) => base + f.fileName === path)
        if (!file) return next()
        res.setHeader('Content-Type', file.type)
        res.setHeader('Cache-Control', 'no-cache')
        res.end(file.source)
      })
    },

    generateBundle() {
      for (const { fileName, source } of files) this.emitFile({ type: 'asset', fileName, source })
    },

    transformIndexHtml() {
      return tags
    },
  }
}
