// A label's text as a small table: lines ('\n') of cells ('\t'). The cells of a column stand one
// below the other, left-aligned, the column as wide as its widest cell; an empty cell leaves its
// column empty in that line ('\tname': the name in the second column). A text without '\t' is one
// cell per line, as before. The application decides what goes into a column (e.g. a mark in the
// first column, so that the names after it start at one edge, with the mark sticking out).

/** One cell of a label: its text, its line and column, where its column starts (label units). */
export interface LabelCell {
    text:   string
    line:   number
    column: number
    x:      number
}

/** The cells of a text (empty ones left out) and the table's width: width(s) measures one cell. */
export function cellsOf(text:string, width:(s:string)=> number) : { cells:LabelCell[], width:number } {
    const rows = String(text).split('\n').map(l=> l.split('\t'))
    const columns:number[] = []
    for (const row of rows)
        row.forEach((t, c)=> { columns[c] = Math.max(columns[c] || 0, t ? width(t) : 0) })
    const starts:number[] = []
    let x = 0
    for (let c = 0; c < columns.length; c++) { starts[c] = x; x += columns[c] }
    const cells:LabelCell[] = []
    rows.forEach((row, line)=> row.forEach((t, column)=> { if (t) cells.push({ text: t, line, column, x: starts[column] }) }))
    return { cells, width: x }
}

/** Whether a text has cells of its own ('\t'); without, each line is drawn as one text. */
export const hasCells = (text:string) : boolean => typeof text === 'string' && text.indexOf('\t') >= 0
