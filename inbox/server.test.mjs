import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  return {root,post}
}
test('JSON 投稿仅返回回执，无法从 API 读取投稿或联系方式', async t=>{
  const {root,post}=await setup(t)
  const response=await post(json({...link,contact:'private'}))
  assert.equal(response.status,201)
  const receipt=await response.json()
  assert.deepEqual(receipt,{id:receipt.id,status:'pending'})
  assert.match(receipt.id,/^[a-f0-9]{32}$/)
  const saved=JSON.parse(await readFile(join(root,receipt.id,'submission.json')))
  assert.equal(saved.contact,'private')
  assert.equal((await post({method:'GET'})).status,405)
  assert.equal((await post({method:'GET'},'/'+receipt.id)).status,404)
})
test('HTML 与 ZIP 只保存原始字节，拒绝错误格式、重复附件和链接混传',async t=>{
  const {root,post}=await setup(t)
  const html='<!doctype html><title>test</title>'
  for (const [value,name] of [[html,'a.html'],['PK\x03\x04test','b.zip']]) {
    const res=await post(upload(value,name))
    assert.equal(res.status,201)
    const {id}=await res.json()
    assert.equal(await readFile(join(root,id,'upload.bin'),'utf8'),value)
  }
  const double=upload(html,'hello.html')
  double.body.append('file',new Blob([html]),'second.html')
  for (const init of [double,upload('bad','a.zip'),upload(html,'a.exe'),upload(html,'a.html',link)]) {
    assert.equal((await post(init)).status,400)
  }
  assert.equal((await readdir(root)).filter(x=>!x.startsWith('.')).length,2)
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
