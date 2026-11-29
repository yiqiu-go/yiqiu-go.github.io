<p align="center"><img src="assets/mark.svg" width="96" alt=""></p>

# 弈秋 EchoGo

> “使弈秋诲二人弈，其一人专心致志，惟弈秋之为听。”

算有 AI 之精，讲有名师之明。**下到哪，讲到哪**：打谱或者自己摆棋，每一手都讲清楚：好不好、亏几目、为什么、该下在哪。讲解由本机的讲解模型根据 KataGo 的推演写成，每段都先过事实校验。

- 网页：<https://yiqiu-go.github.io>
- 下载：[Releases](https://github.com/yiqiu-go/yiqiu-go.github.io/releases)（Windows 10 / 11，64 位）
- 讲解模型：[ModelScope](https://www.modelscope.cn/models/scarick/echogo4b) · [Hugging Face](https://huggingface.co/Scarick2003buffalo/echogo_4b)（软件里可以一键下载）

这个仓库放项目网页和安装包，软件的源代码不在这里。

## 安装

1. 在 [Releases](https://github.com/yiqiu-go/yiqiu-go.github.io/releases) 下载 `EchoGo_x.y.z_x64-setup.exe`，双击安装。装在当前用户下，不需要管理员权限。
2. 如果 Windows 提示「已保护你的电脑」，点「更多信息」→「仍要运行」。安装包还没有签名。
3. 打开后在欢迎页下载讲解模型（约 2.9 GB，只需一次），或者直接「摆棋」「打开棋谱」。

## 系统要求

- Windows 10 / 11，64 位
- 支持 OpenCL 的显卡，驱动保持较新
- 讲解模型运行时约 3.5 GB 显存，建议 6 GB 及以上的独立显卡
- 磁盘：软件约 220 MB，讲解模型 2.9 GB

## 致谢

围棋引擎 [KataGo](https://github.com/lightvector/KataGo)，模型推理 [llama.cpp](https://github.com/ggml-org/llama.cpp)，场景素材来自 [Poly Haven](https://polyhaven.com)（CC0）。

安装包里所有开源组件的许可证原文，见安装目录下的 `THIRD-PARTY-NOTICES.txt`。
