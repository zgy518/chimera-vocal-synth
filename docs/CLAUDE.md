# 产品开发指引（项目工作说明）

这是本仓库**发音产品线**的总入口。引擎上游的规则仍然优先：根目录 `CLAUDE.md` → `AGENTS.md`；本文件只管“在这个仓库上把发音产品做出来”的需求、架构、设计、流程与日志。

## 按任务读文档

| 你要做的事 | 先读 |
|---|---|
| 确认做什么、不做什么、验收标准 | [product/requirements.md](product/requirements.md) |
| 改前端/产品页/打分/存储 | [product/architecture.md](product/architecture.md) |
| 改界面、布局、文案、交互 | [product/design.md](product/design.md) |
| 跑构建/测试/布局检查/提交/发布 | [product/workflow.md](product/workflow.md) |
| 排优先级、决定下一步 | [product/roadmap.md](product/roadmap.md) |
| 接续昨天的工作 | [../devlog/README.md](../devlog/README.md) 和最新一篇日志 |
| 改引擎（Rust/校准/计划） | 上游 [AGENTS.md](../AGENTS.md)、[rust-engine.md](rust-engine.md)、[language-front-ends.md](language-front-ends.md) |

## 每个开发日的固定动作

1. **开始**：读 `devlog/` 里最新一篇的“待办/备注”，跑 `git status`；涉及范围变化时先改 requirements，再写代码。
2. **设计**：确认改动属于产品页（`src/product/`）还是共享层（`src/ui/`、`src/audio/`）；产品页绝不能 import `App.tsx`、`ui/mount.tsx`、Sing/Bestiary/Beatbox/DuetPage。
3. **实现**：遵守 [design.md](product/design.md) 与 [architecture.md](product/architecture.md)；不顺手改上游代码（除非是这个功能的必要条件，并在提交里说明）。
4. **验证**：按 [workflow.md](product/workflow.md) 的检查矩阵跑；**没跑就说没跑**，不要用“应该没问题”代替结果。涉及打分准确率的结论必须用真实录音验证。
5. **收尾**：
   ```sh
   bun run devlog
   ```
   它会创建/更新当天的 `devlog/YYYY-MM-DD.md`，写入当天提交并带上未完成待办；然后补全“今日目标 / 验证 / 待办 / 备注”。里程碑或优先级变化时更新 [roadmap.md](product/roadmap.md)。

## 文档更新责任

- **需求变了**（范围、验收、口音、隐私）→ 改 `product/requirements.md`。
- **结构/数据流/算法变了** → 改 `product/architecture.md`（包括 DSP 阈值与已知限制）。
- **布局/组件/文案规范变了** → 改 `product/design.md`。
- **命令/检查/发布流程变了** → 改 `product/workflow.md`。
- **下一步或决策变了** → 改 `product/roadmap.md`。
- 当天发生了什么、踩了什么坑 → 写当天 devlog，不要把长文塞进规范文件。

## 不可违反的规则

- **口音一致**：显示英式符号的同一屏必须标注“音频：通用美音”；英式音频做好前，不把教学默认切成英音。
- **诚实标注**：元音分数是参考分；辅音诊断和整词检查是启发式、实验性，不承诺考试级准确。
- **隐私**：麦克风录音只在本地分析；历史只存测量结果，不存音频、不上传。
- **wasm 先于 UI**：新入口必须 `await initChimera()` 后再动态 import UI。
- **不提交**：`dist/`、`out/`、`node_modules/`、`src/wasm/chimera.wasm`、密钥/令牌/原始录音。
- **版权**：不把受版权保护的音频/歌曲放进仓库；保留上游 MIT 与 CMUdict 的许可证与声明。
- **品牌**：“清音”是占位名，替换前不要对外当作最终品牌。

## 快速命令

```sh
bun run dev          # http://127.0.0.1:5317/（完整版）与 /pronounce.html（产品页）
bun run build        # wasm + tsc + vite，产出 dist/index.html 与 dist/pronounce.html
bun run typecheck
bun test tests/pronunciation.test.ts tests/learnHistory.test.ts
bun run lint:layout  # 完整版六模式；产品页用下一条
bun tools/layout-lint.ts --url http://127.0.0.1:5317/pronounce.html --mode learn
bun run devlog       # 收尾：写当天日志
```
