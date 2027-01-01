import { C } from './hyperbolic-math'

// The conformal map of the Poincaré disk onto a rectangle (the Schwarz–Christoffel
// map for four right angles), for the rectangular view (projection/rectangle.ts).
//
//   disk z  ->  half-plane  ζ = i·a·(1 + z) / (1 − z),   a = 1/√k   (z = 0 -> ζ = i·a)
//   ζ       ->  rectangle   w = sn⁻¹(ζ, k) = ∫₀^ζ dt / √((1 − t²)(1 − k²t²))
//
// sn⁻¹ maps the upper half-plane onto the rectangle [−K, K] × [0, K'] (K, K': the
// complete elliptic integrals of the modulus k and of k' = √(1 − k²)); the real axis
// becomes its four edges, the points ±1 and ±1/k its corners. sn(i·K'/2) = i/√k, so
// the Cayley map scaled by a puts the center of the disk at the center of the
// rectangle. The view coordinates divide by K and center the rectangle:
//   x = Re w / K ∈ [−1, 1],   y = (Im w − K'/2) / K ∈ [−K'/2K, K'/2K]
// so the aspect ratio width : height is 2K : K'. The modulus for an aspect ratio comes
// from the nome: q = exp(−π K'/K), k = (θ₂(q) / θ₃(q))².
//
// Unlike the half-plane (cayley.ts), the whole closed disk maps onto a bounded
// rectangle: every node is in the view, the rim of the disk is the edge of the
// rectangle, the path to the root is always in the picture (as in the disk). The map
// is conformal (fans keep their angles); its scale is finite everywhere except at the
// four corner points of the rim, where it is zero.
//
// Numerics: sn⁻¹ with Carlson's RF for complex arguments (the duplication theorem,
// one evaluation per drawn node and frame); sn with the theta series (the pointer
// positions back into the disk); K via the arithmetic-geometric mean.

const cmul = (a:C, b:C) : C => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re })
const cdiv = (a:C, b:C) : C => { const d = b.re * b.re + b.im * b.im; return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d } }
const cabs = (a:C) : number => Math.hypot(a.re, a.im)
const csin = (a:C) : C => ({ re: Math.sin(a.re) * Math.cosh(a.im), im: Math.cos(a.re) * Math.sinh(a.im) })
const ccos = (a:C) : C => ({ re: Math.cos(a.re) * Math.cosh(a.im), im: -Math.sin(a.re) * Math.sinh(a.im) })

/** The complete elliptic integral of the first kind K(k), by the arithmetic-geometric mean. */
export function ellipticK(k:number) : number {
    let a = 1, b = Math.sqrt(1 - k * k)
    for (let i = 0; i < 40 && Math.abs(a - b) > 1e-15 * a; i++) { const m = (a + b) / 2; b = Math.sqrt(a * b); a = m }
    return Math.PI / (2 * a)
}

/**
 * Carlson's symmetric integral RF(x, y, z) for complex arguments off the negative real
 * axis (the duplication theorem until the arguments agree, then the Taylor series).
 */
export function carlsonRF(x:C, y:C, z:C) : C {
    rf(x.re, x.im, y.re, y.im, z.re, z.im)
    return { re: rfRe, im: rfIm }
}

