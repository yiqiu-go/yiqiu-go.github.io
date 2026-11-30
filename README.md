<p align="center"><img src="assets/icon/yiqiu-lockup.png" width="520" alt="弈秋 EchoGo"></p>

# 弈秋 EchoGo

> “使弈秋诲二人弈，其一人专心致志，惟弈秋之为听。”

下完一盘棋，最想知道的是哪一手下坏了。围棋 AI 能告诉你胜率掉了多少，却说不出为什么。弈秋把这个「为什么」讲给你听。

打开棋谱或者自己摆棋，KataGo 在你的电脑上推演每一手，本机的讲解模型再把推演出来的事实写成棋手听得懂的话。讲解不报坐标，只说棋理，写完先核对事实，再拿给你看。

- 网页：<https://yiqiu-go.github.io>
- 下载：[Releases](https://github.com/yiqiu-go/yiqiu-go.github.io/releases/latest)（Windows 10 / 11，64 位）
- 讲解模型：[ModelScope](https://www.modelscope.cn/models/scarick/echogo4b) · [Hugging Face](https://huggingface.co/Scarick2003buffalo/echogo_4b)（软件里可以直接下载）

## 从源码运行

需要 Windows 和 Node ≥ 22.12，打包桌面版还需要 Rust（stable）。KataGo 和它的网络不进仓库，放在 `engine/`：

```text
engine/katago/katago.exe          # KataGo v1.18.0 OpenCL 版解压于此
engine/b18c384nbt.bin.gz          # kata1-b18c384nbt 网络
```

```bash
npm install
npm run dev                       # 浏览器里跑界面，Vite 内置一个转发 KataGo 的接口
npm test                          # 单元测试
node test/e2e/app.mjs             # 端到端测试：无头 Edge 驱动真实界面（需先 npm run dev）
npm run explain -- samples/alphago-lee-g4.sgf --visits 200   # 命令行：出报告和带讲解的 SGF
```

桌面安装包由 GitHub Actions 构建：推送 `v*` 标签后，CI 下载 KataGo 和 llama.cpp、打包并发布到 Releases。要在本机打包，照 `.github/workflows/release.yml` 的步骤把它们放进 `src-tauri/katago/` 和 `src-tauri/llama/`，再运行 `npx tauri build --bundles nsis`。

## 结构

| 位置 | 作用 |
|---|---|
| `src/core/` | 规则、SGF、KataGo 协议、事实提取、讲解模板和事实校验（界面与命令行共用） |
| `src/app/` | 界面：three.js 写实棋盘场景、讲解卡片、时间轴、欢迎页、讲解模型下载 |
| `src/node/` | 命令行和开发服务器用的 KataGo 进程封装 |
| `src-tauri/` | 桌面外壳（Tauri 2）：启动 KataGo 和 llama.cpp、读写文件、下载讲解模型并核对 SHA-256、加载前检查显存 |
| `public/assets/` | 场景素材 |
| `public/music/` | 背景音乐，App 和宣传片共用；网页用 `site/assets/music/` 里的同一份 |
| `examples/`、`samples/` | 随安装包分发的示例棋谱 |
| `licenses/` | 随安装包分发的第三方许可证；升级依赖或引擎版本后运行 `python scripts/notices.py` 重新生成 |
| `promo/` | 竖屏宣传片的录制和渲染脚本 |
| `assets/icon/` | 图标和字标的生成脚本 |
| `site/` | 网页 <https://yiqiu-go.github.io>，推到 `main` 后由 GitHub Actions 发布 |

## 参与

欢迎提 issue 和 PR，做法见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

代码以 [MIT 许可证](LICENSE) 发布，讲解模型以 Apache License 2.0 发布。随安装包分发的第三方组件（KataGo 及其网络、llama.cpp、字体、three.js、Rust crate 等）各有许可证，原文见 [licenses/](licenses/) 和安装目录下的 `THIRD-PARTY-NOTICES.txt`。场景素材来自 [Poly Haven](https://polyhaven.com) 和 Wikimedia Commons，均为 CC0。

图标、「弈秋」字标和《孟子》题字是项目标识，不在 MIT 授权范围内。背景音乐《Go Board Serenity》《听泉观石》由项目作者用 Suno 制作，也不在 MIT 授权范围内。
