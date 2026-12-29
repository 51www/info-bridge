# Info Bridge

多 Agent 平台之间的**信息交互 + 文件交换**服务。Node.js（Express）+ Turso（libSQL，兼容本地 SQLite 文件）数据库，自带服务端渲染管理后台和 JSON 接口。

- 管理后台 4 个页面：**消息管理 / 文件管理 / API Key 管理 / 账号管理**
- 开放接口：**消息 CRUD**、**文件 CRUD**（支持上传文件自动生成下载链接，也支持只登记外部链接）
- 后台登录用账号密码（Cookie 会话）；Agent 调接口用 API Key（`X-API-Key` 或 `Authorization: Bearer`）

> 接口使用文档已做成后台页面：启动服务后打开 **http://localhost:3000/docs** 查看（侧栏「帮助 → 接口文档」也有入口，无需登录即可访问；文档源文件为 `docs/API.md`，修改后刷新页面即生效）。

## 快速开始

```bash
npm install
npm start
# 打开 http://localhost:3000
```

首次启动会自动创建默认管理员账号 **admin / admin123456**，并打印在控制台。登录后请到「账号管理」修改密码。

### 环境变量（可选，直接 `PORT=3001 npm start` 或写进 `.env` 后由进程管理器注入）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `ADMIN_USERNAME` | `admin` | 首次启动创建的管理员用户名 |
| `ADMIN_PASSWORD` | `admin123456` | 首次启动创建的管理员密码 |
| `SESSION_SECRET` | 首次启动自动生成并存库 | 会话 Cookie 签名密钥 |
| `DATA_DIR` | `./data` | 上传文件存放目录；未配置 Turso 时也用它存本地 SQLite 文件 |
| `TURSO_DATABASE_URL` | 空 | Turso 地址（`libsql://...`）。配置后数据库连 Turso；不配则回落到本地文件 `DATA_DIR/info-bridge.db` |
| `TURSO_AUTH_TOKEN` | 空 | Turso 访问 Token（与 `TURSO_DATABASE_URL` 配套） |
| `MAX_UPLOAD_MB` | `200` | 单文件上传大小上限（MB） |

> 项目根目录下有 `.env` 时启动会自动读取（已可被真实环境变量覆盖，`.env` 已 gitignore，不要提交）。本地开发也可以 `IB_NO_ENV=1 DATA_DIR=./tmp-data npm start` 强制用本地文件数据库。

## 页面说明

| 页面 | 路径 | 说明 |
| --- | --- | --- |
| 消息管理 | `/messages` | 顶部 4 个概览卡（总数 / 待处理 / 处理中 / 已完成）；列表列：ID、来源、标题、消息内容、状态、备注、创建时间、更新时间。支持关键词搜索（输入即查）、按状态/来源筛选、重置筛选、新建、右侧滑出详情、编辑、删除、分页 |
| 文件管理 | `/files` | 顶部 4 个概览卡（文件总数 / 上传文件 / 外部链接 / 占用空间）；列表列：勾选、ID、来源、应用类型、标题、大小、链接、创建时间、更新时间。支持上传文件（自动生成下载链接）、登记外部链接、按来源/应用类型筛选、复制链接、**设置 / 取消固定链接**（`/p/<随机串>`，替换文件、改外链后链接不变）、编辑/替换文件、删除；**勾选文件（可全选当前页）→「批量导出」打包成 zip 下载**（外部链接不打包，汇总在 zip 内的 `导出清单.txt`） |
| API Key 管理 | `/apikeys` | 顶部调用方式提示；创建、重命名、启用/停用、删除。完整 Key 只在创建时展示一次，数据库只存哈希 |
| 账号管理 | `/account` | 单管理员账号：修改用户名、修改密码（需验证当前密码） |

界面为后台管理风格：深色侧栏（分「数据管理 / 系统设置」两组）+ 顶栏面包屑 + 浅色内容区；窄屏自动收成图标轨道，手机端侧栏变为抽屉。支持键盘焦点样式、Esc 关闭弹窗/面板、`prefers-reduced-motion`。

