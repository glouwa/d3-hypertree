import { defineConfig } from 'vite'

// The third entry, d3-hypertree/math (src/math.ts: the hyperbolic geometry and the layout
// functions, for those who write layouts or projections): dist/d3-hypertree-math.mjs (ES
// module) and dist/d3-hypertree-math.js (UMD, global `hytMath`). Pure functions, so a
// second copy beside the main bundle's does no harm.
export default defineConfig({
    build: {
        target: 'es2017',
        sourcemap: true,
        minify: false,
        emptyOutDir: false,
        lib: {
            entry: 'src/math.ts',
            name: 'hytMath',
            formats: ['umd', 'es'],
            fileName: format => format === 'es' ? 'd3-hypertree-math.mjs' : 'd3-hypertree-math.js',
        },
    },
})
