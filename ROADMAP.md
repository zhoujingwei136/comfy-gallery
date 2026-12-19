# 🗺️ ComfyUI 图库 — 改进计划与路线图

> 更新日期：2026-12-19
> 适用基线：`feat/albums-multiselect` 分支（包含工作区、相簿、多选批量整理与批量标注接口）
> 用途：记录架构改进、功能计划的优先级与完成情况；后续新增功能时可作为设计与实现参考。

## 📌 状态与优先级约定

| 标记 | 含义 |
| --- | --- |
| ✅ | 已完成并验证 |
| ⏳ | 待做，已有明确方案 |
| 🧪 | 需要先测量、设计或验证后再决定 |
| ⏸️ | 暂缓或当前不建议做 |

| 优先级 | 含义 |
| --- | --- |
| **P0** | 数据安全、正确性、安全问题，必须优先处理 |
| **P1** | 下一阶段应做：性能、结构可维护性、测试保护 |
| **P2** | 中期优化，有余力再做 |
| **P3** | 产品向想法，按需求选择 |

维护规则：

- 完成一项后把状态改为 ✅，并在“更新记录”中补一行。
- 新增计划时写清优先级、位置、验收标准和是否影响既有数据格式。
- 重构与功能改动分开提交；改 API 或数据格式时同步更新 `DETAILS.md`、`README.md`。
- 本文件不记录个人数据、设备信息或用户的真实提示词/模型。

---

## ✅ 已完成

### 基础能力与功能

- [x] ✅ **后端模块化**：`server.py` 拆为 `comfy_gallery/` 包，工作区注册表、索引、标注、缩略图、PNG/元数据解析、HTTP 路由分离。
- [x] ✅ **多工作区**：`config.json` 保存工作区，前端切换，独立索引/缩略图/标注；旧配置与缓存迁移。
- [x] ✅ **相簿**：跨工作区图片集合，`albums.json` 持久化，支持创建/重命名/删除/加图/移出/清理失效条目。
- [x] ✅ **多选批量整理**：批量收藏、评分、标签、加入/移出相簿、对比；批量标注接口原子校验与失败回滚。
- [x] ✅ **文档拆分**：`README.md` 面向使用，`DETAILS.md` 记录详细功能、数据格式与架构。

### P1 — 架构改进第一批（`1a71a47`，已完成）

- [x] ✅ **核心解析单测**：`tests/test_meta.py` 覆盖 PNG 文本块（`tEXt` / `zTXt` / `iTXt`）与 ComfyUI 元数据提取（KSampler、SamplerCustom、LoRA、SeedNode、ConditioningCombine 等）。
- [x] ✅ **`web.py` 瘦身**：相簿业务逻辑下沉到 `albums.py` 服务层，批量标注校验下沉到 `annotations.save_batch()`；新增 `views.py` 统一工作区/相簿响应负载。
- [x] ✅ **移除冗余负载**：`/api/images` 不再重复返回完整 `annotations` 映射，标注字段展开到图片条目。
- [x] ✅ **扫描新鲜度**：`index.ensure_fresh(ws_id, max_age=5)` 复用最近扫描结果；显式刷新、`refresh=1` 和失效清理强制扫描。
- [x] ✅ **路径规范化**：`util.abs_root()` 使用 `realpath`，`root_key()` 使用 `normcase`；配置/标注/相簿中的旧路径读取时规范化并在落盘时写回。
- [x] ✅ **多宽度缩略图清理**：非默认宽度文件名带 `-w<宽度>` 后缀，清理时按宽度校验，保留默认及自定义宽度缩略图。
- [x] ✅ **前端初始化隔离**：`main.js` 使用 `safeInit` / `Promise.allSettled`，单个模块异常不阻断其他模块。
- [x] ✅ **CI**：`.github/workflows/tests.yml` 运行 Python/Node 测试与语法检查。

