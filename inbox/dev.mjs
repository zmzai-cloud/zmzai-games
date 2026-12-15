import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { inbox } from './server.mjs'

const root = await mkdtemp(join(tmpdir(), 'games-dev-'))
const api = await inbox(root, {origin:'http://127.0.0.1:3035'})
const dist = resolve('dist')
const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.md':'text/markdown', '.txt':'text/plain', '.webp':'image/webp', '.mp3':'audio/mpeg', '.png':'image/png'}
createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    delete req.headers['x-real-ip']
    api.emit('request', req, res)
    return
  }
  const path = new URL(req.url,'http://127.0.0.1').pathname
  const file = resolve(dist, '.' + path + (path.endsWith('/') ? 'index.html' : ''))
  if (!file.startsWith(dist + sep)) return res.writeHead(404).end()
  const type = types[extname(file)] || 'application/octet-stream'
  res.setHeader('Content-Type', type.startsWith('text/') ? type + ';charset=utf-8' : type)
  createReadStream(file).on('error', () => res.writeHead(404).end()).pipe(res)
}).listen(3035,'127.0.0.1',()=>console.log('http://127.0.0.1:3035/',root))