// RF of three complex numbers by their real and imaginary parts, the result in rfRe and rfIm:
// real arithmetic only, no object (RectangleMap.map: per drawn node and link of a frame)
let rfRe = 0, rfIm = 0
function rf(xr:number, xi:number, yr:number, yi:number, zr:number, zi:number) : void {
    for (let i = 0; i < 60; i++) {
        const mr = (xr + yr + zr) / 3, mi = (xi + yi + zi) / 3, m2 = mr * mr + mi * mi
        const ar = xr - mr, ai = xi - mi, br = yr - mr, bi = yi - mi, cr = zr - mr, ci = zi - mi
        // (the arguments within 2e-4 of their mean, relative; compared as squares)
        if (Math.max(ar * ar + ai * ai, br * br + bi * bi, cr * cr + ci * ci) <= 4e-8 * m2) {
            // the series at mu: 1 − E2/10 + E3/14 + E2²/24 − 3·E2·E3/44, in 1/√mu;
            // X = (mu − x) / mu, Y = (mu − y) / mu, Z = −X − Y, E2 = XY − Z², E3 = XYZ
            const Xr = -(ar * mr + ai * mi) / m2, Xi = -(ai * mr - ar * mi) / m2
            const Yr = -(br * mr + bi * mi) / m2, Yi = -(bi * mr - br * mi) / m2
            const Zr = -Xr - Yr, Zi = -Xi - Yi
            const XYr = Xr * Yr - Xi * Yi, XYi = Xr * Yi + Xi * Yr
            const E2r = XYr - Zr * Zr + Zi * Zi, E2i = XYi - 2 * Zr * Zi
            const E3r = XYr * Zr - XYi * Zi, E3i = XYr * Zi + XYi * Zr
            const E22r = E2r * E2r - E2i * E2i, E22i = 2 * E2r * E2i
            const E23r = E2r * E3r - E2i * E3i, E23i = E2r * E3i + E2i * E3r
            const sr = 1 - E2r / 10 + E3r / 14 + E22r / 24 - 3 * E23r / 44
            const si =   - E2i / 10 + E3i / 14 + E22i / 24 - 3 * E23i / 44
            return rfOver(sr, si, mr, mi)
        }
        // the principal square roots (Re ≥ 0) of x, y and z, and λ = √x√y + √y√z + √z√x
        const rx = Math.sqrt(xr * xr + xi * xi), ry = Math.sqrt(yr * yr + yi * yi), rz = Math.sqrt(zr * zr + zi * zi)
        const sxr = Math.sqrt(Math.max(0, (rx + xr) / 2)), sx0 = Math.sqrt(Math.max(0, (rx - xr) / 2)), sxi = xi < 0 ? -sx0 : sx0
        const syr = Math.sqrt(Math.max(0, (ry + yr) / 2)), sy0 = Math.sqrt(Math.max(0, (ry - yr) / 2)), syi = yi < 0 ? -sy0 : sy0
        const szr = Math.sqrt(Math.max(0, (rz + zr) / 2)), sz0 = Math.sqrt(Math.max(0, (rz - zr) / 2)), szi = zi < 0 ? -sz0 : sz0
        const lr = (sxr * syr - sxi * syi) + (syr * szr - syi * szi) + (szr * sxr - szi * sxi)
        const li = (sxr * syi + sxi * syr) + (syr * szi + syi * szr) + (szr * sxi + szi * sxr)
        xr = (xr + lr) / 4; xi = (xi + li) / 4
        yr = (yr + lr) / 4; yi = (yi + li) / 4
        zr = (zr + lr) / 4; zi = (zi + li) / 4
    }
    rfOver(1, 0, (xr + yr + zr) / 3, (xi + yi + zi) / 3)
}
// (sr + i·si) / √(mr + i·mi) into rfRe, rfIm (the principal root)
function rfOver(sr:number, si:number, mr:number, mi:number) : void {
    const m = Math.sqrt(mr * mr + mi * mi)
    const qr = Math.sqrt(Math.max(0, (m + mr) / 2)), q0 = Math.sqrt(Math.max(0, (m - mr) / 2)), qi = mi < 0 ? -q0 : q0
    const d = qr * qr + qi * qi
    rfRe = (sr * qr + si * qi) / d; rfIm = (si * qr - sr * qi) / d
}

const THETA_TERMS = 8
const ABOVE = 1e-15            // the least height of a half-plane point over the real axis (RectangleMap.zeta)

/** The map of the disk onto the rectangle of an aspect ratio (width : height). */
export class RectangleMap
{
    readonly aspect : number
    readonly k      : number       // the modulus
    readonly K      : number       // K(k)
    readonly Kp     : number       // K(k')
    readonly q      : number       // the nome exp(−π K'/K)
    private  a      : number       // 1/√k: the scale of the half-plane
    private  t2     : number       // θ₂(0), θ₃(0)
    private  t3     : number