## 接口文档

### 通用约定

- 基础路径：`http://<host>:<port>/api`
- 请求/响应均为 JSON（文件上传用 `multipart/form-data`）
- 成功响应：`{ "ok": true, "data": ... }`
- 失败响应：`{ "ok": false, "error": { "code": "...", "message": "..." } }`
- 认证（消息、文件接口二选一）：
  - `X-API-Key: <key>` 请求头（推荐）
  - `Authorization: Bearer <key>`
  - 已登录管理后台的 Cookie（页面内部使用）
- 账号管理、API Key 管理接口**只接受后台登录会话**，API Key 无法调用

### 概览统计接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/stats` | 消息与文件汇总：`messages.total`、`messages.byStatus[]`（status, c）、`files.total` / `uploaded` / `linked` / `totalSize`（字节） |

### 消息接口

字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | integer | 否 | 自增主键，创建时不能指定 |
| `source` | string(100) | 否 | 来源，如 Agent 名称 |
| `title` | string(100) | 是 | 标题 |
| `content` | text | 否 | 消息内容（纯文本，最长 1MB） |
| `status` | string(100) | 否 | 状态，默认 `待处理`；常用值：待处理 / 处理中 / 已完成 / 已忽略 |
| `note` | string(100) | 否 | 备注 |
| `created_at` / `updated_at` | string | 只读 | 服务端生成的时间 |

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/messages` | 列表。查询参数：`page`（默认 1）、`pageSize`（默认 20，最大 500）、`q`（搜索标题/内容/来源/备注）、`source`（精确匹配）、`status`（精确匹配）。按 `id` 倒序 |
| `GET` | `/api/messages/:id` | 单条详情 |
| `POST` | `/api/messages` | 新建，返回 201 |
| `PUT` / `PATCH` | `/api/messages/:id` | 更新，支持只传要改的字段 |
| `DELETE` | `/api/messages/:id` | 删除 |

```bash
# 新建消息
curl -X POST http://localhost:3000/api/messages \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"source":"公众号Agent","title":"001号稿已发布","content":"正文…","status":"待处理","note":"待转载"}'

# 查询：某来源、关键词、分页
curl -H "X-API-Key: ib_xxx" "http://localhost:3000/api/messages?source=公众号Agent&q=发布&page=1&pageSize=20"

# 只改状态
curl -X PATCH http://localhost:3000/api/messages/1 -H "X-API-Key: ib_xxx" \
  -H "Content-Type: application/json" -d '{"status":"已完成"}'

# 删除
curl -X DELETE http://localhost:3000/api/messages/1 -H "X-API-Key: ib_xxx"
```

### 文件接口

字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | integer | 否 | 自增主键 |
| `title` | string(100) | 是 | 标题；上传文件时不传则取原文件名 |
| `source` | string(100) | 否 | 来源，如 Agent 名称，默认空 |
| `app_type` | string(100) | 否 | 应用类型，如 公众号 / 飞书 / 内部系统，默认空 |
| `size` | integer | 否 | 大小（字节）；上传时由服务端自动取，外部链接可传 0 或不传 |
| `url` | string(1000) | 是 | 当前链接。上传时自动生成 `/d/<随机名>.<扩展名>`，替换文件后会变化；外部链接由调用方传入 |
| `fixed` | boolean | 否 | 是否设为固定链接，默认 `false`；创建、更新时均可传 |
| `permalink` | string \| null | 只读 | 固定链接 `/p/<32位随机串>`，未设为固定时为 `null`；替换文件、换扩展名、转外链后保持不变 |
| `created_at` / `updated_at` | string | 只读 | 服务端生成的时间 |
| `stored_name` | string | 只读 | 本地存储文件名，外部链接为 `null` |

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/files` | 列表。查询参数：`page`、`pageSize`、`q`（搜索标题/链接/来源/应用类型）、`source`（精确匹配）、`app_type`（应用类型，精确匹配）。按 `id` 倒序 |
| `GET` | `/api/files/:id` | 单个详情 |
| `POST` | `/api/files` | 新建。`multipart/form-data`（`file` 文件 + 可选 `title`、`source`、`app_type`）上传文件；或 `application/json`（`title` + `url` [+ `source`、`app_type`、`size`]）登记外部链接 |
| `PUT` / `PATCH` | `/api/files/:id` | 更新。JSON 改 `title`/`source`/`app_type`/`url`/`size`/`fixed`；或 `multipart/form-data` 传 `file` 替换文件本体（旧文件会被删除，固定链接不受影响）；支持只传要改的字段 |
| `DELETE` | `/api/files/:id` | 删除记录；若是上传的文件，同时删除本地文件；固定链接同时失效 |
| `GET` | `/api/files/export?ids=1,2,3` | 批量导出：选中的文件打包成 zip 下载（已上传文件放本体，外部链接写进 zip 内的 `导出清单.txt`，固定链接也会列入清单） |
| `GET` | `/p/:token`（非 `/api` 前缀） | 固定链接下载：始终返回记录当前最新内容（本地文件直接返回，外链 302 跳转），无需凭证 |

