// The dev server of playground 2 (docs/dev/PLAYGROUND-2.md): the repository as the root
// (the page loads ../dist, ../playground, ../test/config.js as they are), the tree editor
// from the sibling folder ../object-tree-editor (its sources; later an npm package).
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const editor = path.resolve(repo, '../object-tree-editor')

export default defineConfig({
    root: repo,
    server: {
        port: 3300,
        strictPort: true,
        open: false,
        fs: { allow: [repo, editor] },
        // the library's watch build rewrites dist/: reload the page then
        watch: { ignored: ['**/test/**', '**/docs/**'] },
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
