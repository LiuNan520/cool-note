# Cool Note

面向 Apple Silicon Mac 的本地笔记与脑图工具。项目目标是用真实的 Markdown、Word 和 TXT 文件写作，从脑图节点跳回原文，并离线管理历史和备份。

[最新 Apple Silicon 加密安装包](https://github.com/LiuNan520/cool-note/tree/artifacts/latest) · [个人测试版安装、验证与更新说明](docs/engineering/安装与验证.md)

## 开发交接

新会话先读 [START-HERE.md](START-HERE.md)，检查当前工作区和未提交改动，再从首个未完成的批次继续。第一次开发从 [M0 任务书](docs/architecture/M0.md) 开始。

| 资料 | 可检索源文件 | 阅读版 |
| --- | --- | --- |
| 技术实施方案 v1.0 | [技术方案](docs/architecture/Cool-Note-Technical-Plan.md) | [23 页 PDF](docs/pdf/Cool-Note-Technical-Plan-v1.0.pdf) |
| 产品需求 v0.6 | [PRD](docs/prd/Cool-Note-PRD.md) | [50 页 PDF](docs/pdf/Cool-Note-PRD-v0.6.pdf) |
| macOS 界面图册 v0.6 | [140 张设计稿索引](docs/design/v0.6/工作区图册/界面索引.md) · [PNG](docs/design/v0.6/工作区图册/PNG) · [SVG](docs/design/v0.6/工作区图册/SVG) | [151 页 PDF](docs/pdf/Cool-Note-macOS-UI-Atlas-v0.6.pdf) |

- [验收清单](docs/architecture/acceptance.csv) 包含 88 个用例，编号以 AC 开头。
- [界面追踪表](docs/architecture/ui-coverage.csv) 将 UI 编号关联到设计稿和验收用例。
- [SuperDoc 调研](docs/research/Cool-Note-SuperDoc.md) 记录 Word 编辑器选型及兼容性验证范围。

本批交付项目资料。应用实现、Apple Silicon 真机验证和安装包状态以实际开发记录为准。图册使用的 Lucide 图标许可见[随附声明](docs/design/v0.6/工作区图册/Lucide-LICENSE.txt)。
