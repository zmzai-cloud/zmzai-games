import './check.mjs'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = join(root, 'dist')
rmSync(output, { recursive: true, force: true })
cpSync(join(root, 'public'), output, { recursive: true, preserveTimestamps: true })
cpSync(join(root, '.agents/skills/zmzai-games-publish/SKILL.md'), join(output, 'skill.md'))

// 仅针对这份离线 HTML。沿用原游戏选择加载时机的逻辑，其他游戏原样复制。
const dir = join(output, 'play', 'childhood-heroes')
const file = join(dir, 'index.html')
const { mtime } = statSync(file)
const raw = readFileSync(file, 'utf8')
const media = new Map()
const html = raw.replace(/data:(image\/webp|audio\/mpeg);base64,([a-zA-Z0-9+/=]+)/g,
  (url, type, payload) => {
    const data = Buffer.from(payload, 'base64')
    if (data.toString('base64') !== payload) throw new Error('媒体编码异常')
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 20)
    const path = 'media/' + hash + (type === 'image/webp' ? '.webp' : '.mp3')
    media.set(path, data)
    return path
  })
if (!media.size) throw new Error('没有找到童年英雄的内嵌资源，请检查源文件')
mkdirSync(join(dir, 'media'), {recursive: true})
for (const [path, data] of media) {
  writeFileSync(join(dir, path), data)
  utimesSync(join(dir, path), mtime, mtime)
}
// 避免构建时遗漏离线素材。
const restored = html.replace(/media\/[a-f0-9]{20}\.(mp3|webp)/g, (path, extension) => {
  const type = extension === 'mp3' ? 'audio/mpeg' : 'image/webp'
  return 'data:' + type + ';base64,' + readFileSync(join(dir, path)).toString('base64')
})
if (restored !== raw) throw new Error('离线资源校验失败')
writeFileSync(file, html)
utimesSync(file, mtime, mtime)
console.log('童年英雄网页入口', Buffer.byteLength(html), 'bytes，独立媒体文件', media.size)
