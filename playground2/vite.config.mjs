// The dev server of playground 2 (docs/dev/PLAYGROUND-2.md): the repository as the root
// (the page loads ../dist, ../playground, ../test/config.js as they are), the tree editor
// from the sibling folder ../object-tree-editor (its sources; later an npm package).
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const editor = path.resolve(repo, '../object-tree-editor')

// dist/ (the library's bundle, plain scripts) read from the disk on every request: the
// build rewrites the files and Vite's watcher lost them, its cache then served an old
// bundle until the server restarted
const freshDist = {
    name: 'fresh-dist',
    configureServer(server) {
        server.middlewares.use((req, res, next) => {
            const url = (req.url || '').split('?')[0]
            if (!url.startsWith('/dist/')) return next()
            const file = path.join(repo, decodeURIComponent(url))
            if (!file.startsWith(path.join(repo, 'dist')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
            const type = file.endsWith('.js') || file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.map') ? 'application/json' : 'application/octet-stream'
            res.setHeader('Content-Type', type)
            res.setHeader('Cache-Control', 'no-store')
            res.end(fs.readFileSync(file))
        })
    },
}

export default defineConfig({
    root: repo,
    plugins: [freshDist],
    server: {
        port: 3300,
        strictPort: true,
        open: false,
        fs: { allow: [repo, editor] },
        // the library's watch build rewrites dist/: reload the page then (dist/ is served
        // as plain scripts; a missed event served it stale). test/config.js
        // (the stack from the URL) is watched: ignoring all of test/ served it stale
        watch: { ignored: ['**/test/tests/**', '**/test/test-results/**', '**/test/node_modules/**', '**/test/perf/**', '**/docs/**'] },
    },
    resolve: {
        // exact names and sub-paths (monaco-editor's exports: '<path>' is esm/vs/<path>.js)
        alias: [
            { find: /^object-tree-editor$/,      replacement: path.resolve(editor, 'src/index.ts') },
            { find: /^object-tree-editor\/(.*)$/, replacement: path.resolve(editor, '$1') },
            { find: /^monaco-editor$/,           replacement: path.resolve(editor, 'node_modules/monaco-editor/esm/vs/index.js') },
            // (a query such as ?worker stays after the file name)
            { find: /^monaco-editor\/([^?]*)(\?.*)?$/, replacement: path.resolve(editor, 'node_modules/monaco-editor/esm/vs/') + '/$1.js$2' },
        ],
    },
})
