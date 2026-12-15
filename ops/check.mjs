import { statSync } from 'node:fs'
import assert from 'node:assert/strict'
import games from '../public/games.js'

assert(games.length > 0, '至少需要一款游戏')
const ids = new Set()
for (const game of games) {
  const { id, name, subtitle, category, description, cover, artwork, backdrop, devices } = game
  assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && !ids.has(id), '检查游戏 ID ' + id)
  ids.add(id)
  for (const field of [name, subtitle, category, description, ...devices]) assert(field.trim())
  for (const path of [cover, artwork, backdrop, 'play/' + id + '/index.html']) {
    assert(!path.includes('..') && /^(assets|play)\//.test(path))
    const info = statSync(new URL('../public/' + path, import.meta.url))
    assert(info.isFile() && info.size, path)
  }
}
console.log('游戏目录校验通过', [...ids])
