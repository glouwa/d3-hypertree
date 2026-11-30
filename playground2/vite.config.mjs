// The dev server of playground 2 (docs/dev/PLAYGROUND-2.md): the repository as the root
// (the page loads ../dist, ../playground, ../test/config.js as they are), the tree editor
// from the sibling folder ../object-tree-editor (its sources; later an npm package).
//
// An application shows its own presets, data and start stack here without the library
// knowing it: HYT_PLAYGROUND_APP names an ES module of the application (a path, absolute
// or from the working directory) whose default export is a PlaygroundApp
// (docs/dev/PLAYGROUND-2.md "An application's playground"). The page imports it as the
// module 'virtual:hyt-playground-app' (without the variable: an empty object, the
// library's presets only); the application's folder (the nearest one with a
// package.json) is served under /app/ (its data files). Until 2026-11-30 the library kept a
// hand copy of hypertree-of-life's presets (playground/app-presets.js).
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const editor = path.resolve(repo, '../object-tree-editor')

// the application's module and its folder (the nearest one up with a package.json)
const appModule = process.env.HYT_PLAYGROUND_APP ? path.resolve(process.env.HYT_PLAYGROUND_APP) : null
if (appModule && !fs.existsSync(appModule)) throw new Error(`HYT_PLAYGROUND_APP: no file ${appModule}`)
const appRoot = (()=> {
    if (!appModule) return null
    for (let d = path.dirname(appModule); d !== path.dirname(d); d = path.dirname(d))
        if (fs.existsSync(path.join(d, 'package.json'))) return d
    return path.dirname(appModule)
})()

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.json': 'application/json', '.xml': 'application/xml', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png' }
// a file under base read from the disk on every request (no cache), else next()
const serveFrom = (base, prefix)=> (req, res, next)=> {
    const url = (req.url || '').split('?')[0]
    if (!url.startsWith(prefix)) return next()
    const file = path.join(base, decodeURIComponent(url.slice(prefix.length)))
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store')
    res.end(fs.readFileSync(file))
}

// dist/ (the library's bundle, plain scripts) read from the disk on every request: the
// build rewrites the files and Vite's watcher lost them, its cache then served an old
// bundle until the server restarted. The application's files under /app/ alike.
const freshFiles = {
    name: 'fresh-files',
    configureServer(server) {
        server.middlewares.use(serveFrom(path.join(repo, 'dist'), '/dist/'))
        if (appRoot) server.middlewares.use(serveFrom(appRoot, '/app/'))
    },
}

// the application's module as 'virtual:hyt-playground-app'
const VIRTUAL = 'virtual:hyt-playground-app', RESOLVED = '\0' + VIRTUAL
const playgroundApp = {
    name: 'hyt-playground-app',
    resolveId: id => id === VIRTUAL ? RESOLVED : null,
    load: id => id !== RESOLVED ? null
        : appModule ? `export { default } from ${JSON.stringify(appModule.split(path.sep).join('/'))}`
        : 'export default {}',
}

export default defineConfig({
    root: repo,
    plugins: [freshFiles, playgroundApp],
    server: {
        port: 3300,
        strictPort: true,
        open: false,
        fs: { allow: [repo, editor, ...(appRoot ? [appRoot] : [])] },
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
            // the application's module imports the library as the package: its bundle here
            { find: /^d3-hypertree$/,            replacement: path.resolve(repo, 'dist/d3-hypertree.mjs') },
        ],
    },
})
