# ZMZAI Games

独立静态游戏大厅，正式域名为 https://games.zmzai.cloud/ 。首款游戏是《童年英雄 · 迷你四驱车全国大赛》。收藏、最近玩过和游戏存档都在当前浏览器的当前站点下，切换域名不会自动迁移。

## 本地运行

使用 Node.js 20+ 和 Python 3，无第三方运行依赖。执行 `npm run dev` 后打开 http://127.0.0.1:3035/ 。修改源文件后重新构建。直接双击大厅 HTML 会受浏览器模块加载限制。

## 上架游戏

1. 建立 `public/play/<id>/index.html`，一起放入它依赖的本地资源。ID 使用小写英文、数字和短横线，上架后保持不变。
2. 在 `public/assets/` 放入游戏封面、主图和背景。在 `public/games.js` 中复制一条记录，填写对应字段。首项会显示在精选区。封面建议用方图，精选主图适合透明宽图，背景建议用左侧较暗的宽图。
3. 执行 `npm run check` 和 `npm run dev`，测试卡片、键盘及触屏、退出游戏、存档恢复。分享直达地址用 `/#play/<id>`。
4. 执行 `npm run deploy` 构建并发布。需要已授权的 SSH 和 rsync。脚本通过 `GAMES_HOST` 指定 SSH 目标，默认使用现有香港服务器。只上传 dist 产物，不会修改 Caddy 配置。

大厅与各游戏同源，只收录检查过的可信静态游戏。游戏应使用相对路径、独立的存储键，避免外部资源。默认 CSP 不允许连接外部服务。需要网络 API 的新游戏应单独评估部署方式。

## 构建与运维

- 离线原件在 `public/play/childhood-heroes/index.html`。构建时仅对这款游戏分离内嵌 WebP 和 MP3。游戏控制、比赛规则和存档代码不变。构建输出位于 dist，重新构建会替换此目录。
- 服务器目录为 `/var/www/games/releases/<版本>`。发布成功后原子切换 `/var/www/games/current`，未修改的文件用硬链接复用。要回滚，在父目录为上一版本创建临时软链，再用 `mv -Tf 临时软链 current` 替换。旧版本手动清理。
- 服务器 Caddyfile 已包含 `ops/games.caddy` 中的站点和公共片段。临时入口为 https://zmzai.cloud/games/ ，来自主站块中的 `ops/preview.caddy`。正式域名 DNS 生效后由 Caddy 自动签发证书。需要下线临时入口时，仅移除主站内对应规则，验证配置后再平滑重载。
