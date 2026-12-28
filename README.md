# Genesis

**Language is the engine of creation.** 一张空白的三维片场。从一句话搭起场景，走进去，决定镜头怎么拍，再把首尾帧或预演视频交给视频模型。

![Genesis 导演模式，环绕中世纪城堡和护城河](director.jpg)

新世界仅有白色地面、天空和游戏 HUD。图中的城堡和河流是进入游戏后创建的。[查看初始画面](preview.jpg)

也可以在同一片场切换外景，保留地形高度、建筑、河道和机位。[查看山野外景实测](meadow.jpg)

## 本地运行

推荐 Node.js 22.12+ 和桌面版 Chrome。浏览器需要 WebGL 2、WebAssembly、Worker 和 IndexedDB。预演 MP4 导出还需支持 H.264 的 WebCodecs。

```sh
git clone https://github.com/codingOuch/genesis.git
cd genesis
npm ci
npm run dev
```

打开终端显示的本机地址。用 `npm run build` 检查类型并构建，用 `npm run preview` 运行生产预览。两种启动方式都带本地视频转发。只部署静态 `dist/` 时，需要另行实现同源的 `/genesis-comfy` 转发。

## 从白模到分镜

1. 右上角打开「世界设置」。可点击「本机 Ollama」获取本机 11434 端口的模型列表，或手动填写 OpenAI 兼容服务的 Base URL、Model 和 API Key。地址支持服务根路径和完整的 Chat Completions 地址。
2. 点击「测试连接」验证原生 Tool Calling，成功后点击「应用设置」。测试会请求模型调用只读工具，不发送游戏状态，也不修改场景。服务商可能收取少量费用。
3. 在底部指令栏逐条输入，例如下列四句。

> 在前方建造一座中世纪城堡。
>
> 在城堡周围生成一条河流。
>
> 将刚才的城堡扩大两倍。
>
> 为刚才的城堡创建一个 3 秒的横屏环绕镜头，保持白色背景，旗帜轻轻飘动。

前三步通过对象 ID 关联。护城河跟随城堡的移动和缩放。按 V 俯瞰或在设置中展开「当前世界」，可以检查对象 ID、位置、比例和环河半径。第四步创建可编辑的运镜预演并打开导演模式。模型无权提交渲染任务。

也可以从空白世界直接尝试以下复合指令。

> 切换到山野草甸外景，在前方建一座中世纪城堡，用护城河环绕它，然后为它创建一个 3 秒的横屏环绕镜头。阳光洒在红色尖顶和碧蓝河面上，旗帜随风飘动。

返回世界后可以继续说「在刚才城堡的东西两侧各生成一片森林，中心分别距城堡 28 米，每片半径 10 米，各 35 棵树，避开护城河」。从导演模式再次打开同一镜头即可看到新布景。每条创世指令中的操作一起提交、一起撤销。在世界设置或导演模式中点击「白模片场」可切回白色背景，若要移除所有已建物体则使用「重置」。

指令、近期成功的操作、玩家位置和世界摘要会发送给选择的语言模型。浏览器端直接调用，服务需允许跨域请求。远程地址使用 HTTPS，本机服务可用 HTTP 并留空密钥。语言模型名和地址保存在 localStorage，密钥只在当前页内存中使用。修改地址时清空当前密钥。切勿把密钥或私有工作流提交到仓库。

已有 Ollama 服务时无需额外启动。Windows 用户也可以使用 `scripts/start-ollama.ps1` 指向已安装的程序和模型目录。下面的 `-GpuLayers 20` 是 16 GB 显卡和 Gemma 4 26B 的一个实测配置，省略时由 Ollama 决定。脚本仅在子进程中应用参数，不改写已有权重或全局配置。

