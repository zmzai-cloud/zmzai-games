import games from './games.js'

const $ = selector => document.querySelector(selector)
const featured = games[0]
const byId = new Map(games.map(game => [game.id, game]))
const nav = { home: '全部游戏', likes: '我的收藏', recent: '最近玩过' }
const search = $('input')
const player = $('#player')
const views = [...document.querySelectorAll('.views button')]
const key = 'zmzai.games.'
let page = 'home'
let frame
let lastFocus

function read(name, fallback) {
  try { return JSON.parse(localStorage.getItem(key + name)) ?? fallback }
  catch { return fallback }
}
function save(name, value) {
  try { localStorage.setItem(key + name, JSON.stringify(value)) }
  catch { /* 浏览器限制本地存储时，本次访问仍可继续。 */ }
}
function savedGames(name) {
  const value = read(name, [])
  return Array.isArray(value) ? value.filter(id => byId.has(id)) : []
}
const likes = new Set(savedGames('likes'))
const recent = new Set(savedGames('recent'))

function bindLike(button, id) {
  const liked = likes.has(id)
  button.setAttribute('aria-pressed', liked)
  button.title = liked ? '取消收藏' : '收藏游戏'
  button.setAttribute('aria-label', button.title + '「' + byId.get(id).name + '」')
  button.onclick = () => {
    if (likes.has(id)) likes.delete(id)
    else likes.add(id)
    save('likes', [...likes])
    render()
    if (!button.isConnected) {
      const next = $('.games .like') || $('#empty a')
      next.focus({preventScroll:true})
    }
  }
}

function card(game) {
  const item = $('#card').content.firstElementChild.cloneNode(true)
  item.querySelector('a').href = '#play/' + game.id
  item.querySelector('img').src = game.cover
  item.querySelector('h3').textContent = game.name
  item.querySelector('p').textContent = game.subtitle
  item.querySelector('small').textContent = [game.category, ...game.devices].join('  ·  ')
  bindLike(item.querySelector('button'), game.id)
  return item
}

function render() {
  const query = search.value.trim().toLowerCase()
  const pool = page === 'home' ? games : [...(page === 'likes' ? likes : recent)].reverse().map(id => byId.get(id))
  const matches = pool.filter(game =>
    [game.name, game.subtitle, game.category, ...game.devices].join(' ').toLowerCase().includes(query))
  $('.hero').hidden = page !== 'home' || !!query
  bindLike($('.hero .like'), featured.id)
  $('#heading').textContent = query ? '搜索结果' : nav[page]
  $('#total').textContent = matches.length
  $('.games').replaceChildren(...matches.map(card))
  $('#empty').hidden = matches.length > 0
  $('.views').hidden = !matches.length
  $('#empty p').textContent = query ? '没有找到相关游戏，试试其他关键词。' :
    page === 'likes' ? '还没有收藏的游戏，点一下爱心就能收藏。' : '还没有游玩记录，去大厅挑一款游戏吧。'
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
}

function setView(index) {
  $('.games').classList.toggle('rows', index === 1)
  views.forEach((button, i) => button.setAttribute('aria-pressed', index === i))
}
views.forEach((button, index) => button.onclick = () => {
  setView(index)
  save('view', index)
})
setView(read('view', 0) === 1 ? 1 : 0)

$('.track').src = featured.backdrop
$('.art').src = featured.artwork
$('h1').textContent = featured.name
$('.subtitle').textContent = featured.subtitle
$('.desc').textContent = featured.description
$('.start').href = '#play/' + featured.id
search.oninput = render
document.addEventListener('keydown', event => {
  if (player.hidden && event.key === '/' && document.activeElement !== search &&
      !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    search.focus()
  }
})

function launch(game) {
  lastFocus = document.activeElement
  $('#lobby').hidden = true
  player.hidden = false
  $('.toolbar a').href = '#' + page
  $('.toolbar strong').textContent = game.name
  $('.loading').hidden = false
  $('.loading').textContent = '正在加载游戏…'
  document.title = game.name + ' · ZMZAI Games'
  frame = document.createElement('iframe')
  frame.title = game.name
  frame.allow = 'fullscreen'
  frame.src = './play/' + game.id + '/'
  frame.onload = () => {
    if (!frame?.contentDocument?.querySelector('canvas,script')) {
      $('.loading').textContent = '加载失败，请刷新重试。'
      return
    }
    $('.loading').hidden = true
    frame.style.visibility = 'visible'
    frame.focus()
    recent.delete(game.id)
    recent.add(game.id)
    save('recent', [...recent])
  }
  player.append(frame)
}

const full = $('#fullscreen')
function updateFullscreen() {
  const active = !!document.fullscreenElement || player.classList.contains('expanded')
  full.title = active ? '退出全屏' : '全屏'
  full.setAttribute('aria-label', full.title)
  full.setAttribute('aria-pressed', active)
}
document.addEventListener('fullscreenchange', updateFullscreen)
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (player.classList.contains('expanded')) player.classList.remove('expanded')
    else await player.requestFullscreen()
  } catch {
    // iOS 或浏览器禁止原生全屏时，收起工具栏并保留退出按钮。
    player.classList.add('expanded')
  }
  updateFullscreen()
  frame?.focus()
}
function route() {
  const hash = location.hash.slice(1)
  const game = hash.startsWith('play/') && byId.get(hash.slice(5))
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  player.classList.remove('expanded')
  updateFullscreen()
  const returning = !!frame
  frame?.remove()
  frame = null
  if (game) return launch(game)
  player.hidden = true
  $('#lobby').hidden = false
  document.title = 'ZMZAI Games · 游戏大厅'
  const next = Object.hasOwn(nav, hash) ? hash : 'home'
  if (!returning || next !== page) search.value = ''
  page = next
  render()
  if (returning) {
    if (lastFocus?.isConnected) lastFocus.focus()
    else $('.games a')?.focus()
  }
}
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]')
  if (!link) return
  if (link.closest('.toolbar') && history.state?.fromLobby) {
    event.preventDefault()
    history.back()
  } else if (link.hash.startsWith('#play/') && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    event.preventDefault()
    history.pushState({fromLobby:true}, '', link.hash)
    route()
  } else if (link.hash === location.hash) route()
})
window.addEventListener('hashchange', route)
route()
