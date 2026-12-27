// d3-hypertree/layout: the layout functions and the child order, for those who write layouts
// and for tools that prepare a tree's data (e.g. a data pipeline that writes the order of the
// children into the data). Pure functions without state; not needed to use the tree. Built to
// dist/d3-hypertree-layout.mjs (vite.layout.config.mjs).
//
//   the layout functions     layoutBergé, layoutBuchheim, layoutSpiral, layoutUnitLines,
//                            layoutUnitVectors, layoutLamping, setZ
//   the child order          childOrderOf: the order layout.childOrder gives the children of a
//                            tree's nodes, without a hypertree
export { layoutBergé, layoutBuchheim, layoutSpiral, layoutUnitLines, layoutUnitVectors, layoutLamping, setZ } from './layout/layouts'
export { childOrderOf } from './data/children-order'