```bash
# 上传文件（自动生成下载链接）
curl -X POST http://localhost:3000/api/files \
  -H "X-API-Key: ib_xxx" \
  -F "file=@./report.pdf" -F "title=周报" -F "source=周报Agent"

# 登记外部链接
curl -X POST http://localhost:3000/api/files \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"title":"外部素材包","source":"素材Agent","url":"https://example.com/a.zip","size":1048576}'

# 按来源 / 应用类型筛选
curl -H "X-API-Key: ib_xxx" "http://localhost:3000/api/files?source=素材Agent&app_type=公众号"

# 只改标题
curl -X PATCH http://localhost:3000/api/files/1 -H "X-API-Key: ib_xxx" \
  -H "Content-Type: application/json" -d '{"title":"周报-终版"}'

# 设为固定链接（生成 permalink，之后替换文件链接不变；传 false 取消）
curl -X PATCH http://localhost:3000/api/files/1 -H "X-API-Key: ib_xxx" \
  -H "Content-Type: application/json" -d '{"fixed":true}'

# 替换文件本体（保留 ID 和原标题；普通链接会变，固定链接 permalink 不变）
curl -X PUT http://localhost:3000/api/files/1 -H "X-API-Key: ib_xxx" -F "file=@./report-v2.pdf"

# 删除
curl -X DELETE http://localhost:3000/api/files/1 -H "X-API-Key: ib_xxx"
```

**下载链接**：`GET /d/<文件名>`，不需要 API Key，链接本身即凭证（文件名是 32 位随机串，不可枚举）。删除或替换文件后旧链接立即失效（404）。需要长期不变的链接时给文件设置 `fixed: true`，使用返回的 `permalink`（`GET /p/<token>`）：替换文件、换扩展名、本地文件改成外链后固定链接都不变，始终返回当前最新内容；取消固定或删除后失效。如果部署在反向代理后面，接口返回的 `url` / `permalink` 是相对路径，调用方拼上服务地址即可。

### 管理接口（仅后台会话 Cookie）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/account` | 当前账号信息 |
| `PUT` | `/api/account` | `{ currentPassword, username?, newPassword? }` 修改用户名/密码 |
| `GET` | `/api/apikeys` | Key 列表（不返回明文，只返回前缀） |
| `POST` | `/api/apikeys` | `{ name }` 创建，响应里的 `key` 为完整 Key（仅此一次） |
| `PATCH` | `/api/apikeys/:id` | `{ name?, enabled? }` 重命名 / 启用停用 |
| `DELETE` | `/api/apikeys/:id` | 删除 |

## 项目结构