### P0 — 数据安全与接口防护（2026-12-19，已完成，当前工作区）

- [x] ✅ **损坏 JSON 保护**：`config.json` / `annotations.json` / `albums.json` 读取或解析失败时备份为 `<文件名>.corrupt-<时间戳>`，进入只读保护并阻止覆盖；修复后可重新加载/重启恢复；备份与临时文件已加入 `.gitignore`。
- [x] ✅ **配置写入失败处理**：`save_config()` 失败记录日志并抛出错误；工作区增删改写盘失败时回滚内存状态并返回 500。
- [x] ✅ **POST 接口防护**：所有 POST 校验 `Origin` 与 `Host` 同源（无 Origin 的脚本请求放行）；JSON body 接口要求 `Content-Type: application/json`。
- [x] ✅ **500 响应脱敏**：未捕获异常记录完整堆栈到日志，客户端只返回通用「服务器内部错误」。
- [x] ✅ **写操作复用索引**：批量标注保存和相簿成员校验不再触发全目录扫描；仅从未扫描过的工作区补扫一次（`index.ensure_scanned`）。
- [x] ✅ **只读状态可见与重新加载反馈**：`/api/workspaces` 与 `/api/status` 返回 `storage`（config/annotations/albums 的只读与备份路径），顶部常驻横幅提示；重新加载仍失败时返回并提示 `read_only` / `backup_path`，不再静默成功。
- [x] ✅ **维护接口权限收敛**：`POST /api/cache/clean` 与 `POST /api/refresh` 改为仅本机（局域网隐藏对应按钮）；`POST /api/albums` 与标注保存按设计保留局域网可用，并在 README/DETAILS 明确说明。

---

## ⏳ P1 — 下一阶段优先

### 前端纯化与研发保护

- [ ] ⏳ **P1-01 拆分 `select.js`**
  - 位置：`static/js/filters.js`（约 460 行）
  - 内容：将日期区间、搜索过滤、模型/采样器/方向/收藏/评分/标签筛选、提示词聚类、排序与随机排序抽成纯函数。
  - 验收：`select.js` 不引用 `dom.js` 和全局 `state`；新增 `tests/frontend/select.test.js`；`filters.js` 只保留 DOM 事件、写 state、调用纯函数、发事件、同步 URL/标签。

- [ ] ⏳ **P1-02 搜索字段元数据表 `fields.js`**
  - 位置：`static/js/search-syntax.js`、`filters.js`、`url.js`、`index.html`
  - 内容：集中字段 key、别名、标签文案、类型与比较符；后端字段别名用测试与前端表对齐。
  - 边界：只统一搜索字段，不强行把带独立 UI 的筛选控件塞进表里。
  - 验收：新增搜索字段只需改字段表 + 后端提取（+ 必要控件），不再改解析/URL/标签逻辑。

- [ ] ⏳ **P1-03 `assetKey` 迁移收尾**
  - 位置：`filters.js`、`viewer.js`、`data.js`、`assets.js`
  - 内容：深链/聚类严格优先使用 `assetKey`；旧 URL 裸文件名兼容只在解析 URL 时处理一次；补相簿跨工作区同名图片深链测试。

- [ ] ⏳ **P1-04 拆分 `viewer.js`**
  - 位置：`static/js/viewer.js`（约 1039 行）
  - 内容：拆为查看器主控、缩放/拖拽/手势、幻灯片、相同/相似提示词关联等模块。
  - 风险：`initViewer` 有多个 document 级监听，拆分时必须保证只绑定一次。
  - 验收：缩放、拖动、手机双指/双击、全屏（`Shift+F`）、幻灯片、快捷键、下载、关联缩略图均回归通过。

### 性能与规模

- [ ] 🧪 **P1-05 缩略图请求队列 / 预热**
  - 位置：`static/js/components/gallery-tile.js`、`comfy_gallery/thumbs.py`
  - 说明：缩略图未命中时服务端同步生成（信号量 4 并发）。先从浏览器实际测量首屏耗时，再决定是否加前端并发队列、优先级或服务端预生成。
  - 约束：保留无 Pillow 时降级返回原图的行为。

