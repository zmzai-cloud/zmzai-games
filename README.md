# ZMZAI Games

独立静态游戏大厅，正式域名为 https://games.zmzai.cloud/ 。首款游戏是《童年英雄 · 迷你四驱车全国大赛》。收藏、最近玩过和游戏存档都在当前浏览器的当前站点下，切换域名不会自动迁移。

## 社区投稿

[让 Agent 发布](https://games.zmzai.cloud/submit/#agent) · [手动提交游戏](https://games.zmzai.cloud/submit/) · [发布 API 与站长管理指引](inbox/README.md)

无需登录，可以提交单个 HTML、ZIP 或 HTTPS 链接。提交成功后立即出现在大厅并获得分享链接。站长执行 `npm run inbox` 查看已发布作品，使用 `npm run inbox -- hide 编号` 下架。社区投稿独立保存，不写入 GitHub。

### 让你的 Agent 发布游戏

在游戏项目中打开能读网页、操作文件和发送 HTTP 请求的 Agent，粘贴下面的指令。也可以附上 HTML、ZIP 或公开的 HTTPS 试玩链接。

> 请按 https://games.zmzai.cloud/skill.md 的说明检查我的网页游戏，按需打包并发布到 ZMZAI Games。缺少公开署名或发布授权时先问我。发布后核对大厅记录，把试玩链接和投稿编号发给我。

无需安装。如需在 Codex 中反复使用，可以把 [zmzai-games-publish 目录](.agents/skills/zmzai-games-publish/) 放到自己游戏项目的 `.agents/skills/` 下，通过 `$zmzai-games-publish` 调用。构建时会把 [SKILL.md](.agents/skills/zmzai-games-publish/SKILL.md) 同步到网站的 [在线 Skill](https://games.zmzai.cloud/skill.md)。

## 本地运行

使用 Node.js 20.20.2 或 22.2+ 和 Python 3。先执行 `npm ci --prefix inbox --ignore-scripts`，再执行 `npm run dev` 后打开 http://127.0.0.1:3035/ 。修改源文件后重新构建。直接双击大厅 HTML 会受浏览器模块加载限制。联调投稿功能请按 [投稿服务说明](inbox/README.md#维护)启动。

## 在仓库维护内置游戏

1. 建立 `public/play/<id>/index.html`，一起放入它依赖的本地资源。ID 使用小写英文、数字和短横线，上架后保持不变。
2. 在 `public/assets/` 放入游戏封面、主图和背景。在 `public/games.js` 中复制一条记录，填写对应字段。首项会显示在精选区。封面建议用方图，精选主图适合透明宽图，背景建议用左侧较暗的宽图。
3. 执行 `npm run check` 和 `npm run dev`，测试卡片、键盘及触屏、退出游戏、存档恢复。分享直达地址用 `/#play/<id>`。
4. 提交并推送到 `main`，在 [GitHub Actions](https://github.com/zmzai-cloud/zmzai-games/actions/workflows/deploy.yml) 查看发布结果。也可以从该页选择 main 手动重跑。

## 自动部署

[部署工作流](.github/workflows/deploy.yml) 使用 Node.js 22 运行检查和构建，只上传 dist 的压缩包。推送到 main 会直接更新 https://games.zmzai.cloud/ 。发布串行执行，已落后于 main 的提交会跳过。

- GitHub Actions 使用仓库密钥 `GAMES_DEPLOY_KEY` 和服务器公钥变量 `GAMES_KNOWN_HOST`。独立账号 `games-deploy` 只能执行受限接收程序。禁止将私钥写入仓库。
- 香港服务器安装的 `/usr/local/bin/zmzai-games-receive` 对应 [ops/receive.py](ops/receive.py)，由管理员独立更新。接收程序只接受静态文件，解压上限为 256 MiB 和 10000 个条目。用 `python3 -B ops/test_receive.py` 测试发布和回滚。
- 切换后，服务器通过 HTTPS 校验首页、脚本、样式和一款游戏入口，内容不符会自动回滚。工作流随后从公网核对首页。公网探测失败会标记发布失败，请检查站点和运行日志。
- 紧急手动发布可执行 `npm run deploy`，需要已授权的 SSH 和 rsync，目标可通过 `GAMES_HOST` 指定。请避开自动发布的执行时段。

内置游戏与大厅共享存储，仅将可信代码放入 public/play。社区游戏单独使用沙箱播放器。游戏应使用相对路径、独立的存储键，避免外部资源。默认 CSP 不允许连接外部服务。需要网络 API 的新游戏应单独评估部署方式。

## 构建与运维

- 离线原件在 `public/play/childhood-heroes/index.html`。构建时仅对这款游戏分离内嵌 WebP 和 MP3。游戏控制、比赛规则和存档代码不变。构建输出位于 dist，重新构建会替换此目录。
- 服务器目录为 `/var/www/games/releases/<版本>`。发布成功后原子切换 `/var/www/games/current`，自动发布目录名包含提交 SHA，最近五个自动版本用于回滚。要回滚，在父目录为上一版本创建临时软链，再用 `mv -Tf 临时软链 current` 替换。手动发布的旧版本单独维护。
- 服务器 Caddyfile 已包含 `ops/games.caddy` 中的站点和公共片段。正式域名由 Caddy 管理 HTTPS 证书。临时入口 https://zmzai.cloud/games/ 现通过主站块中的 `ops/redirect.caddy` 跳转到正式域名。
