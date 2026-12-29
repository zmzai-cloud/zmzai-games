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
- 服务端程序独立于静态发布。管理员将 server.mjs、community.mjs、budget.mjs、storage.mjs、server.test.mjs 和两个 package 文件更新至 `/opt/zmzai-games-inbox/`，在该目录运行 `npm ci --omit=dev --ignore-scripts && npm test`，通过后重启服务。修改单元文件需同步至 /etc/systemd/system 并执行 systemctl daemon-reload。GitHub 静态部署账号没有管理投稿服务的权限。
- 私有目录 `/var/lib/zmzai-games-inbox/<编号>/` 包含 `submission.json`、可选原件 `upload.bin` 和 ZIP 经校验后生成的 `assets/`。投稿根目录下的 `.hidden/<编号>` 标记控制下架。游戏代码不会在服务端运行。备份须包含整个私有目录，静态站点版本无法恢复投稿。

### 本地容量预警

在仓库根目录运行 `node inbox/storage.mjs check "$DATA"`。将 `DATA` 指向已核实的本地投稿根目录（含 `.hidden/`，使用真实目录路径）。工具没有默认路径，不使用 SSH、网络或服务环境变量。只读检查仅依赖 Node.js 内置模块，统计记录、标记与原件大小，不读附件内容，不启动服务，也不清理 `.incoming-*`。输出仅含汇总 JSON，`incoming` 不计入已完成投稿，`hiddenBytes` 已包含在 `usedBytes` 中。写入期间的结果可在停写后复查。

| `alerts` | 预警 `warning` | 严重 `critical` |
| --- | --- | --- |
| `count` | 达到 1600 条（80%） | 达到 2000 条，暂停接收 |
| `quota` | 达到 512 MiB 的 80% | 达到 512 MiB，其他条件允许时仍可投链接 |
| `disk` | 可用空间 ≤ 1 GiB + 3 份请求余量 | 可用空间 ≤ 1 GiB + 1 份请求余量，暂停接收 |

每份请求预留 32 MiB 原件、64 KiB 表单和 64 MiB 解压空间。附件预算按 `file.bytes + expandedBytes + assetCount × 4096` 累计，ZIP 目录等跳过的条目也计费。记录、文件系统开销等还会消耗实际磁盘空间。**下架只改变可见性，条数和已用预算都不减少。**

可定期本地执行 `check`，按最高级别返回退出码 0 正常、1 预警、2 严重。所有命令遇到参数、目录、读写或完整性错误返回 3。预警时先核实增长与可用空间，安排受限备份及扩容。需要归档时，停写并验证备份后再成对移出已处理的投稿目录和对应下架标记，重启后重新统计。工具不自动清理或发送通知。

### 离线备份与恢复核验

```text
停写的私有目录 → backup → 受限副本（data/ + SHA256）→ verify → restore → 隔离新目录/data → check
```

1. 暂停投稿和上下架操作，或使用同时冻结的完整文件系统快照。核对来源与权限，确认没有在途投稿。深度核验 ZIP 需已安装投稿服务依赖。准备仓库和站点目录以外的私有存储，优先使用独立加密卷。下面的 `BACKUP` 和 `RESTORED` 都要指向尚不存在的新目录，父目录需已存在。不要把投稿、摘要、路径或日志贴到公开渠道。

   ```sh
   node inbox/storage.mjs backup "$DATA" "$BACKUP"
   node inbox/storage.mjs verify "$BACKUP"
   node inbox/storage.mjs restore "$BACKUP" "$RESTORED"
   node inbox/storage.mjs check "${RESTORED:?}/data"
   ```

2. 逐步确认成功再继续。`backup`、`verify` 和 `restore` 核验成功返回 0，容量状态另见 JSON。`verify` 只读。深度核验检查记录与目录编号、原件长度与 SHA-256、ZIP 中每个有效资源与 `assets` 的内容、条目数及解压字节。完整目录摘要覆盖记录、原件、资源、下架和旧待审标记。保留独立可信的 `SHA256` 副本以核对来源，随备份保存的摘要只能发现不一致，无法证明来源可信。
3. 遇到在途目录、异常文件、软链接、孤立标记或摘要不符即停止。复制只写新目录，目录权限 0700、文件 0600，复核通过才将 `partial/` 改名为 `data/`。失败时保留原目录，隔离未完成副本。恢复不会覆盖现有目录、切换服务或重新上架。
4. 切换前核对条数、各状态、预算、可用空间、服务账号权限及备份后新增的下架决定。无法确认可见性时保持离线，避免旧快照重新公开已下架作品。保留原目录供回滚。不要打开投稿链接或执行附件。

在已安装依赖的仓库运行 `npm --offline --prefix inbox test` 可复跑虚构投稿演练。测试仅在临时目录和本机随机回环端口验证备份、损坏拒绝、恢复后列表与资源访问，以及下架后仍占用配额。