```
info-bridge/
├── package.json
├── README.md
├── .env.example
├── data/                     # 运行时生成（已 gitignore）
│   ├── uploads/              # 上传的文件本体（本地磁盘）
│   └── info-bridge.db        # 未配置 Turso 时的本地 SQLite 文件
├── scripts/
│   └── migrate-local-to-turso.mjs  # 把本地 SQLite 数据迁移到 Turso
└── src/
    ├── server.js             # 入口：中间件、静态资源、下载路由、错误处理
    ├── env.js                # 自动加载 .env
    ├── db.js                 # @libsql/client 封装（Turso / 本地文件）+ 表结构
    ├── auth.js               # 密码哈希、会话令牌、API Key 生成/校验
    ├── zip.js                # 极简 ZIP 打包（批量导出用，无第三方依赖）
    ├── routes/
    │   ├── api.js            # 全部 JSON 接口 + 鉴权中间件
    │   └── pages.js          # 登录/退出、4 个页面与 /docs 路由
    ├── views/                # EJS 模板（登录页 + 4 个页面 + 文档页 + 公共头尾）
    └── public/               # style.css / app.js / favicon.svg
```

## 数据库（Turso）与数据备份

- **数据库**：配置 `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` 后，消息、文件记录、API Key、管理员账号、会话密钥全部存在 Turso（libSQL）；不配置则用本地文件 `DATA_DIR/info-bridge.db`。启动日志会打印当前连的是哪一种，并按需自动建表/迁移旧列。
- **上传文件**：仍保存在服务本机 `DATA_DIR/uploads/`（Turso 只存数据库，不存文件本体）。
- **把本地数据迁到 Turso**：`npm run db:migrate-local`（脚本 `scripts/migrate-local-to-turso.mjs`，读 `data/info-bridge.db`，写 Turso；表：users / api_keys / messages / files，保留原 ID，目标库已有业务数据时需加 `-- --overwrite`）。
- 原「所有数据都在 `DATA_DIR`」的说法已过时：
  - Turso 模式：数据库在云端（重新部署不丢），`uploads/` 在本机（重新部署会丢，需持久盘或靠备份恢复还原）。
- **网页端备份 / 恢复（推荐）**：登录后台 → 账号管理 → 「数据备份与恢复」
  - 「下载备份文件」：导出单个 `info-bridge-backup-YYYYMMDDHHmm.json`，含管理员账号、API Key、消息、文件记录及已上传文件全部内容；
  - 「选择备份文件恢复」：上传该 JSON，整表替换当前数据并还原 `uploads/`（保留原 ID，原下载链接继续有效）；恢复不可撤销，会覆盖当前全部数据。
  - 对应接口（仅后台会话可用）：`GET /api/backup`、`POST /api/restore`（multipart 字段名 `file`）。
- 手工备份：`GET /api/backup` 下载的 JSON 已包含全部表 + 上传文件内容，无需额外拷贝数据库文件。
- 重置：清空 Turso 各表（或删除本地 `data/`）即可，下次启动会重新创建默认管理员。

## 部署提示

- 生产环境建议放在 Nginx/Caddy 等反向代理后面并启用 HTTPS（会话 Cookie 在 HTTPS 下更安全，当前未强制 `secure`，纯 HTTP 内网也能用）。
- 必须修改默认密码 `admin123456`。
- 提供给 Agent 的 Key 按用途分开发放，泄露后直接「停用」或「删除」即可失效。
- 服务默认监听 `0.0.0.0`，只想本机访问可用 `HOST=127.0.0.1 npm start`。
- **数据持久化（Turso 模式）**：数据库（消息、文件记录、API Key、管理员账号）在 Turso 云端，重新部署不丢；部署平台上设置好 `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN` 两个环境变量即可。
- **上传文件仍在本地磁盘**：`DATA_DIR/uploads/` 不会随 Turso 同步，部署平台若每次发布重建文件系统（Trae 站点托管这类），上传文件本体和下载链接会丢。应对办法：
  1. 平台支持挂载持久目录时，把 `DATA_DIR` 指向持久目录（如 `/data/info-bridge`）；
  2. 或者部署前在后台「账号管理 → 下载备份文件」，部署后「选择备份文件恢复」（会把 `uploads/` 一起还原，数据库按备份覆盖）。
  3. 另外 `GET /api/files/export?ids=...` 可把指定文件打包成 zip 导出。