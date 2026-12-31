# 米粒配音台（mili-voice-studio）

基于 [mili-tts](https://github.com/kevinzhow/mili-tts) 的**本地中文在线配音工具**：打开网页输入文字，选择音色，即可在浏览器里直接合成 24 kHz 语音并导出 WAV。模型与推理全部在浏览器本地完成，文案不上传服务器、无需登录、无需后端。

- 在线体验：[https://mili-tts-studio.netlify.app](https://mili-tts-studio.netlify.app/)
- 版本：v1.0.0

## 界面预览

**首屏与主操作区**：标题区、四项关键数据、音色演示卡，下方即文案输入区与引擎状态。

![米粒配音台首屏](docs/screenshots/01-hero.png)

**配音工作台**：音色切换、语速 / 音调 / 停顿调节、成片波形与逐句试听，右侧为逐字拼音校对。

![米粒配音台配音工作台](docs/screenshots/02-studio.png)

## 功能特点

| 能力 | 说明 |
|---|---|
| 三种音色 | 苏晴（女）、陆川（男）、林溪（女），可随时切换 |
| 语速 / 音调 / 停顿 | 语速 0.7–1.5×，音调 ±6 半音，句间停顿可调 |
| 逐句试听 | 长文本按句切分，可单独试听任意一句 |
| 读法校对 | 右侧拼音面板逐字标注拼音，方便检查多音字 |
| 导出 WAV | 一键导出 24 kHz / 单声道 / 16-bit 标准 WAV |
| 完全本地 | 基于 WebAssembly，首次加载后模型缓存到浏览器，二次打开不再下载 |
| 参数记忆 | 音色、语速、音调、停顿保存在本地，刷新不丢 |
| 亮暗主题 | 自动跟随系统，可手动切换 |
| 移动端适配 | 桌面、平板、手机均可用 |

## 引擎与实测数据

- 声学模型 4.5M 参数，单音色 GGUF（Q8_0）4.82 MiB；多音字/停顿模型 `mili-yomi-zh` 1.88 MiB
- 输出采样率 24 kHz；支持 SIMD 与 relaxed SIMD 两套运行时，自动选择
- 本机无头浏览器实测：约 26–36× 实时（随设备性能变化）
- 单次最多 3000 字，超出会提示
- 页面首次加载约 10.8 MB 模型资源，之后走浏览器缓存

## 目录结构

```
├─ index.html         主页面：文案输入、参数调节、播放、导出、介绍区块、页脚
├─ worker.js          Web Worker：加载 WASM 运行时与权重、执行推理、输出进度
├─ reading.js         拼音标注、句间停顿、WAV 编码
├─ files.json         运行时与权重清单（文件名、大小）
├─ bin/               本地运行时与模型权重（wasm / glue / gguf）
├─ start.bat          Windows 一键启动本地预览服务
├─ netlify.toml       Netlify 部署配置（静态站点，无需构建）
├─ _headers           Netlify 响应头（缓存策略、安全头）
├─ LICENSE / NOTICE   上游 Apache-2.0 许可与声明
├─ docs/screenshots/  README 预览截图
```

## 本地运行

不能直接双击 `index.html`（浏览器会拦截本地 WASM 加载），需通过本地 HTTP 服务访问：

- Windows：双击 `start.bat`，然后打开 <http://localhost:8765>
- 或手动执行：`python -m http.server 8765`，再访问 <http://localhost:8765>

## 部署到 Netlify

- **方式一（最简单）**：打开 <https://app.netlify.com/drop>，把本目录整个文件夹拖进去，等待上传完成即可获得公开链接。
- **方式二（自动部署）**：把本仓库推到 GitHub，在 Netlify 选择 *Add new site → Import an existing project*，选择仓库即可；Netlify 会自动读取 `netlify.toml`，无需填写构建命令，发布目录为根目录 `.`。

`_headers` 已配置：`bin/` 下模型资源一年不可变缓存，页面与脚本短缓存，并附带基础安全头。

## 已知限制

- 林溪音色的生成音频再分发授权在 mili-tts 官方 issue #24 尚无答复；公开分发音频建议先确认，或优先使用苏晴、陆川。
- 音质存在轻微高频噪声/电流声；多音字与英文单词仍可能读错（可借助「读法校对」面板检查）。
- 单次文本上限 3000 字；WAV 导出为单文件。
- 首次加载约 10.8 MB，弱网环境耗时较长，加载失败可点「重试加载」。

## 许可与致谢

本项目复用 [kevinzhow/mili-tts](https://github.com/kevinzhow/mili-tts) 的 WebAssembly 运行时与模型权重，依 **Apache-2.0** 协议授权，详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。页面设计与交互为本项目新增实现。
