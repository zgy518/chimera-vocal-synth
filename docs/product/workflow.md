# 开发流程与执行标准

> 版本：v0.1 · 2026-12-09。上游的提交与检查规则见 [../../AGENTS.md](../../AGENTS.md)，两者冲突时以上游为准。

## 1. 环境

- Windows + Bun；Rust `wasm32-unknown-unknown`；MSVC Build Tools（编译器 `link.exe` 必须来自 VS，不是 Git 自带的）。
- `src/wasm/chimera.wasm` 是构建产物（gitignored）；改了 Rust 必须 `bun run wasm` 或直接 `bun run test`，`bun test` 单独跑的是旧引擎。
- 不要在不同 checkout 之间共用 cargo `target/`。

## 2. 每个开发会话

1. 读 `devlog/` 最新一篇的“待办/备注”；`git status` 确认工作区。
2. 对照 [requirements.md](requirements.md) 写清本次验收标准；范围变化先改需求文档。
3. 小步实现、小步提交；涉及上游共享层（`src/ui/App.tsx`、`shell.tsx`、`store.ts`）时额外跑完整版回归。
4. 按下面矩阵运行检查；**没跑就写没跑**。
5. `bun run devlog` → 补全当天日志（目标/验证/待办/备注）→ 更新 [roadmap.md](roadmap.md)（如里程碑变化）。

## 3. 检查矩阵

| 改动 | 必须运行 |
|---|---|
| 任何 TS/TSX | `bun run typecheck`；`bun test tests/pronunciation.test.ts tests/learnHistory.test.ts` |
| `src/audio/pronunciation.ts`（打分/DSP） | 上一条 + `bun run build`；改动阈值/公式必须加或更新合成信号测试 |
| `src/ui/components/LearnPanel.tsx`、`src/ui/styles.css` | `bun run typecheck`、`bun run build`；产品页逐模式布局 lint（见下）；浏览器实测 |
| `src/product/*`、`pronounce.html`、`vite.config.ts` | 上一条 + 确认产品包不含 Sing/Bestiary/Beatbox/Duet；原版 `/` 打开演唱、六标签、链接正常 |
| `src/ui/shell.tsx`、`App.tsx` | 上一条 + 完整版 `bun run lint:layout` + `bun tools/e2e.ts http://127.0.0.1:5318/`（可选，较慢） |
| Rust 引擎/计划/声音 | 按上游 AGENTS：golden 重 bless、e2e、插件检查；本产品线当前不涉及 |
| 只改文档/devlog | 不需要构建；确认链接与路径有效 |

### 常用命令

```sh
bun run dev          # 127.0.0.1:5317
bun run build        # dist/index.html + dist/pronounce.html
bun run preview      # 127.0.0.1:5318
bun run typecheck
bun test tests/pronunciation.test.ts tests/learnHistory.test.ts

# 产品页布局 lint：必须带 --url 和 --mode（默认会去找六模式）
bun tools/layout-lint.ts --url http://127.0.0.1:5317/pronounce.html --mode play
bun tools/layout-lint.ts --url http://127.0.0.1:5317/pronounce.html --mode speak
bun tools/layout-lint.ts --url http://127.0.0.1:5317/pronounce.html --mode learn

# 完整版回归
bun run lint:layout
```

### 不要运行

- 默认 `bun tools/layout-lint.ts` 指向产品页（会等待不存在的六模式标签与 duet）。
- `bun tools/e2e.ts` 指向产品页（它假设完整六模式）。
- 纯 UI 改动时重 bless golden（没有声音/计划变化）。

## 4. 浏览器实测清单（产品页）

- `/pronounce.html`：只有演奏/朗读/学习；默认学习；器官名常亮；无插件/仓库链接。
- 查词：`see` → 点 `i` → 选中、口型、标准音；录音后元音分数与 F1/F2 出现。
- 整词：朗读后“测整词”可点；录完显示重读元音、目标、音素高亮。
- 辅音：θ → 录音 → 检查项与提示；不支持音（如 p）显示“暂无自动诊断”。
- 报告：录 1 个元音 + 1 个词 → 报告计数、最弱、最近；复制变“已复制”；清空确认后空状态。
- 口音：英文符号行与“音频：通用美音”同时出现。
- 首次录音：弹出麦克风同意；拒绝后不产生分数；同意后同一版本不再弹；`/about/index.html` 可打开且含隐私、MIT、CMUdict。
- 手机 375×812：无重叠/溢出错误；内容过长时允许页面滚动。

### 合成麦克风验证（无真人时）

用 Chromium 的假麦克风喂一段合成元音 WAV（例如 /i/），可端到端验证“录音 → 打分 → 报告”：

```sh
# 生成 out/fake-i.wav（合成 /i/，48 kHz）后：
# --use-fake-device-for-media-stream --use-fake-ui-for-media-stream
# --use-file-for-fake-audio-capture=<绝对路径>/out/fake-i.wav
```

**注意**：合成音只能验证流程与 DSP 路径，不能证明对真人的准确率。

## 5. 真实录音验证（对外宣称前必做）

1. 至少 3 个人 × 每个目标音 3 次：θ/s、v/w、l/ɹ、i/ɪ、æ/ɛ。
2. 每音素 3 个词（单音节 + 多音节），不同语速各一遍。
3. 记录：分数、F1/F2、诊断结论、是否测不到；与教师判断对比。
4. 把结论写进当天 devlog；阈值调整必须留下前后对比。

## 6. 提交规范

- 小步提交；标题写清**改了什么 + 陷阱**；正文写**为什么、排除了什么、跑了什么（带结果）、没跑什么**。
- 代码注释英文；文档与日志中文；不提交 `dist/`、`out/`、`node_modules/`、wasm 构建产物、密钥、原始录音。
- 不顺手改无关代码；不在一个提交里混入“格式化整个文件”。

## 7. 已知基线噪声（不要反复追）

- Windows 下 Play 编码器读数有约 0.5 px 的 `shift`；原版同样复现。
- Speak 手势谱在 375 宽有两个 "k" 标签重叠；原版同样复现。
- `tests/rig.test.ts` 偶发时序失败，重跑可通过。
- 持续动画下整页截图有时超时（dpr1），不是渲染错误。

## 8. 发布

- 构建产物必须同时包含 `dist/index.html` 与 `dist/pronounce.html`；预览用 5318，路径带 `.html`。
- 部署到 Vercel 时 `/pronounce.html` 直接可用；若要 `/pronounce` 短链需在 `vercel.json` 加 redirect。
- 插件构建会嵌入整个 `dist/`（包括产品页），会增加二进制体积；这是已知取舍，暂不排除。
- 保留 MIT 版权声明与 CMUdict 的 BSD 声明；不发布受版权保护的音频。
