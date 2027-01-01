// The TypeScript names of the configuration's types for the playground's tree editor
// (its tooltips show them above the schema; ../d3-hypertree-playground/docs/PLAYGROUND-2.md): every option of
// HypertreeArgs (src/config/schema.ts) whose type names a declared type (LayerSpec,
// ProjectionName | Projection, Growth | null, Path[], ...), and the layers' option
// interfaces (*LayerArgs, src/layers). Inline object types and plain function types
// have no name and are left out. Writes src/meta/ts-types.ts (tsTypes of the entry
// d3-hypertree/meta).
//
//     node build/ts-types.mjs           write it
//     node build/ts-types.mjs --check   exit 1 when it is not current (the tests)
import ts from 'typescript'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(repo, 'src/meta/ts-types.ts')

const parse = file => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)

// a type that names a declared type: a reference, a list of one, a union with one
const named = t => {
    if (!t) return false
    if (ts.isParenthesizedTypeNode(t)) return named(t.type)
    if (ts.isTypeReferenceNode(t)) return true
    if (ts.isArrayTypeNode(t)) return named(t.elementType)
    if (ts.isUnionTypeNode(t)) return t.types.some(named) && !t.types.some(x => ts.isFunctionTypeNode(x) || ts.isTypeLiteralNode(x))
    return false
}

export function collect() {
    const core = {}
    const schema = parse(path.join(repo, 'src/config/schema.ts'))
    // the interfaces of schema.ts: an option of such a type is named and walked into (its
    // options' types too: view.renderer Renderer)
    // (a type alias too: a union or intersection of them, e.g. LayoutOptions, whose
    // variants share LayoutBase)
    const decls = {}
    ts.forEachChild(schema, n => { if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) decls[n.name.text] = n })
    const membersOfType = (t, seen = new Set()) => {
        if (!t) return []
        if (ts.isParenthesizedTypeNode(t)) return membersOfType(t.type, seen)
        if (ts.isTypeLiteralNode(t)) return [...t.members]
        if (ts.isUnionTypeNode(t) || ts.isIntersectionTypeNode(t)) return t.types.flatMap(x => membersOfType(x, seen))
        return ts.isTypeReferenceNode(t) ? membersOfName(t.typeName.getText(), seen) : []
    }
    const membersOfName = (name, seen) => {
        const d = decls[name]
        if (!d || seen.has(name)) return []
        seen.add(name)
        if (ts.isTypeAliasDeclaration(d)) return membersOfType(d.type, seen)
        const bases = (d.heritageClauses || []).flatMap(h => h.types.flatMap(x => membersOfName(x.expression.getText(), seen)))
        return [...bases, ...d.members]
    }
    const walk = (members, prefix, depth = 0) => {
        const done = new Set()
        for (const m of members) {
            if (!ts.isPropertySignature(m) || !m.type || done.has(m.name.getText())) continue
            done.add(m.name.getText())
            const p = prefix ? `${prefix}.${m.name.getText()}` : m.name.getText()
            if (ts.isTypeLiteralNode(m.type)) walk(m.type.members, p, depth + 1)
            else if (named(m.type)) {
                core[p] = m.type.getText().replace(/\s+/g, ' ')
                if (depth < 8) walk(membersOfType(m.type), p, depth + 1)
            }
        }
    }
    ts.forEachChild(schema, n => { if (ts.isInterfaceDeclaration(n) && n.name.text === 'HypertreeArgs') walk(n.members, '') })
    const layers = []
    const dir = path.join(repo, 'src/layers')
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.ts')).sort())
        ts.forEachChild(parse(path.join(dir, f)), n => { if (ts.isInterfaceDeclaration(n) && /LayerArgs$/.test(n.name.text)) layers.push(n.name.text) })
    // per layer type (src/layers/index.ts layerTypes: 'nodes': NodeLayer.type) the
    // options interface of its class (NodeLayerArgs)
    const layerTypes = {}
    ts.forEachChild(parse(path.join(dir, 'index.ts')), function visit(n) {
        if (ts.isVariableDeclaration(n) && n.name.getText() === 'layerTypes' && n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
            for (const p of n.initializer.properties) {
                if (!ts.isPropertyAssignment(p)) continue
                const cls = p.initializer.getText().split('.')[0], args = cls + 'Args'
                if (layers.includes(args)) layerTypes[p.name.getText().replace(/^['"]|['"]$/g, '')] = args
            }
        }
        ts.forEachChild(n, visit)
    })
    // per layer type the options of its interface whose type names a declared type (an
    // enum such as LeaderLines, StateDisplay), the inherited ones too (extends: the shared
    // bases in src/layers/layer-args.ts, ILayerArgs in src/view/layer.ts)
    const ifaces = {}
    for (const file of [...fs.readdirSync(dir).filter(f => f.endsWith('.ts')).map(f => path.join(dir, f)), path.join(repo, 'src/view/layer.ts')])
        ts.forEachChild(parse(file), n => {
            if (!ts.isInterfaceDeclaration(n)) return
            const members = {}
            for (const m of n.members) if (ts.isPropertySignature(m) && m.type && named(m.type)) members[m.name.getText()] = m.type.getText().replace(/\s+/g, ' ')
            const bases = (n.heritageClauses || []).flatMap(h => h.types.map(t => t.expression.getText()))
            ifaces[n.name.text] = { members, bases }
        })
    const membersOf = (name, seen = new Set()) => {
        const i = ifaces[name]
        if (!i || seen.has(name)) return {}
        seen.add(name)
        return Object.assign({}, ...i.bases.map(b => membersOf(b, seen)), i.members)
    }
    const layerMembers = Object.fromEntries(Object.entries(layerTypes).map(([type, args]) => [type, membersOf(args)]))
    return { root: 'HypertreeArgs', core, layerTypes, layerMembers }
}

export function render(types) {
    return '// Generated by build/ts-types.mjs from src/config/schema.ts and src/layers: the\n'
        + '// TypeScript names of the configuration\'s types (the tree editor\'s tooltips, the\n'
        + '// type filter: an enum by its name). Do not edit.\n'
        + `export const tsTypes : { root:string, core:{ [path:string]: string }, layerTypes:{ [type:string]: string }, layerMembers:{ [type:string]: { [option:string]: string } } } = ${JSON.stringify(types, null, 4)}\n`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const text = render(collect())
    if (process.argv.includes('--check')) {
        const current = fs.existsSync(out) && fs.readFileSync(out, 'utf8') === text
        if (!current) { console.error('src/meta/ts-types.ts is not current: npm run ts-types'); process.exit(1) }
    }
    else { fs.writeFileSync(out, text); console.log('wrote src/meta/ts-types.ts') }
}
