适用于 Apple Silicon（M 系列芯片），macOS 14 或更新版本。

1. 下载 `EchoGo_0.2.4_arm64.zip`，双击解压，把 **EchoGo** 拖入 **Applications（应用程序）**。
2. 从「应用程序」打开弈秋。这一版使用本地签名，未经 Apple Developer ID 签名和公证。若系统提示无法验证开发者，确认来自本发布页后，可在「系统设置 → 隐私与安全性」中为 EchoGo 选择「仍要打开」。
3. 打开 SGF 即可用随包的 KataGo 与 b18 网络在 CPU 上复盘。需要中文讲解时，在应用内下载一次约 2.89 GB 的 EchoGo 4B Q5_K_M 模型。讲解由随包的 llama.cpp 在本机运行。

可用 `shasum -a 256 EchoGo_0.2.4_arm64.zip` 与同页的 `SHA256SUMS.txt` 核对安装包。
