import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { inbox } from './server.mjs'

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
async function setup(t, options={}) {
  const root = await mkdtemp(join(tmpdir(),'games-test-'))
  const server = await inbox(root, {minFree:0, ...options})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{
    server.close()
    server.closeAllConnections()
    await rm(root,{recursive:true})
  })
  const post = (init, suffix='') => fetch('http://127.0.0.1:'+server.address().port+'/api/submissions'+suffix,init)
  const get = path => fetch('http://127.0.0.1:'+server.address().port+path)
  return {root,post,get}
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
