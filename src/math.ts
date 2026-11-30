// d3-hypertree/math: the hyperbolic geometry the library is built on, for those who write
// layouts, projections or layers. Pure functions without state; not needed to use the
// tree. Built to dist/d3-hypertree-math.mjs (vite.math.config.mjs).
//
//   complex numbers and Möbius transformations   CaddC, CsubC, CmulR, CktoCp, CptoCk,
//                                                h2e, compose, shift, arcCenter, πify, ...
//   the half-plane and the view                  toHalfPlane, toView, viewToDisk,
//                                                viewScale, infinityOf, circleToView
//   the rectangle (Schwarz–Christoffel)          RectangleMap, ellipticK, carlsonRF
//   the layout functions                         layoutBergé, layoutBuchheim, layoutSpiral,
//                                                layoutUnitLines, layoutUnitVectors,
//                                                layoutLamping, setZ
export * from './geometry/hyperbolic-math'
export { toHalfPlane, toView, viewToDisk, viewScale, infinityOf, circleToView } from './geometry/cayley'
export { RectangleMap, ellipticK, carlsonRF } from './geometry/schwarz-christoffel'
export { layoutBergé, layoutBuchheim, layoutSpiral, layoutUnitLines, layoutUnitVectors, layoutLamping, setZ } from './layout/layouts'
