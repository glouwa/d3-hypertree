import { defineConfig } from 'vite'

// Library build: dist/d3-hypertree.js (UMD, global `hyt`, for <script> tags and
// CommonJS) and dist/d3-hypertree.mjs (ES module). Like the previous Webpack
// bundle, both contain all dependencies (d3).
// The theme CSS is built separately by build/css.mjs.
export default defineConfig({
    build: {
        // same language level as the previous TypeScript output (ES2017), so older
        // bundlers (e.g. the application's Webpack 3) can still read the bundle
        target: 'es2017',
        sourcemap: true,
        minify: false,
        emptyOutDir: false,       // the CSS and the declarations live in dist/ too
        lib: {
            entry: 'src/index.ts',
            name: 'hyt',
            formats: ['umd', 'es'],
            fileName: format => format === 'es' ? 'd3-hypertree.mjs' : 'd3-hypertree.js',
        },
    },
})
