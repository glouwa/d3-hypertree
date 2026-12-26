import { defineConfig } from 'vite'

// The second entry, d3-hypertree/meta (src/meta: the option catalog and the stack
// format, for tools): dist/d3-hypertree-meta.mjs (ES module) and
// dist/d3-hypertree-meta.js (UMD, global `hytMeta`, for <script> tags after
// d3-hypertree.js). The library itself is not bundled into it: it imports the package
// d3-hypertree (the UMD build reads the global `hyt`), so a page has one copy.
export default defineConfig({
    build: {
        target: 'es2017',
        sourcemap: true,
        minify: false,
        emptyOutDir: false,
        lib: {
            entry: 'src/meta/index.ts',
            name: 'hytMeta',
            formats: ['umd', 'es'],
            fileName: format => format === 'es' ? 'd3-hypertree-meta.mjs' : 'd3-hypertree-meta.js',
        },
        rollupOptions: {
            external: ['d3-hypertree'],
            output: { globals: { 'd3-hypertree': 'hyt' } },
        },
    },
})
