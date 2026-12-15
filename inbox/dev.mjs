import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { inbox } from './server.mjs'

const root = await mkdtemp(join(tmpdir(), 'games-dev-'))
const api = await inbox(root)
const dist = resolve('dist')
const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webp':'image/webp', '.mp3':'audio/mpeg', '.png':'image/png'}
createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    if (req.headers.origin === 'http://127.0.0.1:3035') delete req.headers.origin
    delete req.headers['x-real-ip']
    api.emit('request', req, res)
    return
  }
  const path = new URL(req.url,'http://127.0.0.1').pathname
  const file = resolve(dist, '.' + path + (path.endsWith('/') ? 'index.html' : ''))
  if (!file.startsWith(dist + sep)) return res.writeHead(404).end()
  res.setHeader('Content-Type', (types[extname(file)] || 'application/octet-stream') + (['.html','.css','.js'].includes(extname(file)) ? ';charset=utf-8' : ''))
  createReadStream(file).on('error', () => res.writeHead(404).end()).pipe(res)
}).listen(3035,'127.0.0.1',()=>console.log('http://127.0.0.1:3035/',root))
