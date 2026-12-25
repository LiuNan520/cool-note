# Cool Note 开发记录

起点为 main 的 2ba26fe。仓库中的交接资料保持原样。M0 前的三个独立实验文件已保留在开发工作区外。正式开发以协议 1、真实笔记文件和每库 SQLite 为基础。审查结果仅对应送审范围，完整 PRD 验收另记。

## M0 第一条可运行链路

- 对应 AC-A02、A06、A08、F01、F03、F08、U09 的子场景。设计参照 UI-A01、A02、A04、B05、D01、G08、G09、J08。
- 基线为 pnpm 11.25.0、Node 24.22.3、Electron 42.11.18。使用 Electron 内置 node:sqlite，减少 ARM64 原生模块重编译。Node ABI 137、SQLite 3.54.1，Electron ABI 146、Node 24.19.0、SQLite 3.53.3。两端已实建 FTS5 trigram 表。
- Linux x86_64 的 Electron 空窗口实测可载入页面。内存工作集一次采样约 166、46、76、89 MiB，依次为浏览器、GPU、工具和标签进程，不能作为 Mac 性能结论。
- 统一验证入口为 pnpm install --frozen-lockfile、pnpm verify。仅使用合成数据和临时目录。Mac 输入法、访达、Word、离线安装、升级、签名、公证和 M3 Max 性能均须分开验收。

### M0.1 集成

- pnpm typecheck 通过。pnpm test 的 4 个文件共 16 项通过，涵盖旧回执、换行、版本冲突、幂等、权限、磁盘满以及在临时文件完成、替换后、元数据提交后三处终止子进程并重开。
- Playwright 使用真实 Electron 和临时用户目录，仅代选系统文件夹。在独立 X 显示下执行 pnpm test:e2e，通过 1 项。新建「学习」和 Java/运行记录.txt，写入「线程池参数」，关标签、重启、重开、外部改写后保留双方。证据可从 tests/e2e/m0.spec.ts 重跑，截图在 test-results 下。
- 送审范围为 M0 TXT 主链路。已知待测包括真实卷的文件协调、最终替换瞬间外部并发、系统输入法、异常退出界面和安装升级。当前代码审查待执行。
