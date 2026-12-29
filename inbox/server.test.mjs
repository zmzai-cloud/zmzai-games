import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { inbox } from './server.mjs'
import { capacity, storage } from './storage.mjs'
import { quotaBytes, requiredFree } from './budget.mjs'

const valid = {name:'试跑', author:'开发者', description:'按方向键移动', rights:true}
const link = {...valid, url:'https://example.org/game/'}
function upload(content, fileName, data = valid) {
  const form = new FormData()
  for (const [key, value] of Object.entries(data)) form.append(key,value)
  form.append('file', new Blob([content]),fileName)
  return {method:'POST',body:form}
}
function json(body) {
  return { method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body) }
}
async function setup(t, options={}, existing) {
  const root = existing ?? await mkdtemp(join(tmpdir(),'games-test-'))
  const server = await inbox(root, {minFree:0, ...options})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const stop = async () => {
    if (!server.listening) return
    const closed = new Promise(resolve=>server.close(resolve))
    server.closeAllConnections()
    await closed
  }
  t.after(async()=>{
    await stop()
    if (!existing) await rm(root,{recursive:true})
  })
  const post = (init, suffix='') => fetch('http://127.0.0.1:'+server.address().port+'/api/submissions'+suffix,init)
  const get = path => fetch('http://127.0.0.1:'+server.address().port+path)
  return {root,post,get,stop}
}
test('链接立即上架，联系方式不进入公开列表，投稿原件保持私有', async t=>{
  const {root,post,get}=await setup(t)
  const response=await post(json({...link,contact:'private'}))
  assert.equal(response.status,201)
  const receipt=await response.json()
  assert.deepEqual(receipt,{id:receipt.id,status:'published',playUrl:'https://games.zmzai.cloud/#play/community-'+receipt.id})
  const {games}=await (await get('/api/games')).json()
  assert.equal(games.length,1)
  assert.equal(games[0].url,link.url)
  assert.equal(games[0].playUrl,receipt.playUrl)
  assert.equal(games[0].contact,undefined)
  assert.equal(games[0].file,undefined)
  assert.match(receipt.id,/^[a-f0-9]{32}$/)
  const saved=JSON.parse(await readFile(join(root,receipt.id,'submission.json')))
  assert.equal(saved.contact,'private')
  assert.equal((await post({method:'GET'})).status,405)
  assert.equal((await post({method:'GET'},'/'+receipt.id)).status,404)
})
test('HTML 发布到隔离播放器，拒绝错误格式、重复附件和链接混传',async t=>{
  const {root,post,get}=await setup(t)
  const html='<!doctype html><title>test</title>'
  for (const [value,name] of [[html,'a.html']]) {
    const res=await post(upload(value,name))
    assert.equal(res.status,201)
    const {id}=await res.json()
    assert.equal(await readFile(join(root,id,'upload.bin'),'utf8'),value)
    const page=await get('/api/play/'+id+'/')
    assert.equal(await page.text(),value)
    assert.match(page.headers.get('content-security-policy'),/sandbox allow-scripts;/)
    assert.equal((await get('/api/play/'+id+'/submission.json')).status,404)
  }
  const double=upload(html,'hello.html')
  double.body.append('file',new Blob([html]),'second.html')
  for (const init of [double,upload('PK\x03\x04test','b.zip'),upload('bad','a.zip'),upload(html,'a.exe'),upload(html,'a.html',link)]) {
    assert.equal((await post(init)).status,400)
  }
  assert.equal((await readdir(root)).filter(x=>!x.startsWith('.')).length,1)
})
test('检查必填字段、授权、链接、请求来源和提交频率',async t=>{
  const {post}=await setup(t,{limit:5})
  for (const data of [{...link,rights:false},{...link,author:''},{...link,url:'http://example.org'},valid]) {
    assert.equal((await post(json(data))).status,400)
  }
  const bad=json(link)
  bad.headers.Origin='https://example.org'
  assert.equal((await post(bad)).status,403)
  assert.equal((await post(json(link))).status,201)
  assert.equal((await post(json(link))).status,429)
})
test('限制负载和持久存储，配额不足仍能提交链接', async t=>{
  const {post}=await setup(t,{quota:8})
  assert.equal((await post(json({...link, name:'x'.repeat(20000)}))).status,413)
  assert.equal((await post(upload('<html>test','a.html'))).status,507)
  assert.equal((await post(json(link))).status,201)
})