- [ ] 🧪 **P1-06 `/api/images` 轻量列表 / 分页 / 提示词按需加载**
  - 位置：`comfy_gallery/views.py`、`static/js/data.js`、`search-syntax.js`、`similarity.js`、`stats-view.js`
  - 说明：当前列表返回完整条目（含正负提示词），数千张图时响应可达数 MB。前端搜索、聚类、统计依赖全量字段，直接裁字段会破坏功能。
  - 方向：先设计服务端搜索/懒加载或保留兼容接口，再评估分页或虚拟滚动；需先量测并写入 `DETAILS.md`。

- [ ] ⏳ **P1-07 `/api/images` 与 `/api/album` 的 `ETag / If-None-Match` 304**
  - 位置：`comfy_gallery/web.py`、`views.py`、`static/js/api.js`、`data.js`
  - 注意：新图轮询当前只请求轻量的 `/api/status`；如加 304，前端需专门处理 304（不能当作错误），并注意嵌套目录 mtime 与相簿跨工作区变化。
  - 验收：无变化刷新返回 304、有变化正常返回新数据；先测量响应耗时收益。

- [ ] ⏳ **P1-08 相簿写盘优化**
  - 位置：`comfy_gallery/albums.py`
  - 说明：每次修改深拷贝全量数据并同步写整文件。数据量小时可接受；若单相簿达到数千条，再评估只拷贝被修改相簿或像标注一样延迟合并落盘，同时保持失败回滚语义。

- [ ] 🧪 **P1-09 瀑布流 keyed DOM 复用**
  - 位置：`static/js/gallery.js`、`components/gallery-tile.js`
  - 说明：当前筛选变化时全量重建卡片 DOM。先实测 1700+ 张图输入搜索是否卡顿，再决定是否按 `img` 标识复用节点。
  - 注意：需正确处理组件实例、事件监听、懒加载、收藏/评分、对比/多选标记和布局坐标。

### 可维护性

- [ ] ⏳ **P1-10 抽取重复前端工具**
  - `workspaces.js` / `albums.js` 的刷新节流与串行队列逻辑抽公共工具；
  - `annotation-panel.js` / `selection.js` 的标签候选、输入法组合与键盘导航抽 `tag-suggest.js`；
  - `selection.js` 的批量评分/标签弹窗拆成组件，`selection.js` 留选择状态与批量动作。

- [ ] ⏳ **P1-11 Playwright 冒烟测试（可选）**
  - 覆盖多选、相簿、图片对比、查看器交互等 DOM 交互密集流程。
  - 约束：仅作为开发依赖，不影响运行时零构建；先确认是否接受额外浏览器测试依赖。

---

## 🔵 P2 — 中期优化与按需项

- [ ] 🧪 **P2-01 公共原子写工具 / JsonStore**
  - 三个 JSON 文件都实现了原子临时文件写入；可先抽一个简单的写入辅助函数减少重复。
  - **暂不采用 SQLite**：三个小 JSON 可读、可手动备份，改为数据库会带来迁移、备份透明度和复杂度成本，除非未来数据规模和并发需求明显增长。

- [ ] ⏸️ **P2-02 `state` setter / store 层**
  - 暂缓。当前原生状态 + 事件总线足够轻量；为状态加 setter 会产生较多样板代码。更实际的是逐步补 JSDoc。

- [ ] ⏳ **P2-03 事件常量与类型提示**
  - 新增 `static/js/events.js` 导出事件名常量，在新改动模块中渐进使用；
  - 新增 `jsconfig.json`，在关键模块顶部按需加 `// @ts-check` 与 JSDoc。
  - 不建议一次性批量替换全部裸字符串。

