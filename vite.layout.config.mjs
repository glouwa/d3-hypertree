import { defineConfig } from 'vite'

// The fourth entry, d3-hypertree/layout (src/layout.ts: the layout functions and the child
// order, for those who write layouts and for tools that prepare a tree's data, also in
// Node): dist/d3-hypertree-layout.mjs (ES module) and dist/d3-hypertree-layout.js (UMD,
// global `hytLayout`). Pure functions, so a second copy beside the main bundle's does no harm.
export default defineConfig({
    build: {
        target: 'es2017',
        sourcemap: true,
        minify: false,
        emptyOutDir: false,
        lib: {
            entry: 'src/layout.ts',
            name: 'hytLayout',
            formats: ['umd', 'es'],
            fileName: format => format === 'es' ? 'd3-hypertree-layout.mjs' : 'd3-hypertree-layout.js',
        },
    },
})
