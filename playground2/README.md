# The d3-hypertree playground

A page to try the library: a tree on the right, its whole configuration as an editable
tree on the left. Every option can be changed and the tree updates at once. It is a
development tool; it is not part of the npm package.

This page says how to start it, how its URL describes a configuration, and how an
application shows its own presets and data in it. How it is built: `docs/dev/PLAYGROUND-2.md`.
(The plan to move it into a project of its own: `docs/dev/REPOSITORIES.md`.)

## Start

It needs the sibling folder `../object-tree-editor` (the tree editor, with its
`npm install` done) next to this repository.

```bash
npm install
npm run dev            # builds the library on every change and serves the playground
# or, with a built dist/:
npm run playground
```

Then open http://localhost:3300/playground2/.

## What you see

| Part | What |
|---|---|
| **Data** | The tree to show: a generated one (with its parameters) or a file. |
| **Add preset** | Adds a preset, or an empty entry of your own, to the stack. |
| **The tree on the left** | The stack: one entry per preset, in the order they are applied. Below an entry, the options it sets. The last node, **Result**, is the resolved configuration, every value with the entry it comes from. |
| **Details** | The selected option: its description, type, default, and which entries set it. |
| **Init, API** | The callbacks that ran at the start; calls such as `gotoNode`. |
| **CSS** | The theme's stylesheet, editable in place of the tree. |
| **Log** | Every callback the tree called (clicks, highlight changes). |
| **Copy link, Download, Open as test** | The configuration as a URL, as a JSON file, or opened in the test harness. |
| **Reset** | Back to the start. |

A function-valued option can be a constant, a named value, a scale by a value of the
data, or your own function as source text.

## The URL

The URL holds the whole state, so a link reproduces what you see.

Data (one of):

| Parameter | Tree |
|---|---|
| `gen=nTree&depth=8&childs=2` | a full n-ary tree |
| `gen=star&n=250` | a root with `n` children |
| `gen=path&n=50` | a path |
| `gen=deepStar&arms=4&depth=30` | a root with arms, each a path |
| `gen=fan&n=100&depth=3` | a node with `n` leaf children beside a binary subtree |
| `file=fixtures/flare.csv` | a file (`.d3.json`, `.csv`, SKOS / TreeML `.xml`), relative to `test/`; a path starting with `/` is used as it is |
| `lang=fixtures/small.lang.json` | labels from a language map |

Node content: `labels=1` (a label per node) or `labels=name` (the node's own name),
`multiline=1`, `icons=1` (with `iconPercent=25`), `values=1` (`n.data.value` 1…100, for
the infovis presets). `theme=dark` chooses the theme.

The configuration is `stack=`, a JSON list of entries applied in order:

```js
[ { "name": "infovis", "options": { "value": "data.value" } },   // a preset: hyt.presets[name](options)
  { "name": "infovis", "patch": { "view": { "diskSize": .9 } } }, // a preset with edits on top
  { "name": "mine", "own": true, "overlay": { /* any options */ } },  // an entry of your own
  { "name": "highlight.cell", "enabled": false } ]                // kept in the stack, not applied
```

In an overlay written as JSON, a function option is a constant, `"@name"` (a named
value), a scale `{ "@scale": { value, scale, range } }`, or a function as source text
(`"n => .02 * n.distScale"`). Source text from a URL runs as code: open only links you
trust.

## An application's presets and data

The playground knows no application. An application shows its own presets, data and
start by starting the playground with the path of one of its modules:

```bash
HYT_PLAYGROUND_APP=/path/to/app/src/playground-app.ts npm run playground
```

The module may be TypeScript and may import `d3-hypertree` (it gets this checkout's
bundle). The application's folder (the nearest one up with a `package.json`) is served
under `/app/`, so the module can name its data files. Its default export:

```ts
export default {
    name: 'My App',                                   // the group of its data sources

    // the presets, by the names the stack entries use; options come from the entry
    presets: {
        'myApp.base':  ()=> ({ layout: { childOrder: 'balanced' } }),
        'myApp.phone': (o = {})=> ({ filter: { culling: { weightFilter: { rangeNodes: { min: 250, max: o.max || 400 } } } } }),
    },
    // Markdown per preset, shown in the details
    presetDocs: { 'myApp.base': 'What every page shares.' },
    // the groups of the Add preset menu: [label, name => boolean]
    presetGroups: [['pages', name=> name.startsWith('myApp.')]],

    // the data sources: [value, label, stack?, { nodes, doc }?]
    sources: [
        ['file:/app/dist/data/small.d3.json', 'small', undefined, { nodes: 120, doc: 'a small tree' }],
    ],

    // the start: the data parameters and the stack
    start:      { file: '/app/dist/data/small.d3.json', labels: 'name' },
    startStack: [
        { name: 'myApp.base' },
        [{ name: 'highlight.cell' }, { name: 'highlight.marker' }],   // alternatives: one at a time
        { name: 'myApp.phone', enabled: false },                      // in the stack, off at first
    ],

    // called first, e.g. to load the CSS custom properties the presets use
    init: async ()=> {},
}
```

Every member is optional. A source with a stack offers "Replace current presets" with
it. Callbacks an entry sets (e.g. the application's click function) run and are logged;
Result shows their source.

A complete example: `../hypertree-of-life/src/playground-app.ts`, started there with
`npm run playground`.

---

Created 2026-11-30 · Last edit 2026-11-30
