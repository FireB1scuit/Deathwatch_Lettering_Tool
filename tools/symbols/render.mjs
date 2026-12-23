// Step 1 of 2: draws every source SVG large. Adapted from pauldron-forge/tools/chapters.
// Run it from a folder where Playwright is installed:
//   node <here>/render.mjs <wh40k-icon checkout> <game-icons icons.json> <work folder>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = createRequire(join(process.cwd(), 'x.js'))('@playwright/test')
const [repo, iconFile, out] = process.argv.slice(2), N = 1024
const icons = JSON.parse(readFileSync(iconFile, 'utf8')).icons
const list = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'symbols.txt'), 'utf8')
const ngon = (n, r1, r2, a0 = -90) => Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 ? r2 : r1, a = ((a0 + (i * 180) / n) * Math.PI) / 180; return `${(256 + r * Math.cos(a)).toFixed(1)},${(256 + r * Math.sin(a)).toFixed(1)}` }).join(' ')
const own = {
  disc: '<circle cx="256" cy="256" r="250"/>',
  halo: `<circle cx="256" cy="256" r="165" fill="none" stroke="#000" stroke-width="36"/>${Array.from({ length: 12 }, (_, i) => `<path transform="rotate(${i * 30} 256 256)" d="M232 82L256 ${i % 3 ? 26 : 0}L280 82Z"/>`).join('')}`,
  burst: `<polygon points="${ngon(12, 252, 205)}"/>`,
  shield: '<path d="M46 30H466V240C466 370 370 445 256 500C142 445 46 370 46 240Z"/>',
  // a skull bold enough to survive being tiny
  mask: '<path fill-rule="evenodd" d="M256 10C390 10 470 100 470 220C470 290 440 330 400 356V420H352V500H160V420H112V356C72 330 42 290 42 220C42 100 122 10 256 10ZM96 232C96 300 130 326 172 326C214 326 232 296 232 262C190 256 140 240 96 232ZM416 232C372 240 322 256 280 262C280 296 298 326 340 326C382 326 416 300 416 232Z"/>',
}
const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" color="#000">${body}</svg>`
const files = Object.fromEntries(Object.entries(own).map(([k, v]) => [k, wrap(v)]))
files.wings = readFileSync(`${repo}/src/svgs/human_imperium/astartes_legion/blood-angels.svg`, 'utf8')
for (const [, n] of list.matchAll(/w:([\w/-]+)/g)) files['w:' + n] = readFileSync(`${repo}/src/svgs/human_imperium/${n}.svg`, 'utf8')
for (const [, n] of list.matchAll(/g:([\w-]+)/g)) { if (!icons[n]) throw new Error('no icon ' + n); files['g:' + n] = wrap(icons[n].body) }
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage(), index = {}
for (const [key, svg] of Object.entries(files)) {
  const url = await p.evaluate(async ([svg, N]) => {
    // give it a pixel size, so it is drawn sharp
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, vb = (doc.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
    const w = vb[2] || parseFloat(doc.getAttribute('width')), h = vb[3] || parseFloat(doc.getAttribute('height')), k = N / Math.max(w, h)
    doc.setAttribute('width', w * k); doc.setAttribute('height', h * k)
    if (!vb[2]) doc.setAttribute('viewBox', `0 0 ${w} ${h}`)
    const im = new Image(); im.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(new XMLSerializer().serializeToString(doc)); await im.decode()
    const c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(im, 0, 0, w * k, h * k); return c.toDataURL('image/png')
  }, [svg, N]).catch((e) => { throw new Error(key + ' ' + e) })
  const f = `${Object.keys(index).length}.png`; index[key] = f
  writeFileSync(`${out}/${f}`, Buffer.from(url.split(',')[1], 'base64'))
}
writeFileSync(`${out}/index.json`, JSON.stringify(index))
console.log(Object.keys(index).length, 'drawn')
await b.close()
