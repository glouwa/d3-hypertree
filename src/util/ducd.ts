// Internal copy of the helpers d3-hypertree uses from the ducd package (ducd 1.0.9,
// same author): the html parser, the string hash and the palette. Not exported from the
// library.

export class HTML
{
    public static parse<T extends HTMLElement>(htmlstr: string) : () => T
    {
        return function() : T
        {
            if (navigator.userAgent.includes('Edge')
             || navigator.userAgent.includes('MSIE')) {
                var div = document.createElement('div')
                div.innerHTML = htmlstr
                return <T>div.firstChild
            }
            else {
                var template = document.createElement('template')
                template.innerHTML = htmlstr
                return <T>template.content.firstElementChild
            }
        }
    }
}

export function stringhash(s:string) : number {
    let hash = 0, i, chr
    if (!s || s.length === 0) return hash
    for (i = 0; i < s.length; i++) {
        chr   = s.charCodeAt(i)
        hash  = ((hash << 5) - hash) + chr
        hash |= 0 // Convert to 32bit integer
    }
    return Math.abs(hash)
}

const googlePalette_ = [
    "#3366cc", "#dc3912", "#ff9900", "#109618",
    "#990099", "#0099c6", "#dd4477", "#66aa00",
    "#b82e2e", "#316395", "#994499", "#22aa99",
    "#aaaa11", "#6633cc", "#e67300", "#8b0707",
    "#651067", "#329262", "#5574a6", "#3b3eac"
]
export function googlePalette(idx) {
    return googlePalette_[idx % googlePalette_.length]
}
