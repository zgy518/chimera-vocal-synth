# 技术架构

> 版本：v0.1 · 2026-12-09。引擎上游契约以 [../AGENTS.md](../../AGENTS.md) 与 [../rust-engine.md](../rust-engine.md) 为准。

## 1. 两个入口，两条模块图

```
完整版（保持不动）   index.html  → src/main.tsx → src/ui/mount.tsx → src/ui/App.tsx（六模式 + ?show= 双人页）
产品页（对外销售）   pronounce.html → src/product/main.tsx → (await initChimera) → src/product/mount.tsx → ProductApp.tsx
```

硬规则：

- `src/product/*` **不得** import `src/ui/App.tsx`、`src/ui/mount.tsx`、`SingPanel`、`BestiaryPanel`、`BeatboxPanel`、`DuetPage`；否则六模式与 three.js 会被拉进产品包。
- `src/product/main.tsx` 的静态导入只能是 `styles.css` 和 `initChimera`；UI（含 `store.ts`）必须在 `await initChimera()` 之后动态导入。这是 `AGENTS.md` 的 wasm-before-UI 规则。
- 产品页不注册 `?show=`；插件/仓库链接由 `ShellConfig.showLinks=false` 关闭。

## 2. 关键模块

| 路径 | 职责 |
|---|---|
| `src/ui/shell.tsx` | 共享外壳：TopBar、模式列表、ViewToggles、BodyControl、Face/FaceScreen、PlayRight、Shell 配置（品牌/模式/链接） |
| `src/product/config.ts` | 产品身份：品牌占位“清音”、三个模式、无链接、保留语言开关 |
| `src/product/ProductApp.tsx` | 三模式产品组合；Learn 固定 2D；右栏 Play/Speak/Learn |
| `src/product/mount.tsx` | 首帧前 `setMode("learn")`（触发姿态/器官标注快照），再 `createRoot` |
| `src/ui/components/LearnPanel.tsx` | 查词、音素挑选、录音、A/B、整词检查、报告标签页 |
| `src/ui/phonemes.ts` | 40 个教学音素、中文提示、练习词、口型近似、英式符号映射 |
| `src/audio/pronunciation.ts` | 录音、元音 F1/F2、辅音特征、整词重读元音、诊断规则 |
| `src/ui/learnHistory.ts` | 练习历史（localStorage）、摘要、可复制报告文本 |
| `src/ui/consent.ts` | 麦克风同意的版本化 localStorage 记录（`chimera.learn.micConsent`） |
| `public/about/index.html` | 静态“关于与隐私”页：隐私说明、MIT/CMUdict 许可；产品顶栏与同意弹窗链接 |
| `src/ui/i18n.ts` | 中英切换；网页默认中文；插件强制英文；`?lang` 与 `chimera.lang` |
| `src/wasm/engine.ts` | 引擎门面：`tokenizeIpa`、`planUtterance`、`VOWEL_TARGETS`、`NEUTRAL` 等 |

## 3. 数据流

### 查词
```
输入文本 → EnglishG2P（CMUdict，失败用规则）→ speakPhrases → plan.segments
        → 音素条（可点击）；点音素 → postureForIpa → 口型 + 慢速朗读
```

### 录音
```
getUserMedia → MediaRecorder → AudioBuffer
  ├─ analyze(buffer)           元音：F1/F2/F3、f0、voiced
  ├─ analyzeConsonant(buffer)  辅音：谱重心、谱平坦度(>2k)、浊音比例、F3、时长
  └─ scoreWordVowel(...)       整词：计划时间比例映射到有效发声段，测重读元音
→ 分数/检查/提示 → 练习历史（只存测量值）
```

## 4. DSP 规范（改动必须同步本节与测试）

- **分帧**：45 ms 窗，50% 重叠；能量 ≥ 峰值 1% 的帧为有效帧；取最响的 16（元音/整词）或 20（辅音）帧取中位数。
- **LPC**：预加重 0.97 → Hamming → 自相关 → Levinson–Durbin → 包络 `1/|1−Σa·e^{−jω}|` 在 5 Hz 网格上找峰；按频率选 F1/F2/F3。
- **LPC 阶数随采样率缩放**：`p = clamp(round(14 * sr / 16000), 12, 48)`。**坑**：固定 14 阶在 48 kHz 会漏掉 /i/、/u/ 的 F1（曾导致 48k 下所有元音“测不到”）；16 kHz 仍为 14，测试不变。
- **元音评分**：`100·exp(−d²/(2·0.55²))`，`d = hypot(2.2·ln(F1/F1t), ln(F2/F2t))`；目标共振峰由 `VOWEL_TARGETS` 按身体权重混合。仅当 F1、F2 都测到才给分。
- **辅音诊断**：特征 = 谱重心、2 kHz 以上谱平坦度（≥0.12 判为摩擦）、浊音比例（自相关 ≥0.28）、F3、有效时长。规则表在 `pronunciation.ts` 的 `PROFILES`；分数 = 通过检查的比例；明确是启发式，不叫考试分。覆盖 f v θ ð s z ʃ ʒ h w j l ɹ。
- **整词检查**：把计划中重读元音的 `[t0,t1]` 按比例映射到录音有效段，测该窗内的共振峰；只测重读元音，不做强制对齐。
- **口音数据**：英语 G2P 是 CMUdict（通用美音）；`VOWEL_TARGETS` 已含英式 `ɒ`，但英语 G2P 不产出它。英式包需要 G2P + `ɜː / əʊ / ɪə / eə / ʊə` 校准。

## 5. 状态、存储与 i18n

- `chimera.lang`：语言选择。
- `chimera.learn.best`：每个元音的历史最高分。
- `chimera.learn.history`：练习历史，最多 200 条，仅测量值。
- `chimera.learn.micConsent`：麦克风同意的版本与时间；版本变化会重新询问。
- `chimera-sing`：完整版 Sing 的数据（产品页不使用）。
- 模式不持久化；产品页每次从 Learn 启动。
- 文案一律 `t("English", "中文")` 成对出现；画布上的中文走系统字体回退；工具链用 `?lang=en` 找英文控件名。

## 6. 构建与发布

- `vite.config.ts` 多入口：`main: index.html`、`pronounce: pronounce.html`；构建产物 `dist/index.html`、`dist/pronounce.html`。
- 插件 `crates/chimera-plugin/build.rs` 会嵌入整个 `dist/`，因此产品页也会进入插件二进制（体积增加）；当前只标记，不做排除。
- 完整版回归以 `AGENTS.md` 的检查表为准。

## 7. 上游文档

- 引擎契约：[../rust-engine.md](../rust-engine.md)
- 架构总览：[../architecture.md](../architecture.md)
- 语言前端：[../language-front-ends.md](../language-front-ends.md)
- 界面重设计（矢量风格）：[../ui-redesign.md](../ui-redesign.md)
