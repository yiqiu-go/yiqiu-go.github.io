# 参与弈秋

欢迎提 issue 和 PR。

## 报告问题

在 [Issues](https://github.com/yiqiu-go/yiqiu-go.github.io/issues) 里新建一个，请写上：

- 弈秋的版本、Windows 版本和显卡
- 怎么一步步重现
- 讲解写错了的话，那一手的截图和棋谱

## 提交改动

1. Fork 这个仓库，从 `main` 开一个分支。
2. 照 [README](README.md#从源码运行) 把开发环境跑起来。
3. 改完运行 `npm test`；动了界面的话，再跑一遍 `node test/e2e/app.mjs`。
4. 一个 PR 只做一件事，写清楚改了什么、为什么改。

几条约定：

- 讲解不报坐标，用 A、B 这样的标记和棋理术语。
- 界面文案写成平常说话的样子。
- 加了或升级了依赖、换了 KataGo 或 llama.cpp 的版本，运行 `python scripts/notices.py` 更新第三方许可证。
- 网页在 `site/`，合进 `main` 后自动发布。

你提交的改动按本仓库的 [MIT 许可证](LICENSE) 授权。
