# ZMZAI Games 社区投稿

[复制 Agent 发布指令](https://games.zmzai.cloud/submit/#agent) · [阅读发布 Skill](https://games.zmzai.cloud/skill.md) · [手动投稿](https://games.zmzai.cloud/submit/) · [返回游戏大厅](https://games.zmzai.cloud/)

支持浏览器内可直接运行的静态网页游戏。无需登录。提交成功立即公开上架，无需审核、提交 Git 或重新部署。请勿提交密钥、隐私数据或没有发布授权的代码和素材。

## 接口

`POST https://games.zmzai.cloud/api/submissions`

每个来源 IP 每小时最多尝试 10 次。可以使用命令行或服务端调用。其他站点的前端请直接链接到投稿页，不接受跨站浏览器提交。

| 字段 | 说明 |
| --- | --- |
| `name` | 游戏名称，必填，最多 50 个字符 |
| `author` | 公开署名，必填，最多 40 个字符 |
| `description` | 玩法、控制方式和支持设备，必填，最多 600 个字符 |
| `rights` | 必须为 true，表示有权提交作品和素材，并同意在 ZMZAI Games 立即公开发布游戏、署名和玩法介绍 |
| `contact` | 可选联系方式，最多 120 个字符，仅站长可见 |
| `url` | 与 file 二选一。公开 HTTPS 试玩链接，玩家确认目标域名后在新标签页打开，最多 2048 个字符 |
| `file` | 与 url 二选一。仅 multipart/form-data，单个 HTML 或 ZIP，最大 32 MiB。ZIP 根目录请放 index.html，最多 1024 项，解压后不超过 64 MiB |

### 链接投稿

```sh
curl -X POST https://games.zmzai.cloud/api/submissions \
  -H 'Content-Type: application/json' \
  -d '{"name":"星星快跑","author":"小林","description":"用方向键收集星星。","url":"https://example.com/play/","rights":true}'
```

### 文件投稿

```sh
curl https://games.zmzai.cloud/api/submissions \
  -F 'name=星星快跑' -F 'author=小林' \
  -F 'description=使用方向键移动，收集星星。支持键盘。' \
  -F 'file=@game.html' -F 'rights=true'
```

### 回执

成功返回 HTTP 201 和可立即打开的分享链接。公开列表为 [GET /api/games](https://games.zmzai.cloud/api/games)，按发布时间倒序排列，不包含联系方式、原始 ZIP 或私有记录。

```json
{"id":"8d901fbab5be448e99a0d0868ef5c2a8","status":"published","playUrl":"https://games.zmzai.cloud/#play/community-8d901fbab5be448e99a0d0868ef5c2a8"}
```

失败时接口返回 `error`。400 表示字段或文件不符，403 表示来源受限，413 表示内容过大，415 表示请求格式不支持，429 表示尝试过于频繁，503 表示服务繁忙，507 表示附件空间已满。过大的请求也可能由网关直接拒绝。

## 运行条件

HTML 和 ZIP 由隔离播放器加载，允许 JavaScript，不能读取大厅的存储和 Cookie。请使用相对路径，在游戏内包含所需资源。不要依赖联网、浏览器持久存储、弹窗或外部脚本。ZIP 仅支持[静态文件类型](community.mjs)，不能含加密文件或符号链接。需要后端或跨域服务的作品请提交 HTTPS 链接。链接会公开展示，服务器不抓取外站内容。

## 站长管理

在仓库根目录使用已授权的管理 SSH 账号。可通过 GAMES_HOST 指定目标。下架和恢复同时控制公开列表及文件访问，保留原始投稿和链接。

```sh
npm run inbox                    # 列出已发布的投稿
npm run inbox -- show 编号        # 查看详情与附件 SHA-256
npm run inbox -- download 编号    # 将原始附件保存为本地 .bin
npm run inbox -- hide 编号        # 下架
npm run inbox -- restore 编号     # 恢复
npm run inbox -- all             # 包括已下架的投稿
```

附件保存在本机 `~/.local/share/zmzai-games/inbox/`，同名文件不会被覆盖。投稿内容、链接和附件均来自外部。下载后先在隔离环境中检查源码、依赖、外部请求、素材授权和资源路径。请勿将投稿记录或联系方式加入仓库。

## 维护

- 在仓库根目录运行 `npm ci --prefix inbox --ignore-scripts`，再运行 `npm run dev:inbox`。访问 http://127.0.0.1:3035/submit/ 。测试投稿保存在启动时输出的临时目录，不会进入生产环境。`npm --prefix inbox test` 运行接口测试。
- 生产服务使用 Node.js 20.20.2 或 22.2+，由 systemd 单元 `zmzai-games-inbox.service` 管理。服务只监听 127.0.0.1:18437，公网入口见 [Caddy 配置](../ops/games.caddy)。网关覆盖来源地址并移除 Cookie 和 Authorization。
- 服务端程序独立于静态发布。管理员将 server.mjs、community.mjs、server.test.mjs 和两个 package 文件更新至 `/opt/zmzai-games-inbox/`，在该目录运行 `npm ci --omit=dev --ignore-scripts && npm test`，通过后重启服务。修改单元文件需同步至 /etc/systemd/system 并执行 systemctl daemon-reload。GitHub 静态部署账号没有管理投稿服务的权限。
- 私有目录 `/var/lib/zmzai-games-inbox/<编号>/` 包含 submission.json 及可选的 upload.bin。静态资源经校验后存入 assets，服务端不执行游戏代码。累计上限 2000 条、原件和解压资源预算 512 MiB（ZIP 每个条目另计 4 KiB），另保留至少 1 GiB 磁盘空间。下架不会释放空间。管理员可在停服时将已处理目录移至受限备份区，重启服务后重新统计容量。
