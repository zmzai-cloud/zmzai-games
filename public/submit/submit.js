const $ = selector => document.querySelector(selector)
const form = $('#entry')
const fields = form.elements
const submit = $('#send')
const drop = $('#drop')
const error = $('#error')
const maxSize = 32 * 1024 * 1024
const copyPrompt = $('#copy-prompt')
copyPrompt.hidden = false
copyPrompt.onclick = async () => {
  const prompt = $('#prompt')
  try {
    await navigator.clipboard.writeText(prompt.textContent)
    copyPrompt.textContent = '已复制'
  } catch {
    $('#instructions').open = true
    window.getSelection().selectAllChildren(prompt)
    copyPrompt.textContent = '请手动复制'
  }
}

function setMode() {
  const uploading = fields.method.value === 'file'
  fields.url.disabled = $('#link').hidden = uploading
  fields.file.disabled = drop.hidden = !uploading
  error.hidden = true
}

function showFile() {
  const file = fields.file.files[0]
  $('#filename').textContent = file ? file.name : '点击选择或拖入游戏文件'
  const invalid = file && (!file.size || file.size > maxSize || !/\.(html?|zip)$/i.test(file.name))
  fields.file.setCustomValidity(invalid ? '请选择不超过 32 MB 的 HTML 或 ZIP 文件。' : '')
  error.textContent = fields.file.validationMessage
  error.hidden = !invalid
}
for (const radio of fields.method) radio.onchange = setMode
fields.file.onchange = showFile
drop.ondragover = event => { event.preventDefault(); drop.classList.add('over') }
drop.ondragleave = () => drop.classList.remove('over')
drop.ondrop = event => {
  event.preventDefault()
  drop.classList.remove('over')
  if (event.dataTransfer.files.length !== 1) {
    error.textContent = '请一次拖入一个文件。'
    error.hidden = false
    fields.file.value = ''
    $('#filename').textContent = '点击选择或拖入游戏文件'
    return
  }
  fields.file.files = event.dataTransfer.files
  showFile()
}

form.onsubmit = async event => {
  event.preventDefault()
  if (submit.disabled) return
  const data = new FormData(form)
  data.delete('method')
  error.hidden = true
  form.inert = true
  submit.disabled = true
  submit.textContent = '正在发布…'
  try {
    const response = await fetch(form.action, {method:'POST',body:data,credentials:'omit'})
    const result = await response.json().catch(() => null)
    if (response.status !== 201 || result?.status !== 'published' || !/^[a-f0-9]{32}$/.test(result.id)) {
      error.textContent = result?.error || (response.status === 413 ? '文件过大，请使用链接投稿。' : '投稿服务暂时不可用，请稍后重试。')
      error.hidden = false
      return
    }
    $('#game').textContent = data.get('name').trim()
    const url = new URL('../#play/community-' + result.id, location.href).href
    $('#share').textContent = url
    $('#share').href = $('#open-game').href = url
    $('#copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url)
        $('#copy').textContent = '已复制'
      } catch {
        const selection = window.getSelection()
        selection.selectAllChildren($('#share'))
        $('#copy').textContent = '链接已选中，请手动复制'
      }
    }
    form.reset()
    form.hidden = true
    $('#agent').hidden = true
    $('#success').hidden = false
    $('#success').focus()
  } catch {
    error.textContent = '无法确认是否提交成功，请检查网络。'
    error.hidden = false
  } finally {
    form.inert = false
    submit.disabled = false
    submit.textContent = '立即发布 →'
  }
}
function openDocs() {
  if (location.hash === '#agent' && !$('#agent').hidden) {
    $('#instructions').open = true
    $('#agent').scrollIntoView()
  }
  if (location.hash === '#api') {
    $('#api').open = true
    $('#api').scrollIntoView()
  }
}
window.addEventListener('hashchange', openDocs)
openDocs()
setMode()
submit.disabled = false