function zip(files) {
  return execFileSync('python3', ['-c', `
import sys, json, zipfile, io
data=io.BytesIO()
with zipfile.ZipFile(data,'w',compression=zipfile.ZIP_DEFLATED) as archive:
    for name,content in json.load(sys.stdin).items():
        archive.writestr(name,content)
sys.stdout.buffer.write(data.getvalue())`], {input:JSON.stringify(files)})
}
test('ZIP 资源可加载，下架和恢复即时生效，重启后保留发布记录', async t=>{
  const {root,post,get}=await setup(t)
  const index='<html><script src="js/play.js"></script></html>'
  const file=zip({'index.html':index,'js/play.js':'console.log(1)'})
  const response=await post(upload(file,'game.zip'))
  assert.equal(response.status,201)
  const {id}=await response.json()
  const path='/api/play/'+id+'/'
  assert.equal(await (await get(path)).text(),index)
  const script=await get(path+'js/play.js')
  assert.match(script.headers.get('content-type'),/javascript/)
  assert.equal(await script.text(),'console.log(1)')
  const marker=join(root,'.hidden',id)
  await writeFile(marker,'')
  assert.equal((await get(path)).status,404)
  assert.deepEqual((await (await get('/api/games')).json()).games,[])
  await unlink(marker)
  assert.equal((await get(path)).status,200)
  const restarted=await inbox(root)
  await new Promise(resolve=>restarted.listen(0,'127.0.0.1',resolve))
  t.after(()=>{restarted.close();restarted.closeAllConnections()})
  const base='http://127.0.0.1:'+restarted.address().port
  assert.equal((await (await fetch(base+'/api/games')).json()).games[0].id,id)
  assert.equal(await (await fetch(base+path)).text(),index)
})
test('缺少入口或包含非静态资源的 ZIP 不会留在目录中', async t=>{
  const {post,get}=await setup(t)
  for (const files of [{'index.txt':'test'},{'index.html':'<html>','bad.exe':'test'}]) {
    assert.equal((await post(upload(zip(files),'a.zip'))).status,400)
  }
  assert.deepEqual((await (await get('/api/games')).json()).games,[])
})

test('容量预警按条数、附件预算和服务的磁盘预留边界分别判断',()=>{
  const free = requiredFree(3) + 1
  const warn = Math.ceil(512 * 1024 * 1024 * .8)
  assert.equal(capacity(1599,warn-1,free).status,'ok')
  assert.deepEqual(capacity(1600,warn,free-1).alerts,{count:'warning',quota:'warning',disk:'warning'})
  assert.deepEqual(capacity(2000,quotaBytes,requiredFree(1)).alerts,
    {count:'critical',quota:'critical',disk:'critical'})
  assert.equal(capacity(0,0,1024**3).status,'critical')
})

