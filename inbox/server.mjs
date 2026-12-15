import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pipeline } from 'node:stream/promises'
import busboy from 'busboy'
import { catalog, unpack } from './community.mjs'

const MiB = 1024 * 1024
const maxFile = 32 * MiB
const maxBody = maxFile + 64 * 1024
const site = 'https://games.zmzai.cloud'
const fields = ['name', 'author', 'description', 'contact', 'url', 'rights']

class Rejection extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function check(ok, message, status = 400) {
  if (!ok) throw new Rejection(status, message)
}

function metadata(data, file) {
  check(data && typeof data === 'object' && !Array.isArray(data), '请提交一个 JSON 对象。')
  check(Object.keys(data).every(k => fields.includes(k)), '包含不支持的字段。')
  function text(key, label, max, required = true) {
    const value = data[key] ?? ''
    check(typeof value === 'string' && (!required || value.trim()) && value.length <= max &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value),
      '请检查' + label + '，最多 ' + max + ' 个字符。')
    return value.trim()
  }
  const name = text('name', '游戏名称', 50)
  const author = text('author', '作者署名', 40)
  const description = text('description', '玩法介绍', 600)
  const contact = text('contact', '联系方式', 120, false)
  const url = text('url', '游戏链接', 2048, false)
  check(data.rights === true || data.rights === 'true', '请确认有权授权公开发布。')
  check(Boolean(url) !== Boolean(file), '请选择上传一个游戏文件或提供一个 HTTPS 链接。')
  if (url) {
    let parsed
    try { parsed = new URL(url) } catch {}
    check(/^https:\/\/\S+$/i.test(url) && parsed?.hostname && !parsed.username && !parsed.password,
      '请使用不含账号密码的 HTTPS 链接。')
  }
  return { name, author, description, contact, url, file, rights: true }
}

async function parseForm(req, dir) {
  const values = Object.create(null)
  let file, failure, writing
  const fail = error => { failure ??= error }
  const invalid = () => fail(new Rejection(400, '请检查表单字段和附件数量。'))
  const tooLarge = () => fail(new Rejection(413, '文件不能超过 32 MB。'))
  let parser
  try {
    parser = busboy({ headers: req.headers, limits: {
      fileSize: maxFile + 1, files: 1, fields: fields.length, fieldSize: 8192, parts: 9,
    } })
  } catch { throw new Rejection(400, '无法识别上传表单。') }
  parser.on('field', (key, value, info) => {
    if (info.valueTruncated || !fields.includes(key) || key in values) return invalid()
    values[key] = value
  })
  parser.on('filesLimit', invalid).on('fieldsLimit', invalid).on('partsLimit', invalid)
  parser.on('file', (key, stream, info) => {
    const ext = /\.(html?|zip)$/i.exec(info.filename || '')?.[1].toLowerCase()
    if (key !== 'file' || !ext || file) {
      fail(new Rejection(400, '请上传一个 HTML 或 ZIP 文件。'))
      stream.on('error', invalid).resume()
      return
    }
    file = { type: ext === 'zip' ? 'zip' : 'html', bytes: 0 }
    const hash = createHash('sha256')
    const prefix = Buffer.alloc(8192)
    stream.on('limit', tooLarge)
    stream.on('data', chunk => {
      if (file.bytes < prefix.length) chunk.copy(prefix, file.bytes)
      file.bytes += chunk.length
      hash.update(chunk)
    })
    // Only the server chooses disk paths. The original ZIP is kept private.
    writing = pipeline(stream, createWriteStream(join(dir, 'upload.bin'), {flags:'wx', mode:0o600}))
      .then(() => {
        if (file.bytes > maxFile) return tooLarge()
        const valid = file.type === 'zip' ? prefix.readUInt32LE(0) === 0x04034b50 :
          /<(?:!doctype\s+html|html|head|body|script|canvas|div|style)\b/i.test(prefix.toString())
        if (!valid) return fail(new Rejection(400, '文件内容与格式不符，请检查后重试。'))
        file.sha256 = hash.digest('hex')
      }).catch(error => fail(error.code === 'ENOSPC' ? error : new Rejection(400, '未能接收完整文件。')))
  })
  let bytes = 0
  const onData = chunk => {
    bytes += chunk.length
    if (bytes > maxBody) {
      tooLarge()
      req.unpipe(parser)
      parser.destroy(new Error('body limit'))
    }
  }
  const onAbort = () => parser.destroy(new Error('aborted'))
  req.on('data', onData).on('aborted', onAbort)
  try {
    await new Promise((resolve, reject) => {
      parser.once('close', resolve).once('error', reject)
      req.pipe(parser)
    })
  } catch { invalid() }
  finally {
    req.off('data', onData).off('aborted', onAbort)
    await writing
  }
  if (failure) throw failure
  return metadata(values, file)
}

