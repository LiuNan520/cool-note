# Cool Note 0.1.1 · Apple Silicon 个人测试版

[下载最新加密安装包](https://github.com/LiuNan520/cool-note/raw/refs/heads/artifacts/latest/Cool-Note.pkg.p7m) · [对应源代码](https://github.com/LiuNan520/cool-note/commit/c401b7b85b7c7082b31543f2dd2105bcfeb62a55)

此分支只保留最新安装包。每次更新以独立快照替换旧版。主分支保留完整的源码历史。

1. 下载实际的 Git LFS 文件 `Cool-Note.pkg.p7m`，约 140 MB。几百字节的指针文件不能用于安装。
2. 将文件放进对应版本的私密恢复工具目录。运行 `bash 恢复安装包.command`，校验下载文件并恢复 `Cool Note.pkg`。
3. 备份笔记库并退出旧版。此包未在 Mac 真机验证，安装器没有 Developer ID 签名和 Apple 公证，系统可能拦截。

`SHA256SUMS` 校验加密文件，`Cool Note.pkg.sha256` 校验恢复后的安装包。`recipient.crt` 仅含加密用的公钥。恢复工具和私钥由项目所有者单独保管，切勿上传。
