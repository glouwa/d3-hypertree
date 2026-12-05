import { Tree } from "./tree"
import { N } from './n'
import { stratify, csvParse } from 'd3'

/** Delivers the tree: calls ok with the root of a nested object { name, children } (t0, dl: when and how many bytes, for a file). */
export type LoaderFunction = (ok: (root:N, t0:number, dl:number)=>void)=> void

function oneNode(ok) {
    ok({
        parent:null,
        children:[],
        data:{}
    })
}

function path(ok, max) {
    oneNode(d=> {
        var cur = d
        for (var i=0; i < max; i++) {
            var newN = { parent:d, children:[] }
            cur.children.push(newN)
            cur = newN
        }
        ok(d)
    })
}

function star(ok, max) {
    oneNode(d=> {
        for (var i=0; i < max-1; i++)
            d.children.push({ parent:d, children:[] })
        ok(d)
    })
}
// Downloads a text file; ok gets the text, the time after the download and its length.
// On an error the loader reports it and calls ok with undefined (as with d3-request).
function loadText(file:string, ok:(text:string|undefined, t0:number, dl:number)=> void) {
    fetch(file)
        .then(r=> { if (!r.ok) throw new Error(`${r.status} ${r.statusText}`); return r.text() })
        .then(text=> ok(text, performance.now(), text.length))
        .catch(e=> { console.error(`d3-hypertree: could not load ${file}:`, e); ok(undefined, performance.now(), 0) })
}

const parseJson = (text:string|undefined)=> text === undefined ? undefined : JSON.parse(text)

function loadFromLangFile(ok, file) {
    loadText(file, (text, t0, dl)=> ok(parseJson(text), t0, dl))
}

function loadFromFile(ok, file) {
    if (file.endsWith('.xml') ||
        file.endsWith('.json') ||
        file.endsWith('.rdf'))
        if (file.endsWith('.d3.json'))
            loadText(file, (text, t0, dl)=> ok(parseJson(text), t0, dl))
        else
            new Tree(ok, file)
    else
        loadText(file, text=> {
            if (text === undefined) return
            ok(stratify()
                .parentId((d:any)=> d.id.substring(0, d.id.lastIndexOf(".")))
                (csvParse(text)))
        })
}

function loadFromData(ok, data) {    
    const t0 = performance.now()
    const dl = 0
    ok(data, t0, dl)
}

export var fromFile =     f=> ok=> loadFromFile(ok, f)
export var fromData =     f=> ok=> loadFromData(ok, f)
export var fromLangFile = f=> ok=> loadFromLangFile(ok, f)

function nTree(ok, depth, children) {
    oneNode(d=> {
        function processNode(parent, l)
        {
            if (l>=depth) return
            for (var i=0; i<children; i++) {
                var newN = { parent:parent, children:[] }
                parent.children.push(newN)
                processNode(newN, l+1)
            }
        }
        processNode(d, 0)
        ok(d)
    })
}

function deepStar(ok, arms, depth) {
    oneNode(d=> {
        for (var i=0; i < arms; i++) {
            var l1 = { parent:d, children:[] }
            d.children.push(l1)
            var cur = l1
            for (var j=0; j < depth; j++) {
                var newN = { parent:d, children:[] }
                cur.children.push(newN)
                cur = newN
            }
        }
        ok(d)
    })
}

/**
 * Generated trees, for trying things out and for tests: each returns a loader
 * (data.loader). The nodes have no data; give them labels in lang.initBFS.
 */
export const generators = {
    /** A full tree: every node has `children` children, `depth` levels below the root (default 10 × 2: 2047 nodes). */
    nTree:    (depth = 10, children = 2) : LoaderFunction => ok=> nTree(ok, depth, children),
    /** A root with n − 1 children: n nodes (default 250). */
    star:     (n = 250) : LoaderFunction => ok=> star(ok, n),
    /** One chain of n nodes (default 50). */
    path:     (n = 50) : LoaderFunction => ok=> path(ok, n - 1),
    /** A root with `arms` children, each the start of a chain of `depth` more nodes (default 4 × 30). */
    deepStar: (arms = 4, depth = 30) : LoaderFunction => ok=> deepStar(ok, arms, depth),
}
