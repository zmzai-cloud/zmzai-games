// Local maintenance only. Never start the server, follow links or print record data.
import { createHash } from 'node:crypto'
import {
  chmodSync, constants, copyFileSync, createReadStream, lstatSync, mkdirSync, readFileSync,
  readdirSync, realpathSync, renameSync, statfsSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  entryBytes, maxActive, maxEntries, maxExpanded, maxFile, maxSubmissions, minFreeBytes,
  quotaBytes, requiredFree, storageBytes,
} from './budget.mjs'

const idPattern = /^[a-f0-9]{32}$/
const shaPattern = /^[a-f0-9]{64}$/
class StorageError extends Error {}
function ensure(condition, code = 'invalid_layout') {
  if (!condition) throw new StorageError(code)
}

function directory(path) {
  ensure(lstatSync(path).isDirectory())
  return readdirSync(path).sort()
}

function regular(path, limit) {
  const info = lstatSync(path)
  ensure(info.isFile() && info.nlink === 1 && info.size <= limit)
  return info.size
}

async function sha256(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

export function capacity(count, usedBytes, freeBytes) {
  const alerts = {}
  if (count >= maxSubmissions * 0.8) alerts.count = count >= maxSubmissions ? 'critical' : 'warning'
  if (usedBytes >= quotaBytes * 0.8) alerts.quota = usedBytes >= quotaBytes ? 'critical' : 'warning'
  if (freeBytes <= requiredFree(maxActive)) alerts.disk = freeBytes <= requiredFree(1) ? 'critical' : 'warning'
  const levels = Object.values(alerts)
  const status = levels.includes('critical') ? 'critical' : levels.length ? 'warning' : 'ok'
  return {status, alerts, count, maxSubmissions, remainingSubmissions:Math.max(0, maxSubmissions - count),
    usedBytes, quotaBytes, remainingBytes:Math.max(0, quotaBytes - usedBytes), freeBytes, minFreeBytes}
}

function checkRecord(entry, id) {
  const {file, url, publishedAt, expandedBytes = 0, assetCount = 0} = entry
  const within = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ensure(entry.id === id && entry.rights === true && timestamp(entry.submittedAt) &&
    [entry.name,entry.author,entry.description].every(s => typeof s === 'string' && s.trim()) &&
    (publishedAt === undefined || timestamp(publishedAt)) &&
    within(expandedBytes, maxExpanded) && within(assetCount, maxEntries), 'invalid_record')
  if (file) {
    ensure(!url && ['html','zip'].includes(file.type) && within(file.bytes, maxFile) &&
      file.bytes > 0 && typeof file.sha256 === 'string' && shaPattern.test(file.sha256), 'invalid_record')
  } else {
    ensure(typeof url === 'string' && /^https:\/\/\S+$/i.test(url), 'invalid_record')
    const parsed = new URL(url)
    ensure(!parsed.username && !parsed.password, 'invalid_record')
  }
  // Earlier pending submissions had no publishedAt and no extracted files.
  const hasAssets = file?.type === 'zip' && Boolean(publishedAt || assetCount || expandedBytes)
  ensure(hasAssets ? assetCount > 0 && expandedBytes > 0 : !assetCount && !expandedBytes, 'invalid_record')
  return hasAssets
}

async function verifyAssets(dir, entry, record) {
  const {readZip} = await import('./community.mjs')
  const keys = directory(join(dir, 'assets'))
  ensure(keys.length <= entry.assetCount, 'invalid_assets')
  const hashes = new Map()
  let size = 0
  for (const key of keys) {
    ensure(shaPattern.test(key), 'invalid_assets')
    const path = join(dir, 'assets', key)
    size += regular(path, maxExpanded)
    ensure(size <= entry.expandedBytes, 'invalid_assets')
    const digest = await sha256(createReadStream(path))
    hashes.set(key, digest)
    record(join(entry.id, 'assets', key), digest)
  }
  ensure(size === entry.expandedBytes, 'invalid_assets')
  const zip = await readZip(dir, key => async chunks => {
    ensure(hashes.get(key) === await sha256(chunks), 'invalid_assets')
    hashes.delete(key)
  })
  ensure(!hashes.size && zip.entries === entry.assetCount && zip.size === size, 'invalid_assets')
}

async function inspect(root, deep) {
  const names = directory(root)
  const markers = new Set(directory(join(root, '.hidden')))
  const totals = {published:0, hidden:0, unpublished:0, incoming:0, hiddenBytes:0,
    originalBytes:0, expandedBytes:0, entryOverheadBytes:0}
  let usedBytes = 0, count = 0, metadataBytes = 0
  const files = [], dirs = ['.hidden']
  const tree = createHash('sha256').update('games-inbox-v1\n')
  function record(path, digest) {
    files.push(path)
    tree.update(path + '\0' + digest + '\n')
  }
  function smallFile(path, limit) {
    const source = join(root, path)
    regular(source, limit)
    const data = readFileSync(source)
    metadataBytes += data.length
    if (deep) record(path, createHash('sha256').update(data).digest('hex'))
    return data
  }
  for (const id of markers) {
    ensure(idPattern.test(id))
    smallFile(join('.hidden', id), 256)
  }
  for (const id of names) {
    if (id === '.hidden') continue
    if (id.startsWith('.incoming-')) {
      ensure(!deep, 'incoming_present')
      totals.incoming++
      continue
    }
    ensure(idPattern.test(id))
    const dir = join(root, id)
    const children = directory(dir)
    dirs.push(id)
    const data = smallFile(join(id, 'submission.json'), 64 * 1024)
    let entry, hasAssets
    try {
      entry = JSON.parse(data)
      hasAssets = checkRecord(entry, id)
    } catch { throw new StorageError('invalid_record') }
    const expected = ['submission.json']
    if (children.includes('reviewed')) {
      expected.push('reviewed')
      smallFile(join(id, 'reviewed'), 256)
    }
    if (entry.file) {
      expected.push('upload.bin')
      const original = join(dir, 'upload.bin')
      ensure(regular(original, maxFile) === entry.file.bytes, 'invalid_original')
      if (deep) {
        const digest = await sha256(createReadStream(original))
        ensure(digest === entry.file.sha256, 'invalid_original')
        record(join(id, 'upload.bin'), digest)
      }
    }
    if (hasAssets) {
      expected.push('assets')
      dirs.push(join(id, 'assets'))
      ensure(lstatSync(join(dir, 'assets')).isDirectory())
      if (deep) await verifyAssets(dir, entry, record)
    }
    ensure(children.length === expected.length && expected.every(name => children.includes(name)))
    count++
    const bytes = storageBytes(entry)
    usedBytes += bytes
    totals.originalBytes += entry.file?.bytes ?? 0
    totals.expandedBytes += entry.expandedBytes ?? 0
    totals.entryOverheadBytes += (entry.assetCount ?? 0) * entryBytes
    if (markers.delete(id)) {
      totals.hidden++
      totals.hiddenBytes += bytes
    } else if (entry.publishedAt) totals.published++
    else totals.unpublished++
  }
  ensure(!markers.size, 'orphan_marker')
  const {bavail, bsize} = statfsSync(root)
  const report = {...capacity(count, usedBytes, bavail * bsize), ...totals}
  const copyBytes = metadataBytes + totals.originalBytes + totals.expandedBytes
  return {report, dirs, files, copyBytes, digest:tree.digest('hex')}
}

// An exclusive private container keeps an interrupted copy out of the usable data path.
async function copyVerified(source, target, snapshot, backup) {
  const parent = realpathSync(dirname(target))
  const out = join(parent, basename(target))
  const project = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
  for (const path of [realpathSync(backup ? source : dirname(source)), project]) {
    ensure(out !== path && !out.startsWith(path + sep), 'unsafe_destination')
  }
  const {bavail, bsize} = statfsSync(parent)
  const {copyBytes, dirs, files, digest} = snapshot
  const estimate = copyBytes + (files.length + dirs.length + 3) * bsize
  ensure(bavail * bsize > minFreeBytes + estimate, 'low_space')
  mkdirSync(out, {mode:0o700})
  const stage = join(out, 'partial')
  mkdirSync(stage, {mode:0o700})
  for (const path of dirs) mkdirSync(join(stage, path), {mode:0o700})
  for (const path of files) {
    const dest = join(stage, path)
    copyFileSync(join(source, path), dest, constants.COPYFILE_EXCL)
    chmodSync(dest, 0o600)
  }
  const copy = await inspect(stage, true)
  ensure(copy.digest === digest, 'copy_mismatch')
  ensure(copy.report.freeBytes > minFreeBytes, 'low_space')
  if (backup) writeFileSync(join(out, 'SHA256'), digest + '\n', {flag:'wx',mode:0o600})
  renameSync(stage, join(out, 'data'))
  return copy.report
}

export async function storage(action, source, target) {
  ensure(['check','backup','verify','restore'].includes(action) && source &&
    Boolean(target) === ['backup','restore'].includes(action), 'usage')
  const input = resolve(source)
  if (action === 'check') return (await inspect(input, false)).report
  const backup = action === 'backup'
  const root = backup ? input : join(input, 'data')
  if (!backup) {
    const names = directory(input)
    ensure(names.length === 2 && names[0] === 'SHA256' && names[1] === 'data', 'invalid_snapshot')
    ensure(regular(join(input, 'SHA256'), 65) === 65, 'invalid_snapshot')
  }
  const snapshot = await inspect(root, true)
  if (!backup) {
    ensure(readFileSync(join(input, 'SHA256'), 'utf8') === snapshot.digest + '\n', 'snapshot_mismatch')
  }
  if (!target) return snapshot.report
  return copyVerified(root, resolve(target), snapshot, backup)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, source, target, ...extra] = process.argv.slice(2)
  try {
    ensure(!extra.length, 'usage')
    const report = await storage(action, source, target)
    console.log(JSON.stringify({action,...report}))
    if (action === 'check') process.exitCode = {ok:0, warning:1, critical:2}[report.status]
  } catch (error) {
    // Native filesystem, ZIP and JSON errors can contain private paths or content.
    const known = {EEXIST:'destination_exists', ENOENT:'missing_path', EACCES:'permission_denied', ENOSPC:'low_space'}
    const code = error instanceof StorageError ? error.message : known[error.code] ?? 'read_or_write_failed'
    console.error(JSON.stringify({error:code}))
    if (code === 'usage') console.error('node inbox/storage.mjs check ROOT | backup ROOT NEW | verify BACKUP | restore BACKUP NEW')
    process.exitCode = 3
  }
}
