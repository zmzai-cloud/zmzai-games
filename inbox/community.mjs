import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import yauzl from 'yauzl'
import mime from 'mime-types'
import { maxExpanded, maxEntries } from './budget.mjs'

const assetName = name => createHash('sha256').update(name.normalize('NFC')).digest('hex')
const extensions = new Set(('html htm css js mjs json wasm bin data txt xml csv glb gltf obj mtl ' +
  'png apng jpg jpeg webp gif avif bmp svg ico ktx2 atlas mp3 wav ogg m4a aac opus webm mp4 ' +
  'woff woff2 ttf otf').split(' '))
function allowed(name) {
  return name.length <= 512 && !/[\\\x00-\x1f?#:]/.test(name) &&
    name.split('/').every(part => part && !part.startsWith('.') && part !== '__MACOSX') &&
    extensions.has(extname(name).slice(1).toLowerCase())
}

// Names inside a ZIP never become server paths. Only addressable static resources
// are copied, with limits on both declared and actual decompressed bytes.
export async function unpack(dir) {
  const assets = join(dir, 'assets')
  await mkdir(assets, {mode:0o700})
  return readZip(dir, key => createWriteStream(join(assets, key), {flags:'wx', mode:0o600}))
}

// Offline verification consumes the same validated streams without extracting them.
export async function readZip(dir, destination) {
  const zip = await yauzl.openPromise(join(dir, 'upload.bin'), { strictFileNames:true })
  let size = 0
  const assets = join(dir, 'assets')
  try {
    if (zip.entryCount > maxEntries) throw Error('Too many entries')
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName
      if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.split('/').at(-1) === '.DS_Store') continue
      const kind = (entry.externalFileAttributes >>> 16) & 0o170000
      if (!allowed(name) || entry.isEncrypted() || (kind && kind !== 0o100000) ||
          size + entry.uncompressedSize > maxExpanded) throw Error('Invalid ZIP entry')
      const src = await zip.openReadStreamPromise(entry)
      const dest = destination(assetName(name))
      let checksum = 0
      await pipeline(src, async function* (chunks) {
        for await (const chunk of chunks) {
          size += chunk.length
          if (size > maxExpanded) throw Error('ZIP too large')
          checksum = crc32(chunk, checksum)
          yield chunk
        }
      }, dest)
      if (checksum !== entry.crc32) throw Error('Corrupt ZIP')
    }
    const index = await open(join(assets, assetName('index.html')), 'r')
    try {
      const {buffer} = await index.read(Buffer.alloc(8192))
      if (!/<(?:!doctype\s+html|html|head|body|script|canvas|div|style)\b/i.test(buffer.toString())) {
        throw Error('Missing HTML')
      }
    } finally { await index.close() }
    return {size, entries:zip.entryCount}
  } finally { zip.close() }
}

export function catalog(root, origin) {
  const items = new Map()
  function add({id, name, author, description, url, file, publishedAt}) {
    if (!publishedAt) return
    items.set(id, { id, name, author, description, publishedAt, type:file?.type ?? 'link',
      ...(url ? {url} : {}), playUrl:origin + '/#play/community-' + id })
  }

  async function serve(req, res) {
    const path = req.url.split('?')[0]
    if (!['GET','HEAD'].includes(req.method)) return false
    if (path === '/api/games') {
      const hidden = new Set(await readdir(join(root, '.hidden')))
      const games = [...items.values()].filter(game => !hidden.has(game.id))
        .sort((a,b) => b.publishedAt.localeCompare(a.publishedAt))
      res.end(JSON.stringify({ games }))
      return true
    }
    const match = /^\/api\/play\/([0-9a-f]{32})\/(.*)$/.exec(path)
    if (!match) return false
    const [,id,suffix] = match
    const game = items.get(id)
    if (!game || game.type === 'link') return false
    try { await stat(join(root, '.hidden', id)); return false }
    catch (err) { if (err.code !== 'ENOENT') throw err }
    let name
    try { name = decodeURIComponent(suffix || 'index.html') } catch { return false }
    if (!allowed(name) || (game.type === 'html' && name !== 'index.html')) return false
    const pathOnDisk = game.type === 'html' ? join(root,id,'upload.bin') : join(root,id,'assets',assetName(name))
    let info
    try { info = await stat(pathOnDisk) } catch { return false }
    const dest = req.headers['sec-fetch-dest']
    if (dest === 'document') {
      res.writeHead(302, {Location:game.playUrl}).end()
      return true
    }
    if (['worker','sharedworker','serviceworker','object','embed'].includes(dest)) return false
    const base = origin + '/api/play/' + id + '/'
    // Enforce an opaque origin even when a game URL is opened outside the lobby.
    const csp = [
      'sandbox allow-scripts', "default-src 'none'", "base-uri 'none'", "form-action 'none'",
      "frame-ancestors 'self'", "frame-src 'none'", "object-src 'none'", "worker-src 'none'",
      "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: " + base,
      "style-src 'unsafe-inline' " + base, 'connect-src ' + base,
      ...['img','media','font'].map(kind => kind + '-src data: blob: ' + base),
    ]
    res.setHeader('Content-Security-Policy', csp.join('; '))
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()')
    res.setHeader('Access-Control-Allow-Origin','*')
    res.setHeader('Content-Type',mime.contentType(extname(name).slice(1)) || 'application/octet-stream')
    res.setHeader('Content-Length',info.size)
    if (req.method === 'HEAD') res.end()
    else await pipeline(createReadStream(pathOnDisk), res)
    return true
  }
  return {add,serve}
}
