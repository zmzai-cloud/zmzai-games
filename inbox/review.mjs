// Local operator tool. It runs this same trusted script on the server over SSH.
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync, openSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { createReadStream } from 'node:fs'

const [action = 'list', id = ''] = process.argv.slice(2)
const pattern = /^[a-f0-9]{32}$/
if (!(['list','all'].includes(action) && !id) &&
    !(['show','download','archive'].includes(action) && pattern.test(id))) {
  console.error('npm run inbox -- list | all | show <id> | download <id> | archive <id>')
  process.exit(1)
}
if (process.env.GAMES_REVIEW_REMOTE !== '1') {
  let output
  if (action === 'download') {
    const folder = join(homedir(), '.local/share/zmzai-games/inbox')
    mkdirSync(folder, {recursive:true, mode:0o700})
    output = join(folder, id + '.bin')
  }
  const fd = output && openSync(output, 'wx', 0o600)
  const result = spawnSync('ssh', [
    '-T', '-o', 'BatchMode=yes', process.env.GAMES_HOST || 'root@149.88.84.189',
    'GAMES_REVIEW_REMOTE=1 node --input-type=module - ' + action + ' ' + id,
  ], {input:readFileSync(new URL(import.meta.url)),stdio:['pipe',fd ?? 'inherit','inherit']})
  if (fd !== undefined) closeSync(fd)
  if (result.status !== 0) {
    if (output) console.error('下载未完成，请检查本地文件', output)
    process.exit(1)
  }
  if (output) console.log('已保存待审文件', output)
} else {
  const root = '/var/lib/zmzai-games-inbox'
  const path = (key,file) => join(root,key,file)
  const read = key => JSON.parse(readFileSync(path(key,'submission.json'),'utf8'))
  const reviewed = key => existsSync(path(key,'reviewed'))
  if (!id) {
    const items = readdirSync(root).filter(key => pattern.test(key) && (action === 'all' || !reviewed(key)))
      .map(key => ({...read(key), id:key})).sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt))
    if (!items.length) console.log('暂无投稿')
    for (const item of items) {
      console.log(item.submittedAt, item.id, reviewed(item.id) ? '已归档' : '待审核',
        JSON.stringify(item.name), JSON.stringify(item.author), item.file?.type || '链接')
    }
  } else if (!existsSync(path(id,'submission.json'))) {
    console.error('找不到投稿编号')
    process.exit(1)
  } else if (action === 'show') {
    console.log(JSON.stringify({...read(id),archived:reviewed(id)},null,2))
  } else if (action === 'archive') {
    if (!reviewed(id)) writeFileSync(path(id,'reviewed'),new Date().toISOString(),{flag:'wx',mode:0o600})
    console.log('已归档',id)
  } else if (!read(id).file) {
    console.error('此投稿只有链接，请使用 show 查看')
    process.exit(1)
  } else {
    await pipeline(createReadStream(path(id,'upload.bin')), process.stdout)
  }
}