async function parseJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 16384, 'JSON 不能超过 16 KB。', 413)
    chunks.push(chunk)
  }
  let values
  try { values = JSON.parse(Buffer.concat(chunks).toString()) }
  catch { throw new Rejection(400, '无法解析 JSON。') }
  return metadata(values)
}

export async function inbox(root, { quota = 512 * MiB, minFree = 1024 * MiB, limit = 10, origin = site } = {}) {
  await mkdir(root, {recursive:true, mode:0o700})
  await mkdir(join(root, '.hidden'), {recursive:true, mode:0o700})
  const community = catalog(root,origin)
  let used = 0, count = 0, active = 0
  for (const name of await readdir(root)) {
    if (name.startsWith('.incoming-')) {
      await rm(join(root, name), {recursive:true})
    } else if (/^[a-f0-9]{32}$/.test(name)) {
      const entry = JSON.parse(await readFile(join(root, name, 'submission.json'), 'utf8'))
      community.add(entry)
      used += (entry.file?.bytes ?? 0) + (entry.expandedBytes ?? 0) + (entry.assetCount ?? 0) * 4096
      count++
    }
  }
  const attempts = new Map()
  const busy = '投稿箱暂时繁忙，请稍后再试。'
  const server = createServer({requestTimeout:180000, headersTimeout:10000}, async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    let dir, admitted = false
    try {
      if (await community.serve(req,res)) return
      check(req.url === '/api/submissions', '未找到接口。', 404)
      res.setHeader('Allow','POST')
      check(req.method === 'POST', '请使用 POST。', 405)
      check(!req.headers.origin || req.headers.origin === origin, '请从游戏大厅提交。', 403)
      const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
      const json = type === 'application/json'
      check(json || type === 'multipart/form-data', '请使用 JSON 或 multipart/form-data。', 415)
      check(Number(req.headers['content-length'] || 0) <= (json ? 16384 : maxBody), '投稿内容过大。', 413)
      check(active < 3 && count + active < 2000, busy, 503)
      const ip = req.headers['x-real-ip'] || req.socket.remoteAddress
      const now = Date.now()
      for (const [key, item] of attempts) if (item.until <= now) attempts.delete(key)
      const entry = attempts.get(ip) ?? { until: now + 3600000, hits: 0 }
      check(attempts.size < 10000 && entry.hits < limit, '投稿过于频繁，请一小时后重试。', 429)
      entry.hits++
      attempts.set(ip, entry)
      active++
      admitted = true
      const disk = await statfs(root)
      check(disk.bavail * disk.bsize > minFree + active * (maxBody + 64 * MiB), busy, 503)
      dir = await mkdtemp(join(root, '.incoming-'))
      const data = json ? await parseJson(req) : await parseForm(req, dir)
      const id = randomUUID().replaceAll('-', '')
      let expandedBytes = 0, assetCount = 0
      if (data.file?.type === 'zip') {
        try {
          const {size, entries} = await unpack(dir)
          expandedBytes = size
          assetCount = entries
        }
        catch {
          throw new Rejection(400, '请检查 ZIP，根目录需要 index.html，仅支持静态资源，解压后最多 64 MB、1024 项。')
        }
      }
      const publishedAt = new Date().toISOString()
      const submission = { id, submittedAt:publishedAt, publishedAt, expandedBytes, assetCount, ...data }
      await writeFile(join(dir, 'submission.json'), JSON.stringify(submission, null, 2), {mode:0o600})
      const bytes = (data.file?.bytes ?? 0) + expandedBytes + assetCount * 4096
      check(used + bytes <= quota, '附件空间已满，请改用链接投稿。', 507)
      used += bytes
      try { await rename(dir, join(root, id)) }
      catch (error) { used -= bytes; throw error }
      dir = null
      count++
      community.add(submission)
      res.writeHead(201).end(JSON.stringify({id, status:'published', playUrl:origin + '/#play/community-' + id}))
    } catch (error) {
      if (res.headersSent || res.destroyed) return
      const known = error instanceof Rejection
      if (!known) console.error('Submission error', error.code || error.name)
      res.writeHead(known ? error.status : 500).end(JSON.stringify({error:known ? error.message : busy}))
    } finally {
      if (dir) await rm(dir, {recursive:true,force:true}).catch(() => console.error('Cleanup failed'))
      if (admitted) active--
    }
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await inbox(process.env.STATE_DIRECTORY || '/var/lib/zmzai-games-inbox')
  server.listen(18437, '127.0.0.1')
}