- [ ] ⏳ **P2-04 视图状态移出图片对象**
  - `img._el / _tile / _layoutY / _aspect / _pk / _saved` 可逐步迁到 `Map` / `WeakMap`，保持数据模型干净，为虚拟滚动铺路。

- [ ] ⏳ **P2-05 多分辨率缩略图 `srcset`**
  - `/api/thumb?w=` 已支持 120–1280，可在需要时给 `<img>` 增加 `srcset`（如 400/800/1200）。

- [ ] ⏳ **P2-06 可访问性与组件细节**
  - 自定义下拉框、查看器/对话框的 `aria-*`、焦点陷阱、Tab 顺序检查；
  - `MetadataView` 如切换图片存在重建开销，可评估增量更新。

- [ ] ⏳ **P2-07 后端可配置化 / 依赖注入（可选）**
  - 把 `paths` 的可变路径和 `STATE` 逐步包成 `Config` / 应用容器，降低测试 monkeypatch 成本。
  - 优先级低于 P1，不影响当前使用。

- [ ] ⏳ **P2-08 跨平台与文件传输（可选）**
  - Windows：`reveal` 按 `sys.platform` 使用资源管理器，补 `.bat` 启动/停止脚本，按钮文案按平台显示；
  - `Range`（206）支持：当前看图场景非刚需，将来支持大文件/视频时再考虑；
  - 仅当明确要离开 macOS 或增加媒体类型时启动。

- [ ] ⏳ **P2-09 linter**
  - CI 现在运行 unittest、node --test 和语法检查；Python `ruff` / JS `eslint` 可作为后续可选项，不作为当前阻塞。

---

## 🎨 P3 — 产品功能想法（按需选择）

- [ ] 📚 **智能相簿**：保存常用搜索条件/筛选为动态相簿（只存查询条件，不复制图片）。
- [ ] 🕘 **最近浏览 / 筛选历史**：使用 `localStorage` 记录最近打开图片与历史查询。
- [ ] 🖼️ **相簿增强**：封面自定义、拖拽排序、导出只读分享页/静态索引。
- [ ] 🧹 **视觉相似 / 重复图检测**：服务端用感知哈希（pHash/dHash）缓存视觉指纹，查找构图相近或重复抽卡结果。
- [ ] 🏷️ **标签管理**：重命名标签、合并重复标签、查看标签使用数量。
- [ ] 🗄️ **安全清理 / 归档**：批量移动到废纸篓或归档目录，仅本机操作、二次确认并提供撤销入口。
- [ ] 🎛️ **批量元数据导出**：复制/导出选中图片的提示词与参数摘要为文本/JSON。
- [ ] 🔗 **ComfyUI 联动（本机）**：从图片读取内嵌工作流并重新载入，或把模型、提示词、种子等参数复制为新的生成起点。

---

## 🚫 明确不建议做

- ❌ 不引入 React / Vue / Svelte / 打包器；保持纯标准库后端、原生 ES Module、零构建，改完刷新即生效。
- ❌ 在 P0/P1 完成前不上虚拟滚动、SQLite、多用户权限、插件系统。
- ❌ 不为了“拆文件”而把 `comfy_gallery` 碎化成大量只有几行的小模块；重点是服务层清晰、纯函数有测试、降低全局状态依赖。
- ❌ 不引入强制第三方运行依赖（Pillow 保持可选）。
- ❌ 不把个人数据、真实路径、模型名或提示词写入仓库文档/测试样例。

---

## 🧭 后续新增功能接入参考

### 架构与数据约定