    constructor(aspect:number) {
        this.aspect = aspect
        const q = Math.exp(-Math.PI * 2 / aspect)                   // K'/K = 2 / aspect
        let t2 = 0, t3 = 1
        for (let n = 0; n < THETA_TERMS; n++) { t2 += Math.pow(q, (n + .5) * (n + .5)); if (n > 0) t3 += Math.pow(q, n * n) }
        t2 *= 2; t3 = 1 + 2 * (t3 - 1)
        this.q = q; this.t2 = t2; this.t3 = t3
        this.k = (t2 / t3) * (t2 / t3)
        this.K = ellipticK(this.k)
        this.Kp = ellipticK(Math.sqrt(1 - this.k * this.k))
        this.a = 1 / Math.sqrt(this.k)
    }

    /**
     * The half-plane point of a disk point: ζ = i·a·(1 + z) / (1 − z). Always above the real axis:
     * a point on the rim, or by rounding beyond it, would lie on the axis or below, where the map's
     * square roots take the other branch on one side (y −3 for a point of the bottom edge: deep in a
     * tree, with the root at radius 1, its stem and label went to the top; the user, 2026-12-26).
     */
    private zeta(z:C) : C {
        const d = (1 - z.re) * (1 - z.re) + z.im * z.im
        return { re: -2 * this.a * z.im / d, im: Math.max(ABOVE, this.a * (1 - z.re * z.re - z.im * z.im) / d) }
    }

    /** A disk point into the rectangle: x ∈ [−1, 1], y ∈ ±K'/2K (y grows toward the edge that z = 1 maps to). */
    map(z:C) : C {
        // w = ζ · RF(1 − ζ², 1 − k²ζ², 1), in real arithmetic (rf)
        const zt = this.zeta(z), tr = zt.re, ti = zt.im
        if (!isFinite(tr) || !isFinite(ti) || tr * tr + ti * ti > 1e16) return { re: 0, im: this.Kp / (2 * this.K) }
        const z2r = tr * tr - ti * ti, z2i = 2 * tr * ti, k2 = this.k * this.k
        rf(1 - z2r, -z2i, 1 - k2 * z2r, -k2 * z2i, 1, 0)
        return { re: (tr * rfRe - ti * rfIm) / this.K, im: (tr * rfIm + ti * rfRe - this.Kp / 2) / this.K }
    }

    /** A rectangle point back into the disk: ζ = sn(w, k) by the theta series, z = (ζ − i·a) / (ζ + i·a). */
    unmap(v:C) : C {
        const w = { re: v.re * this.K, im: v.im * this.K + this.Kp / 2 }
        const u = { re: Math.PI * w.re / (2 * this.K), im: Math.PI * w.im / (2 * this.K) }
        const q = this.q
        const t1 = { re: 0, im: 0 }, t4 = { re: 1, im: 0 }
        for (let n = 0; n < THETA_TERMS; n++) {
            const s = csin({ re: (2 * n + 1) * u.re, im: (2 * n + 1) * u.im }), f = (n % 2 ? -2 : 2) * Math.pow(q, (n + .5) * (n + .5))
            t1.re += f * s.re; t1.im += f * s.im
            if (n > 0) {
                const c = ccos({ re: 2 * n * u.re, im: 2 * n * u.im }), g = (n % 2 ? -2 : 2) * Math.pow(q, n * n)
                t4.re += g * c.re; t4.im += g * c.im
            }
        }
        const zt = cdiv(t1, t4)
        zt.re *= this.t3 / this.t2; zt.im *= this.t3 / this.t2
        return cdiv({ re: zt.re, im: zt.im - this.a }, { re: zt.re, im: zt.im + this.a })
    }

    /** The local scale |dw/dz| / K of the map at a disk point (view units per disk unit). */
    scale(z:C) : number {
        const zt = this.zeta(z)
        const d = (1 - z.re) * (1 - z.re) + z.im * z.im
        const z2 = cmul(zt, zt), k2 = this.k * this.k
        const f = cmul({ re: 1 - z2.re, im: -z2.im }, { re: 1 - k2 * z2.re, im: -k2 * z2.im })
        const s = 2 * this.a / d / Math.sqrt(cabs(f)) / this.K
        return isFinite(s) ? s : 0
    }

    /** The height of the rectangle in view units (its width is 2). */
    get height() : number { return this.Kp / this.K }
}
