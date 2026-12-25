# Cool Note 0.1.0 · Apple Silicon 构建归档

应用源码、设计资料、测试、工程记录在 [主分支](https://github.com/LiuNan520/cool-note/tree/main)，本次快照为 [e97ac86](https://github.com/LiuNan520/cool-note/commit/e97ac86dbfd88301bf94ca3863f08096a34d695d)。[安装与验证说明](https://github.com/LiuNan520/cool-note/blob/e97ac86dbfd88301bf94ca3863f08096a34d695d/docs/engineering/安装与验证.md)记录了 Mac 实机待验证项。

本分支用于保存个人测试用的构建文件。因使用单独许可的文档引擎，构建内容以加密形式存放，恢复密钥单独交给项目所有者。请勿将密钥提交到仓库或公开发布安装器。

| Git LFS 文件 | 恢复内容 |
| --- | --- |
| Cool-Note.files.tar.gz.p7m | 同一工作区的 dist、test-results 和 release 中除安装包外的文件，包含源码 ZIP、校验文件、验证脚本和未打包的应用目录 |

归档使用 OpenSSL S/MIME，DER 编码。下载后先核对 SHA256SUMS，再用单独保存的恢复工具在本机解密。恢复工具同时校验原件摘要。不要将 Git LFS 指针文件当作归档。仓库不保存 node_modules、本机 Git 管理目录和工作区外的临时文件。

旧版安装器已移除。[最新加密安装包](https://github.com/LiuNan520/cool-note/tree/artifacts/latest)只在固定分支保存。本分支仅保留原有的工作区构建和测试归档，恢复时请使用 0.1.0 对应的密钥。