async function temporaryStorage(t) {
  const folder = await mkdtemp(join(tmpdir(),'games-storage-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  return {backup:join(folder,'backup'), restored:join(folder,'restored')}
}

test('下架仍占预算，私有备份还原后列表、资源和限额保持一致',async t=>{
  const {backup,restored} = await temporaryStorage(t)
  const {post,root,stop} = await setup(t)
  const html = '<html>local test</html>'
  const text = 'local bytes'
  const original = zip({'index.html':html,'dir/':'','dir/info.txt':text,'.DS_Store':'ignored'})
  const linkId = (await (await post(json({...link,contact:'fictional-private'}))).json()).id
  const pageId = (await (await post(upload(html,'test.html'))).json()).id
  const zipId = (await (await post(upload(original,'test.zip'))).json()).id
  await stop()
  const before = await storage('check',root)
  assert.equal(before.published,3)
  assert.equal(before.originalBytes,original.length + html.length)
  assert.equal(before.expandedBytes,html.length + text.length)
  assert.equal(before.entryOverheadBytes,4 * 4096)
  const marker = join('.hidden',zipId)
  await writeFile(join(root,marker),'2026-01-01T00:00:00.000Z')
  const hidden = await storage('check',root)
  assert.equal(hidden.count,3)
  assert.equal(hidden.published,2)
  assert.equal(hidden.hidden,1)
  assert.equal(hidden.usedBytes,before.usedBytes)
  assert.equal(hidden.hiddenBytes,original.length + html.length + text.length + 4 * 4096)
  assert.equal(hidden.usedBytes,hidden.hiddenBytes + html.length)
  assert(!JSON.stringify(hidden).includes(zipId))
  assert(!JSON.stringify(hidden).includes('fictional-private'))

  await storage('backup',root,backup)
  assert.equal((await storage('verify',backup)).hidden,1)
  await assert.rejects(storage('backup',root,join(root,'copy')),/unsafe_destination/)
  await assert.rejects(storage('restore',backup,join(backup,'copy')),/unsafe_destination/)
  await assert.rejects(storage('restore',backup,root),{code:'EEXIST'})
  const restoredReport = await storage('restore',backup,restored)
  assert.equal(restoredReport.usedBytes,hidden.usedBytes)
  const data = join(restored,'data')
  assert.equal((await stat(data)).mode & 0o777,0o700)
  assert.equal((await stat(join(data,zipId,'upload.bin'))).mode & 0o777,0o600)
  const assets = await readdir(join(root,zipId,'assets'))
  assert.equal(assets.length,2)
  for (const path of [marker, ...[linkId,pageId,zipId].map(id=>join(id,'submission.json')),
    join(zipId,'upload.bin'),join(pageId,'upload.bin'), ...assets.map(key=>join(zipId,'assets',key))]) {
    assert.deepEqual(await readFile(join(data,path)),await readFile(join(root,path)))
  }

  const local = await setup(t,{quota:hidden.usedBytes},data)
  const listing = await (await local.get('/api/games')).json()
  assert.deepEqual(listing.games.map(g=>g.id).sort(),[linkId,pageId].sort())
  assert(!JSON.stringify(listing).includes('fictional-private'))
  assert.equal(await (await local.get('/api/play/'+pageId+'/')).text(),html)
  const path = '/api/play/'+zipId+'/'
  assert.equal((await local.get(path)).status,404)
  assert.equal((await local.get(path+'dir/info.txt')).status,404)
  assert.equal((await local.post(upload(html,'full.html'))).status,507)
  await unlink(join(data,marker))
  assert.equal(await (await local.get(path+'dir/info.txt')).text(),text)
  assert.equal((await storage('check',data)).usedBytes,hidden.usedBytes)
  assert.equal((await storage('verify',backup)).hidden,1)
})

test('恢复前拒绝丢失的下架标记、同长度篡改、软链接和损坏记录，错误不泄露投稿',async t=>{
  const {backup,restored} = await temporaryStorage(t)
  const {root,post,stop} = await setup(t)
  const file = zip({'index.html':'<html>test'})
  const {id} = await (await post(upload(file,'game.zip'))).json()
  await stop()
  await writeFile(join(root,'.hidden',id),'')
  await storage('backup',root,backup)
  const dir = join(backup,'data',id)
  const marker = join(backup,'data','.hidden',id)
  await unlink(marker)
  await assert.rejects(storage('restore',backup,restored),/snapshot_mismatch/)
  await assert.rejects(stat(restored),{code:'ENOENT'})
  await writeFile(marker,'')
  const asset = join(dir,'assets',(await readdir(join(dir,'assets')))[0])
  await writeFile(asset,'<html>oops')
  await assert.rejects(storage('verify',backup),/invalid_assets/)
  await writeFile(asset,'<html>test')
  const original = join(dir,'upload.bin')
  await writeFile(original,Buffer.alloc(file.length))
  await assert.rejects(storage('verify',backup),/invalid_original/)
  await unlink(original)
  await symlink(join(root,id,'upload.bin'),original)
  await assert.rejects(storage('verify',backup),/invalid_layout/)
  await unlink(original)
  await writeFile(original,file)
  const record = join(dir,'submission.json')
  const entry = JSON.parse(await readFile(record))
  await writeFile(record,JSON.stringify({...entry,contact:'fictional-private'}))
  await assert.rejects(storage('verify',backup),/snapshot_mismatch/)
  await writeFile(record,'fictional-private')
  const cli = fileURLToPath(new URL('./storage.mjs',import.meta.url))
  const result = spawnSync(process.execPath,[cli,'verify',backup],{encoding:'utf8'})
  assert.equal(result.status,3)
  assert.equal(result.stdout,'')
  assert.deepEqual(JSON.parse(result.stderr),{error:'invalid_record'})
})

test('只读检查不清理临时投稿，不把旧待审记录上架，拒绝缺少下架目录的副本',async t=>{
  const {backup,restored} = await temporaryStorage(t)
  const {root,stop} = await setup(t)
  await stop()
  const incoming = join(root,'.incoming-example')
  await mkdir(incoming)
  assert.equal((await storage('check',root)).incoming,1)
  await assert.rejects(storage('backup',root,backup),/incoming_present/)
  assert((await stat(incoming)).isDirectory())
  await rm(incoming,{recursive:true})
  const id = 'c'.repeat(32)
  await mkdir(join(root,id))
  await writeFile(join(root,id,'submission.json'),JSON.stringify({...link,id,submittedAt:new Date().toISOString()}))
  await writeFile(join(root,id,'reviewed'),'')
  await storage('backup',root,backup)
  assert.equal((await storage('restore',backup,restored)).unpublished,1)
  const local = await setup(t,{},join(restored,'data'))
  assert.deepEqual((await (await local.get('/api/games')).json()).games,[])
  await rm(join(backup,'data','.hidden'),{recursive:true})
  await assert.rejects(storage('verify',backup),{code:'ENOENT'})
})
