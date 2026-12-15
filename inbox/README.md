# ZMZAI Games 社区投稿

[打开投稿页](https://games.zmzai.cloud/submit/) · [返回游戏大厅](https://games.zmzai.cloud/)

支持浏览器内可直接运行的静态网页游戏。无需登录。站长审核通过后才会收录，投稿不触发部署。请勿提交密钥、隐私数据或没有发布授权的代码和素材。

## 接口

`POST https://games.zmzai.cloud/api/submissions`

每个来源 IP 每小时最多尝试 10 次。可以使用命令行或服务端调用。其他站点的前端请直接链接到投稿页，不接受跨站浏览器提交。

| 字段 | 说明 |
| --- | --- |
| `name` | 游戏名称，必填，最多 50 个字符 |
| `author` | 公开署名，必填，最多 40 个字符 |
| `description` | 玩法、控制方式和支持设备，必填，最多 600 个字符 |
| `rights` | 必须为 true，表示有权提交作品和素材，并同意通过审核后在 ZMZAI Games 及 GitHub 公开仓库发布 |
| `contact` | 可选联系方式，最多 120 个字符，仅用于审核沟通 |
| `url` | 与 file 二选一。公开 HTTPS 试玩、源码或下载链接，最多 2048 个字符 |
| `file` | 与 url 二选一。仅 multipart/form-data，单个 HTML 或 ZIP，最大 32 MiB。ZIP 根目录请放 index.html |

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

成功返回 HTTP 201。请保留编号用于后续沟通，目前没有公开查询或下载接口。

```json
{"id":"8d901fbab5be448e99a0d0868ef5c2a8","status":"pending"}
```

失败时接口返回 `error`。400 表示字段或文件不符，403 表示来源受限，413 表示内容过大，415 表示请求格式不支持，429 表示尝试过于频繁，503 表示服务繁忙，507 表示附件空间已满。过大的请求也可能由网关直接拒绝。

## 站长审核

在仓库根目录使用已授权的管理 SSH 账号。可通过 GAMES_HOST 指定目标。以下操作不会自动发布游戏。

```sh
npm run inbox                    # 列出待审核投稿
npm run inbox -- show 编号        # 查看详情与附件 SHA-256
npm run inbox -- download 编号    # 将原始附件保存为本地 .bin
npm run inbox -- archive 编号     # 标记已处理，保留原稿
npm run inbox -- all             # 包括已归档的投稿
```

附件保存在本机 `~/.local/share/zmzai-games/inbox/`，同名文件不会被覆盖。投稿内容、链接和附件均来自外部。下载后先在隔离环境中检查源码、依赖、外部请求、素材授权和资源路径。检查通过后按[上架流程](../README.md#上架游戏)单独提交游戏。不要把投稿记录、联系方式或未审核附件加入仓库。

## 维护

- 在仓库根目录运行 `npm ci --prefix inbox --ignore-scripts`，再运行 `npm run dev:inbox`。访问 http://127.0.0.1:3035/submit/ 。测试投稿保存在启动时输出的临时目录，不会进入生产环境。`npm --prefix inbox test` 运行接口测试。
- 生产服务使用 Node.js 20+，由 systemd 单元 `zmzai-games-inbox.service` 管理。服务只监听 127.0.0.1:18437，公网入口见 [Caddy 配置](../ops/games.caddy)。网关覆盖来源地址并移除 Cookie 和 Authorization。
- 服务端程序独立于静态发布。管理员将 server.mjs、server.test.mjs 和两个 package 文件更新至 `/opt/zmzai-games-inbox/`，在该目录运行 `npm ci --omit=dev --ignore-scripts && npm test`，通过后重启服务。修改单元文件需同步至 /etc/systemd/system 并执行 systemctl daemon-reload。GitHub 静态部署账号没有管理投稿服务的权限。
- 私有目录 `/var/lib/zmzai-games-inbox/<编号>/` 包含 submission.json 及可选的 upload.bin。服务只做格式初筛，不打开链接、不解压、不运行附件。累计上限 2000 条、附件总计 512 MiB，另保留至少 1 GiB 磁盘空间。归档不会释放空间。管理员可在停服时将已处理目录移至受限备份区，重启服务后重新统计容量。
