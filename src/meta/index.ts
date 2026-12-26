// d3-hypertree/meta: what tools need to know about the library, apart from the library
// itself (no application needs it at run time, so it is not in the main bundle):
//
//   catalog.ts    the option catalog: kind, bounds and documentation of every option
//   ts-types.ts   the TypeScript names of the options' types (generated)
//   values.ts     function options written as data: named values, scales, source text
//   scales.ts     the scale types NodeScale and ValueScale: their modes, start values, check
//   stack.ts      the stack format: a configuration as a list of entries, and its overlays
//
// Used by the test harness (test/harness.html) and the playground (playground2/).
// This entry contains no eval: source text becomes a function only through the Compile
// the caller passes (values.ts).
export * from './catalog'
export * from './values'
export * from './scales'
export * from './stack'
export { tsTypes } from './ts-types'
