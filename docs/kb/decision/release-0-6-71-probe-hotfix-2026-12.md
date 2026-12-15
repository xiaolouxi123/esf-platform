# 0.6.70 安装包漏启动文件 → 0.6.71 紧急修复

- 现象：0.6.70 已发布后检查 `C:\esf-release\0.6.70\ESF-Platform-Setup-0.6.70.exe` 的 app.asar，顶层 cjs 仅 api/archive/launcher-core/main/store；`main.cjs` 仍含 `require(./game-window-probe.cjs)`。release commit 3d4fe8c 的 `git show --stat` 无该文件，`git status` 显示 `?? esf-launcher/game-window-probe.cjs`。
- 根因：`scripts/release.ps1` 的 `$files` 白名单遗漏该文件（新文件既不在路径目录也不在数组）；本机能构建/测试是因为工作树有文件，CI 从 commit 构建缺文件 → 安装后启动失败。
- 修复：在 `$files` 加 `esf-launcher/game-window-probe.cjs`；`git add -A -- $files` 后遍历 `$requiredTracked = @('esf-launcher/main.cjs','esf-launcher/game-window-probe.cjs')`，Test-Path 且 `git ls-files --error-unmatch` 未命中就 throw。注意该文件 CRLF+BOM，编辑后要保持 UTF-8 BOM。
- 结果：commit `d937daa release: v0.6.71`（11 files changed +174/-15，create game-window-probe.cjs），tag v0.6.71。资产 exe 132,688,053 B；/api/config latestVersion 0.6.71、103字公告；服务端 bundle 0.6.71 已部署，backup `C:\esf\backups\server-src-pre-0.6.71-20261215-235357.zip`。
- 验证：0.6.71 exe 的 app.asar 31,255,720 B /1281 files，顶 cjs 中有 `/game-window-probe.cjs`；用 Electron 载入该 asar 6s 存活。0.6.70 的 tag/资产保留不重打，latest/config 已指向 0.6.71。已更到 0.6.70 打不开的用户需手动下载 0.6.71 覆盖安装。
- 0.6.70 曾发布的是 0.6.69 后全部验收改动：神龙登录注册背景、三态图标+同步、雷达详情、p2/p4菜单、p3/p5玻璃、2v2 057复位1000、Steam启动修复等，均保留在0.6.71；CHANGELOG 0.6.71 是致歉说明。

- 实际安装验证：7za 解到草稿目录的 exe 无 --no-sandbox 会 0x80000003（启动环境沙箱差异，不是发布包）；用同一 0.6.71 安装包静默安装到官方目录后默认启动成功：v0.6.71 就绪日志、窗口标题 ESF 平台、Responding=True、8s 仍存活。测试结束已清理进程。