连接本机默认 11434 端口且未填写密钥时，Genesis 通过 `/api/show` 查询模型能力。对于默认开启思考且允许布尔开关的模型，会请求快速响应，再把暂存结果返回给模型核对、补齐遗漏步骤。其余服务继续使用各自的默认设置。可查阅 [Ollama 兼容接口说明](https://docs.ollama.com/api/openai-compatibility)。

```powershell
.\scripts\start-ollama.ps1 -OllamaExe 'X:\ollama\ollama.exe' -Models 'X:\ollama\models' -GpuLayers 20
```

### 导演模式

- 打开右上角场记板，选择拍摄主体、画幅和运镜，再点击「添加镜头」。可以使用环绕、推进、拉远、升起和固定镜头。自动构图跟随目标和画幅变化。
- 手动取景时，在时间轴定位，点击「自由取景」，移动、转向或调整视场角，再「记录机位」。点击金色节点跳到该机位。手动机位保留绝对坐标。
- 播放或拖动时间轴预览。点击「取景」下载 PNG，点击「导出预演」下载 24 fps 无 HUD 的静音 MP4。这两步均不调用生成模型。
- 点击「视频生成」，选择视频模型和参考方式，编辑提示词，检测服务后手动提交。生成期间可以返回世界。本地任务在同源页面刷新后能继续查询，最近六条成片链接只在渲染服务保留文件期间有效。下载重要成片以免丢失。

## 视频模型

| 方式 | 输入 | 连接测试 |
| --- | --- | --- |
| MiniMax H3 · 本机 ComfyUI（默认） | 首帧、首尾帧、参考图、运镜 MP4 | 检查节点和匹配的模型文件 |
| 自定义 ComfyUI API 工作流 | 由占位符决定，可用纯提示词、图像或 MP4 | 检查工作流中的节点类型 |
| MiniMax V2 · 云端 | 首帧、首尾帧、参考图、运镜视频 | 验证任务列表访问权限 |
| 万相 2.7 · 阿里云百炼 | 首帧或首尾帧 | 验证模型列表访问权限 |

云端需要单独填写可信的服务地址和视频 API Key。选择与账号地域对应的地址，确保服务或自有网关支持浏览器跨域访问。云端提交会上传相应素材和提示词，需二次确认，可能计费。测试连接不创建视频，也不保证有足够额度。停止查询不会停止云端计费。云端成片地址可能过期，不写入存档。

### 本机 MiniMax H3

需要已有支持 H3 的 ComfyUI 及相应权重。可直接使用运行在 `127.0.0.1:8080` 的服务。使用其他端口时，在启动 Vite 前设置 `GENESIS_COMFY_PORT`。使用 Windows 便携版时也可以在 PowerShell 中执行以下命令。

```powershell
.\scripts\start-comfy.ps1 -ComfyHome 'X:\ComfyUI_windows_portable' -Port 8080
$env:GENESIS_COMFY_PORT = '8080'
npm run dev
```

脚本使用便携版自带的 Python，限制监听本机，关闭自定义节点和联网下载，将输入、输出、用户数据和日志分离到仓库中被忽略的 `.local/`。不下载权重。已有 ComfyUI 服务时跳过脚本。

- 首帧与首尾帧使用 FL2VA，参考图和运镜视频使用 Ref2VA。需要相应的扩散模型、MiniMax H3 文本编码器和视频 VAE。通过 ComfyUI 的节点信息发现文件，优先匹配已有的量化版本，匹配到对应 Turbo LoRA 时使用加速采样。
- 首次建议选 3 秒、576 × 320 快速测试。按 24 fps 和 H3 的帧数步长取邻近值，3 秒对应 73 帧。首尾帧约束起止构图，运镜视频传入完整预演，最终画面由生成模型决定。内置工作流输出无音轨 MP4。
- 大模型首次载入可能需要数分钟。显存有限时，避免语言模型与视频模型同时常驻。使用本机 Ollama 默认地址时，点「为视频释放 Ollama 显存」可临时卸载当前语言模型，下一条指令会重新加载。任务可在导演模式查看。取消使用按 ID 取消的 ComfyUI 接口，不中断其他任务或清空整个队列。

### 接其他视频模型

可以先试用仓库附带的 [H3 首尾帧模板](examples/minimax-h3-fl2va.json)。模板使用量化版 FL2VA、对应的 8 步 Turbo LoRA 和新版 SaveVideo 参数。若本机文件名不同，请改成 ComfyUI 节点列出的文件名，或直接使用内置自动发现模式。模板只包含节点及输入参数，不包含权重和素材。

用「自定义 ComfyUI 工作流」导入自己信任的 **API 格式 JSON**。在「绑定工作流输入」里选择正向文本、首帧、尾帧或运镜视频，再按需映射尺寸、帧数和随机种子。留空的字段保留原值，导出模板可以复用绑定。也可预先将工作流里的正向提示词替换成 `{{prompt}}`。用 `LoadImage` 或 `LoadVideo` 绑定参考素材，最后接保存视频的输出节点。只有工作流显式引用的画面才会上传。请勿导入不受信任的工作流，ComfyUI 节点在本机运行。依赖自定义节点的工作流需自行启动装有这些节点的 ComfyUI。

| 占位符 | 运行时值 |
| --- | --- |
| `{{prompt}}` | 视频提示词，必须使用 |
| `{{first}}`、`{{last}}` | 自动上传的首尾帧 PNG 路径 |
| `{{video}}` | 自动上传的完整预演 MP4 路径 |
| `{{width}}`、`{{height}}` | 选定的输入宽度和高度 |
| `{{seconds}}`、`{{frames}}` | 整数秒数和 24 fps 的帧数 |
| `{{h3frames}}` | 本机 H3 对齐时间步后的实际帧数 |
| `{{seed}}` | 本次任务的整数随机种子 |

数值占位符在 JSON 中用带引号的字符串表示，整个字段等于占位符时会保留数值类型。若目标模型有不同的帧数约束，请在工作流中换算，或在 `video/providers.ts` 实现 `VideoProvider`。该接口把输入素材、服务检测、提交、查询和取消分开，扩展时无需修改 3D 渲染逻辑。服务协议可参见 [ComfyUI](https://docs.comfy.org/development/comfyui-server/comms_routes)、[MiniMax V2](https://platform.minimax.io/docs/api-reference/video-generation-v2-create) 和 [万相 2.7](https://help.aliyun.com/zh/model-studio/image-to-video-general-api-reference)。

## 控制

| 按键 | 功能 |
| --- | --- |
| 点击画面、鼠标、Esc | 捕获鼠标、转动视角、释放鼠标 |
| WASD、Shift、Space | 移动、加速、跳跃 |
| F、Space、Q | 切换飞行、上升、下降 |
| V、滚轮 | 切换俯瞰、俯瞰缩放 |
| E | 请求附近角色跟随或停留 |
| Enter | 输入或提交创世指令 |
| Ctrl+Z、Ctrl+Shift+Z | 撤销、重做 |

保存按钮覆盖当前来源下的单个 IndexedDB 存档。读档恢复世界、玩家、角色位置、分镜和视频提示词，不含对话、密钥、计时器相位和撤销记录。重置会回到空白世界。

## 架构和边界

- React、TypeScript、Vite、Three.js、Rapier、Zustand、IndexedDB、MediaBunny。
- `connection.ts` 处理 Chat Completions、JSON 及 SSE 工具流。`ai.ts` 向模型提供朝向、实时坐标、高度场摘要和已执行操作，支持查询后继续规划。`world.ts` 使用 JSON Schema 和 Ajv 验证参数，批量预演后提交。动态规则走受控操作，不执行模型生成的脚本。
- 同一批操作可用 `id: "focus"` 引用刚创建的对象。大型场景的模型上下文最多列出 24 个对象，优先保留焦点和各类对象的代表。模型可用 `queryWorld` 在指定坐标查询附近的 10 个对象和 5 项地形编辑。分镜摘要不包含视频提示词和机位数据。
- `land.ts` 与 `terrain.worker.ts` 生成确定性地形。`game.ts` 管理移动、碰撞和视角。`art.ts` 与 `sky.ts` 生成低多边形资产、光照和天气。`cinema.ts` 规划镜头和插值。`director.ts` 负责无界面取景、预览和编码。
- 可行走区域约 202 × 202 米。河流工具使用环形河道，洞穴使用岩石隧道。建筑为程序化外观，NPC 具备基础移动行为。昼夜默认暂停。每批最多 100 个操作，每个世界最多 750 个实体、120 项地形编辑、32 条规则、32 个镜头和每镜头 32 个机位。保留 50 步撤销记录。
- 创作流程参考 [TapNow CineMap 演示](https://www.youtube.com/watch?v=1GSy7fslSuI) 和 [3D 预演文档](https://docs.tapnow.ai/zh/docs/canvas/create-text-and-3d)。Genesis 独立实现，不包含第三方产品代码或美术素材。

## 测试

在已安装 Chrome 的机器上执行 `npm test`。默认使用隔离的临时服务和浏览器，覆盖物理、存档、凭据处理、流式工具调用、异常回滚、连续指令、运镜导出、视频协议和结果回放。默认测试使用协议样本，不消耗模型额度。运行时应用没有关键词指令回退。

真实测试另行启动 Vite 并设置 `GENESIS_URL` 为该页面地址，以下命令使用 PowerShell。语言测试只接受本机地址，视频测试会占用本机 GPU 并保存输出，建议分开运行。

```powershell
$env:GENESIS_URL = 'http://localhost:5173'
$env:GENESIS_LLM_URL = 'http://127.0.0.1:11434/v1'
$env:GENESIS_LLM_MODEL = 'gemma4:26b'
npm run test:live
```

```powershell
$env:GENESIS_COMFY_RENDER = '1'
npm run test:film
Remove-Item Env:GENESIS_COMFY_RENDER
```

`test:live` 通过页面发送四条真实语言指令，验证场景变化、镜头和读档。`test:film` 使用确定的世界操作构图，启用上述环境变量后会实际提交本机 H3 Ref2VA 并在浏览器检查播放。在 `test:live` 时设置 `GENESIS_COMFY_RENDER=1` 可进一步从恢复的镜头生成视频，重新加载页面并验证成片。用 `GENESIS_REFERENCE_MODE=pair` 改用首尾帧，用 `GENESIS_SHORT_EDGE=480` 调整短边分辨率。测试输出位于被忽略的 `.checks/`。

也可以用以下配置运行复合指令测试，同时验证外景、森林和分镜存档。最后一行会启动测试。仅当显式启用 `GENESIS_COMFY_RENDER` 时，测试才会加载仓库里的 H3 模板，提交到本机 ComfyUI，验证刷新、重新跟踪、播放和下载。请先核对模板文件名与本机权重是否一致。

```powershell
$env:GENESIS_SCENE = 'meadow'
$env:GENESIS_REFERENCE_MODE = 'workflow'
$env:GENESIS_SHORT_EDGE = '480'
# $env:GENESIS_COMFY_RENDER = '1'
npm run test:live
```

## 许可

项目原创代码采用 [MIT](LICENSE) 许可。仓库不分发模型权重。外部服务、模型和依赖分别受各自许可及使用条款约束。