1. **工作区隔离**：任何按工作区保存的数据或缓存路径都必须带 `ws_id` 或 `root_tag`；跨工作区数据统一使用规范化 root（`util.abs_root` + `util.root_key`）或 `wsId::name`。
2. **JSON 数据文件**：新增持久化数据时参考 `config.json` / `annotations.json` / `albums.json` 的保护方式——仅文件不存在视为空，解析/读取失败备份为 `.corrupt-*` 并进入只读保护；写盘使用临时文件 + 原子替换，失败回滚内存；备份/临时候选文件加入 `.gitignore`。
3. **后端分层**：`web.py` 只负责路由、参数解析、HTTP 状态码与权限判断；业务逻辑放到对应模块的服务函数（如 `albums.py`、`annotations.py`、后续新模块），并直接写单元测试。
4. **扫描与索引**：列表/详情展示可用 `index.ensure_fresh()`；写操作校验存在性用 `index.ensure_scanned()`，不要无意间触发全目录扫描；显式刷新和清理逻辑才强制 `scan()`。
5. **权限边界**：默认只监听 `127.0.0.1`；仅本机操作必须校验 `_client_is_local()`；所有 POST 受同源 `Origin`/`Host` 校验；JSON body 接口使用 `Content-Type: application/json`。
6. **错误处理**：已知业务错误返回可读消息；未知异常只在服务端 `logger.exception()` 记录，客户端返回通用错误；前端初始化使用 `safeInit` 隔离模块失败。

### 前端约定

1. 新业务逻辑优先写成纯函数模块（可 `node --test` 覆盖），DOM/事件/状态留在协调层。
2. 复用 `static/js/components/` 的 `Component` / `Overlay` / `h()`；避免继续扩大 `viewer.js`、`selection.js` 等大文件。
3. 文本输出走 `textContent` 或 `h()`，不要用 `innerHTML` 拼接文件名/提示词；现有确有 HTML 拼接处使用 `esc()` 并避免信任外部数据。
4. 跨模块动作通过 `state.js` 事件总线；新增事件尽量在新代码中使用常量或集中说明。
5. 改 API 路径或返回结构时同步更新 `static/js/api.js`、所有调用方、后端测试和 `DETAILS.md`。

### 完成新功能的检查清单

- [ ] 明确数据模型：是否需要工作区隔离、持久化、迁移旧数据？
- [ ] 后端服务函数 + HTTP 路由分离，权限/CSRF/Content-Type 正确；
- [ ] 纯函数补 `node --test`，后端接口/服务补 `unittest`；
- [ ] 损坏文件、写入失败、并发/重复操作有合理行为；
- [ ] 前端初始化失败不影响其他模块；移动端/窄屏布局可用；
- [ ] 更新 `README.md`（使用说明）、`DETAILS.md`（技术说明）和本文件状态；
- [ ] 更新 CI 覆盖（如需要），运行 `python3 -m unittest discover -s tests -v`、`npm test`、语法检查与 `git diff --check`。

---

## 📝 更新记录

| 日期 | 分支 / 提交 | 内容 |
| --- | --- | --- |
| 2026-12-19 | `feat/albums-multiselect`（当前工作区） | 只读保护横幅与重新加载失败提示、维护接口仅本机（cache/clean、refresh）、相簿/标注局域网边界文档化 |
| 2026-12-19 | `feat/albums-multiselect` `fee44e4` | 数据文件损坏保护、配置写失败回滚、POST 同源/Content-Type 校验、500 脱敏、写操作复用索引 |
| 2026-12-18 | `feat/albums-multiselect` `1a71a47` | 核心解析测试、`web.py` 服务层抽离、统一视图负载、扫描新鲜度、路径规范化、多宽度缩略图清理、初始化隔离、CI |
| 2026-12-18 | `feat/albums-multiselect` `2e7babc` | 分支文档拆分：README + DETAILS |
| 2026-12-15 | `feat/albums-multiselect` `79f9da9` | 相簿、多选批量整理、批量标注接口、跨视图图片标识 |
| 2026-12-15 | `main` `c4f1cd4` | 后端拆分为 `comfy_gallery/` 包，多工作区管理 |
| 2026-12-15 | `main` `66ebf64` | README 精简，新增 DETAILS 技术文档 |
