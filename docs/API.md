# Info Bridge 接口使用文档

> 适用版本：当前 main 分支（v1）。面向需要调用 Info Bridge 进行**消息传递**与**文件交换**的 Agent / 脚本 / 服务。
> 后台页面操作与部署说明见项目根目录 `README.md`。

---

## 目录

1. [概述与快速开始](#1-概述与快速开始)
2. [通用约定](#2-通用约定)
3. [消息接口](#3-消息接口)
4. [文件接口](#4-文件接口)
5. [概览统计接口](#5-概览统计接口)
6. [管理接口（后台会话）](#6-管理接口后台会话)
7. [接入示例](#7-接入示例)
8. [限制、错误码与注意事项](#8-限制错误码与注意事项)

---

## 1. 概述与快速开始

Info Bridge 对外提供两类能力：

| 能力 | 说明 |
| --- | --- |
| 消息 | 多个 Agent 之间传递结构化消息（来源、标题、内容、状态、备注），支持增删改查、搜索、筛选 |
| 文件 | 上传文件到服务生成下载链接（可设为固定链接），或仅登记外部 URL，统一管理文件元信息与 `app_type` 应用类型 |

**Base URL**：`http://<你的服务地址>:<端口>`，本地默认 `http://localhost:3000`。下文示例统一用 `http://localhost:3000`。

### 三步上手

1. **在后台创建 API Key**：打开管理后台 → `API Key 管理` → `创建 API Key`，填写名称（如「公众号Agent」）。完整 Key（形如 `ib_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`）**只在创建时展示一次**，请立即保存。
2. **带上 Key 调接口**：所有业务接口在请求头携带 `X-API-Key: <Key>`（也支持 `Authorization: Bearer <Key>`）。
3. **开始调用**：

```bash
# 发一条消息
curl -X POST http://localhost:3000/api/messages \
  -H "X-API-Key: ib_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"source":"公众号Agent","title":"001号稿已发布","content":"正文已上线","status":"待处理","note":"待转载"}'

# 查消息列表
curl "http://localhost:3000/api/messages?status=待处理&pageSize=10" \
  -H "X-API-Key: ib_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

---

## 2. 通用约定

### 2.1 认证方式

| 凭证 | 适用接口 | 传递方式 |
| --- | --- | --- |
| **API Key**（推荐给 Agent / 脚本） | `/api/messages*`、`/api/files*`、`/api/stats` | 请求头 `X-API-Key: <Key>`，或 `Authorization: Bearer <Key>` |
| **后台会话 Cookie** | 管理后台页面使用的全部接口 | 登录 `/login` 后的 `ib_session` Cookie（浏览器自动携带） |

- 管理接口 `/api/account*`、`/api/apikeys*` **只接受后台会话 Cookie**，用 API Key 调用会返回 401。
- 文件下载链接 `/d/<文件名>` 与固定链接 `/p/<token>` **不需要任何凭证**（随机串即凭证）。
- API Key 可在后台随时停用或删除，停用后立即失效（返回 401 `INVALID_API_KEY`）。
- 每个 Key 会记录最近使用时间（后台列表可见），便于排查是谁在调用。

### 2.2 请求格式

- 普通接口：`Content-Type: application/json`，请求体为 JSON（上限 2MB）。
- 文件上传：`Content-Type: multipart/form-data`。
- 查询参数放在 URL 上，中文需 URL 编码（curl 可用 `--data-urlencode` 配合 `-G`）。

### 2.3 响应格式

所有 `/api/*` 接口返回统一 JSON：

**成功**

```json
{ "ok": true, "data": { } }
```

列表类接口的 `data` 固定为：

```json
{ "ok": true, "data": { "items": [], "total": 0, "page": 1, "pageSize": 20 } }
```

**失败**

```json
{ "ok": false, "error": { "code": "BAD_REQUEST", "message": "标题（title）不能为空" } }
```

### 2.4 分页与时间

- 分页参数：`page`（默认 1）、`pageSize`（默认 20，最大 500），均从 1 开始；越界自动修正（`page >= 1`，`pageSize` 限制在 1~500）。
- 列表默认按 `id` 倒序（最新的在前）。
- 时间字段格式统一为 `YYYY-MM-DD HH:mm:ss`（服务器本地时间，字符串）。

### 2.5 资源 ID

资源 ID 为正整数；`/api/*` 路径中的 ID 必须为纯数字，否则返回 400 `BAD_REQUEST`（`ID 不合法`）。文件下载路径 `/d/<文件名>` 与固定链接 `/p/<token>` 使用随机串，不是资源 ID，详见第 4 节。

---

## 3. 消息接口

### 3.1 字段说明

| 字段 | 类型 | 必填 | 长度限制 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | integer | 只读 | — | 自增主键，创建时不可指定 |
| `source` | string | 否 | ≤ 100 字 | 消息来源，如 Agent 名称 / 平台名；默认空字符串 |
| `title` | string | **是** | ≤ 100 字 | 消息标题，不能为空 |
| `content` | string (text) | 否 | ≤ 1,048,576 字（1MB） | 消息内容，纯文本，可含换行；默认空字符串 |
| `status` | string | 否 | ≤ 100 字 | 状态，默认 `待处理`；常用值：`待处理` / `处理中` / `已完成` / `已忽略`，也可自定义 |
| `note` | string | 否 | ≤ 100 字 | 备注；默认空字符串 |
| `created_at` | string | 只读 | — | 创建时间，服务端生成 |
| `updated_at` | string | 只读 | — | 更新时间，每次修改后刷新 |

> 文本字段前后空白会被自动去除（`content` 原样保留）。超长时返回 400，并在 `message` 中给出具体字段与当前长度。

### 3.2 接口列表

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/messages` | 消息列表（分页、搜索、筛选） |
| `GET` | `/api/messages/:id` | 单条消息详情 |
| `POST` | `/api/messages` | 新建消息，成功返回 `201` |
| `PUT` / `PATCH` | `/api/messages/:id` | 更新消息（只传要改的字段即可，两者等价） |
| `DELETE` | `/api/messages/:id` | 删除消息，返回 `{ "id": 1 }` |

列表查询参数：

| 参数 | 说明 |
| --- | --- |
| `page` | 页码，默认 1 |
| `pageSize` | 每页条数，默认 20，最大 500 |
| `q` | 关键词，模糊匹配 `title` / `content` / `source` / `note` |
| `source` | 来源，**精确匹配** |
| `status` | 状态，**精确匹配** |

多个条件之间为 AND 关系。

### 3.3 请求与响应示例

**新建消息**

```bash
curl -X POST http://localhost:3000/api/messages \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{
    "source": "公众号Agent",
    "title": "001号稿已发布",
    "content": "第一行内容\n第二行内容",
    "status": "待处理",
    "note": "需要转载"
  }'
```

```json
{
  "ok": true,
  "data": {
    "id": 1,
    "source": "公众号Agent",
    "title": "001号稿已发布",
    "content": "第一行内容\n第二行内容",
    "status": "待处理",
    "note": "需要转载",
    "created_at": "2026-12-26 20:14:02",
    "updated_at": "2026-12-26 20:14:02"
  }
}
```

**查询列表**

```bash
# 来源=公众号Agent 且 关键词包含“发布”，第 1 页每页 20 条
curl -G http://localhost:3000/api/messages \
  -H "X-API-Key: ib_xxx" \
  --data-urlencode "source=公众号Agent" \
  --data-urlencode "q=发布" \
  -d "page=1" -d "pageSize=20"
```

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "id": 1,
        "source": "公众号Agent",
        "title": "001号稿已发布",
        "content": "第一行内容\n第二行内容",
        "status": "待处理",
        "note": "需要转载",
        "created_at": "2026-12-26 20:14:02",
        "updated_at": "2026-12-26 20:14:02"
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 20
  }
}
```

**只改状态**（只传要改的字段；至少要传一个可更新字段，否则 400）

```bash
curl -X PATCH http://localhost:3000/api/messages/1 \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"status":"已完成"}'
```

**删除**

```bash
curl -X DELETE http://localhost:3000/api/messages/1 -H "X-API-Key: ib_xxx"
# => {"ok":true,"data":{"id":1}}
```

**常见错误**

| 场景 | HTTP | code | message 示例 |
| --- | --- | --- | --- |
| 未带任何凭证 | 401 | `UNAUTHORIZED` | `未登录或 API Key 缺失` |
| Key 错误 / 已停用 | 401 | `INVALID_API_KEY` | `API Key 无效或已停用` |
| 标题为空 | 400 | `BAD_REQUEST` | `标题（title）不能为空` |
| 字段超长 | 400 | `BAD_REQUEST` | `标题（title） 长度不能超过 100 个字符（当前 101）` |
| 更新时没有任何可改字段 | 400 | `BAD_REQUEST` | `没有可更新的字段（可更新 source/title/content/status/note）` |
| 消息不存在 | 404 | `NOT_FOUND` | `消息不存在` |

---

## 4. 文件接口

支持两种登记方式：

1. **上传文件**：文件内容保存到服务端数据库（`file_blobs` 表，重启/多实例不丢失），自动生成当前下载链接 `url` 和大小 `size`；可另设为固定链接 `permalink`。
2. **登记外部链接**：只保存你提供的 `url`（文件仍在别处），适合引用网盘 / CDN 上的文件。

### 4.1 字段说明

| 字段 | 类型 | 必填 | 长度限制 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | integer | 只读 | — | 自增主键 |
| `title` | string | 上传时否 / 登记链接时**是** | ≤ 100 字 | 标题；上传时不传默认取原文件名 |
| `source` | string | 否 | ≤ 100 字 | 来源，如 Agent 名称；默认空字符串 |
| `app_type` | string | 否 | ≤ 100 字 | 应用类型，如 公众号 / 飞书 / 内部系统；默认空字符串 |
| `size` | integer | 否 | — | 大小（字节）；上传时由服务端自动取，外部链接可传 0 或不传 |
| `url` | string | 上传时自动生成 / 登记链接时**是** | ≤ 1000 字 | 当前链接；上传生成形如 `/d/<32位随机名>.<扩展名>`，替换文件后会变化；外部链接由调用方传入 |
| `fixed` | boolean | 否 | — | 是否设为固定链接，默认 `false`；创建、更新时均可传 |
| `permalink` | string \| null | 只读 | — | 固定链接形如 `/p/<32位随机串>`；未设为固定时为 `null`。**固定链接在替换文件、改扩展名、本地文件换成外链后均保持不变** |
| `created_at` | string | 只读 | — | 创建时间 |
| `updated_at` | string | 只读 | — | 更新时间 |
| `stored_name` | string \| null | 只读 | — | 服务端存储文件名（`file_blobs` 主键）；外部链接为 `null` |

### 4.2 接口列表

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/files` | 文件列表（分页、搜索、筛选） |
| `GET` | `/api/files/:id` | 单个文件详情 |
| `POST` | `/api/files` | 新建：上传文件（multipart）或登记外部链接（JSON），成功返回 `201` |
| `PUT` / `PATCH` | `/api/files/:id` | 更新：JSON 改元信息，或 multipart 传 `file` 替换文件本体 |
| `DELETE` | `/api/files/:id` | 删除记录；若是上传的文件，同时删除本地文件 |
| `GET` | `/api/files/export` | 批量导出：把选中的文件打包成 zip 下载（`ids` 逗号分隔） |
| `GET` | `/d/:name`（非 `/api` 前缀） | 下载上传的文件，**无需凭证** |
| `GET` | `/p/:token`（非 `/api` 前缀） | 通过固定链接下载当前最新内容（或跳转外部链接），**无需凭证** |

列表查询参数：

| 参数 | 说明 |
| --- | --- |
| `page` / `pageSize` | 同消息接口（默认 20，最大 500） |
| `q` | 关键词，模糊匹配 `title` / `url` / `source` / `app_type` |
| `source` | 来源，**精确匹配** |
| `app_type` | 应用类型，**精确匹配** |

### 4.3 上传文件（multipart/form-data）

表单字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `file` | **是** | 文件本体，单文件；大小上限默认 200MB（由服务端 `MAX_UPLOAD_MB` 配置） |
| `title` | 否 | 标题，不传默认取上传的文件名（中文文件名会正确解码） |
| `source` | 否 | 来源 |
| `app_type` | 否 | 应用类型（最多 100 字） |
| `fixed` | 否 | 传 `1` / `true` 时直接设为固定链接 |

```bash
curl -X POST http://localhost:3000/api/files \
  -H "X-API-Key: ib_xxx" \
  -F "file=@./report.pdf" \
  -F "title=周报" \
  -F "source=周报Agent" \
  -F "app_type=公众号"
```

```json
{
  "ok": true,
  "data": {
    "id": 1,
    "title": "周报",
    "source": "周报Agent",
    "app_type": "公众号",
    "size": 48213,
    "url": "/d/564fb775cb8a70f9d66b10a89f9060b4.pdf",
    "stored_name": "564fb775cb8a70f9d66b10a89f9060b4.pdf",
    "fixed": false,
    "permalink": null,
    "created_at": "2026-12-26 20:14:08",
    "updated_at": "2026-12-26 20:14:08"
  }
}
```

> 返回的 `url` 是**相对路径**。其他 Agent 下载时拼上服务地址即可：`http://localhost:3000` + `url`。
> 文件超过大小上限返回 `413 FILE_TOO_LARGE`。

### 4.4 登记外部链接（JSON）

```bash
curl -X POST http://localhost:3000/api/files \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"title":"外部素材包","source":"素材Agent","app_type":"飞书","url":"https://example.com/a.zip","size":1048576}'
```

```json
{
  "ok": true,
  "data": {
    "id": 2,
    "title": "外部素材包",
    "source": "素材Agent",
    "app_type": "飞书",
    "size": 1048576,
    "url": "https://example.com/a.zip",
    "stored_name": null,
    "fixed": false,
    "permalink": null,
    "created_at": "2026-12-26 20:22:30",
    "updated_at": "2026-12-26 20:22:30"
  }
}
```

必填：`title`、`url`；可选：`source`、`app_type`、`size`、`fixed`（JSON 布尔值 `true` 表示直接设为固定链接）。

### 4.5 更新与替换文件

**只改元信息（JSON，任意组合，至少传一个）**

```bash
curl -X PATCH http://localhost:3000/api/files/1 \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"title":"周报-终版","source":"周报Agent","app_type":"公众号"}'
```

**设为 / 取消固定链接（JSON，可单独调用）**

```bash
# 设为固定链接：生成固定的 permalink（如 /p/3f9a...）
curl -X PATCH http://localhost:3000/api/files/1 \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"fixed":true}'

# 取消固定：token 立即作废，原 /p/<token> 返回 404；之后重新设为固定会生成新链接
curl -X PATCH http://localhost:3000/api/files/1 \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"fixed":false}'
```

**替换文件本体（multipart，传 `file` 即可）**

```bash
curl -X PUT http://localhost:3000/api/files/1 \
  -H "X-API-Key: ib_xxx" \
  -F "file=@./report-v2.pdf"
```

替换规则：

- `id`、`created_at` 不变；未传的 `title`、`source`、`app_type` 保留原值（不会覆盖）。
- `url` 和 `size` 由服务端按新文件自动更新；传入的 `url` 会被忽略。
- **未设为固定的文件**：旧文件本体立即删除，旧 `/d/<文件名>` 链接立即失效（404），已发出的旧链接需要重新下发。
- **已设为固定的文件**：`permalink`（`/p/<token>`）保持不变，访问它始终返回最新文件内容；旧的 `/d/<文件名>` 仍然失效，请对外使用 `permalink`。

**把上传文件换成外部链接（JSON 改 `url`）**

```bash
curl -X PATCH http://localhost:3000/api/files/1 \
  -H "X-API-Key: ib_xxx" -H "Content-Type: application/json" \
  -d '{"url":"https://my.feishu.cn/file/xxxx"}'
```

- 记录里的 `url` 会改成传入的新链接（≤1000 字），记录变为外部文件（`stored_name` 变 `null`）。
- **服务器上的本地文件本体同时删除**，旧 `/d/<文件名>` 链接立即失效；之后下载走新链接。
- 若该记录已设为固定，`permalink` 不变：访问 `/p/<token>` 会 `302` 跳转到新的外部 `url`。

### 4.6 固定链接（永久链接）

给文件记录设置 `fixed: true` 后生成 `permalink`：`/p/<32位随机十六进制>`。

- **链接不变**：之后替换文件本体（即使扩展名变了）、把本地文件改成外部链接、或把外部链接替换成本地文件，`permalink` 始终不变，访问它总是拿到记录当前的内容。
- **本地文件**：直接返回当前文件本体（`Content-Type` 按当前扩展名识别）。
- **外部链接**：返回 `302` 跳转到当前的 `url`。
- **不缓存**：响应带 `Cache-Control: no-store`，确保立即看到更新后的内容。
- **失效条件**：取消固定（`fixed: false`）、删除记录后立即 `404`；重新设为固定会生成新的 `token`，旧固定链接不会恢复。
- **权限**：无需 `X-API-Key`，token 本身就是凭证（与 `/d/` 同为 32 位随机串，不可枚举）。

### 4.7 下载文件

```
GET /d/<文件名>
GET /p/<token>        # 固定链接
```

- 无需 `X-API-Key`，链接本身就是凭证（`/d/` 为 32 位随机十六进制 + 扩展名，`/p/` 为 32 位随机十六进制，均不可枚举）。
- 文件名格式不合法或文件已被删除/替换时返回 `404`，响应体为纯文本 `文件不存在`。
- `/d/` 响应为文件原始内容（`Content-Type` 按扩展名识别，浏览器会直接预览或下载）；`/p/` 返回当前最新内容，外链则 `302` 跳转。

```bash
curl -O http://localhost:3000/d/564fb775cb8a70f9d66b10a89f9060b4.pdf
curl -O http://localhost:3000/p/3f9a2c7d5e1b4a6c8d0f2e4a6c8e0f2a
```

### 4.8 删除文件

```bash
curl -X DELETE http://localhost:3000/api/files/1 -H "X-API-Key: ib_xxx"
# => {"ok":true,"data":{"id":1}}
```

- 上传的文件会同时删除服务端存储的文件内容（`file_blobs`）；外部链接只删记录。
- 删除后通过该 `id` 查询、`/d/` 下载或固定链接 `/p/` 下载均返回 `404`。

---

### 4.9 批量导出（zip）

`GET /api/files/export?ids=1,2,3`（后台会话或 API Key 均可）

把选中的文件打包成一个 zip 直接下载：

- **已上传的文件**：把文件本体放进 zip，命名为 `<ID>-<标题><扩展名>`（标题里的 `/ \ : * ? " < > |` 会替换成 `_`，重名自动加序号）
- **外部链接**：不打包，写进 zip 里的 `导出清单.txt`
- zip 里始终带一份 `导出清单.txt`：每条记录的 ID、标题、来源、应用类型、大小、创建时间、链接（已设为固定的会另列固定链接）和打包状态

| 参数 | 说明 |
| --- | --- |
| `ids` | 必填，文件 ID 列表，英文逗号分隔（如 `1,2,3`），一次最多 500 个；重复 ID 自动去重 |

响应：`200`，`Content-Type: application/zip`，`Content-Disposition: attachment; filename="info-bridge-files-YYYYMMDDHHmm.zip"`

```bash
curl -H "X-API-Key: ib_xxx" -o files.zip "http://localhost:3000/api/files/export?ids=1,2,3"
```

错误：未传 `ids` → `400`；ID 不合法 → `400`；所选 ID 均不存在 → `404 NOT_FOUND`。

---

## 5. 概览统计接口

### `GET /api/stats`

返回当前消息与文件的汇总数据（后台顶部概览卡的数据源）：

```bash
curl http://localhost:3000/api/stats -H "X-API-Key: ib_xxx"
```

```json
{
  "ok": true,
  "data": {
    "messages": {
      "total": 2,
      "byStatus": [
        { "status": "已完成", "c": 1 },
        { "status": "待处理", "c": 1 }
      ]
    },
    "files": {
      "total": 3,
      "uploaded": 2,
      "linked": 1,
      "totalSize": 1095078
    }
  }
}
```

| 字段 | 说明 |
| --- | --- |
| `messages.total` | 消息总数 |
| `messages.byStatus[]` | 按状态分组计数，`status` 为状态值，`c` 为数量（只包含出现过的状态） |
| `files.total` | 文件记录总数 |
| `files.uploaded` | 上传到本服务的文件数 |
| `files.linked` | 外部链接数 |
| `files.totalSize` | 所有文件登记大小的合计（字节，含外部链接传入的 `size`） |

---

## 6. 管理接口（后台会话）

以下接口**只接受后台登录会话 Cookie**，API Key 调用会返回 `401 UNAUTHORIZED`（`请先登录管理后台`）。后台页面内部使用，脚本如需调用请先 `POST /login` 获取 Cookie。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/account` | 查看当前管理员信息：`{ username, created_at, updated_at }` |
| `PUT` | `/api/account` | 修改账号：`{ currentPassword, username?, newPassword? }`；新密码至少 6 位；密码变更后会重新签发会话 Cookie |
| `GET` | `/api/apikeys` | API Key 列表（只返回前缀 `key_prefix`，不返回明文） |
| `POST` | `/api/apikeys` | 创建 Key：`{ name }`，响应中 `key` 为完整 Key（仅此一次） |
| `PATCH` | `/api/apikeys/:id` | 修改 Key：`{ name?, enabled? }`，`enabled: false` 即停用 |
| `DELETE` | `/api/apikeys/:id` | 删除 Key |
| `GET` | `/api/backup` | 下载全量备份（单个 JSON：管理员账号、API Key、消息、文件记录（含 `app_type`、`fixed` 与固定链接 token）+ 已上传文件 base64） |
| `POST` | `/api/restore` | 上传备份恢复数据：`multipart/form-data`，字段 `file` 为备份 JSON；整表替换并还原上传文件，文件记录中的 `app_type` 与固定链接保留（不可撤销） |

登录 / 退出（表单提交）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/login` | `application/x-www-form-urlencoded`，字段 `username`、`password`；成功 `302` 跳转并下发 `ib_session` Cookie |
| `POST` | `/logout` | 清除会话 Cookie |

---

## 7. 接入示例

### 7.1 Node.js（Node 18+，无第三方依赖）

把下面保存为 `info-bridge-client.mjs`，按需调用：

```js
const BASE = process.env.IB_BASE || 'http://localhost:3000';
const KEY = process.env.IB_KEY || 'ib_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';

async function request(method, path, { json, form, query } = {}) {
  const url = new URL(path, BASE);
  if (query) for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }
  const headers = { 'X-API-Key': KEY };
  const init = { method, headers };
  if (json) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(json);
  } else if (form) {
    init.body = form; // FormData
  }
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || !body.ok) {
    throw new Error(`[${res.status}] ${body?.error?.code || 'ERROR'}: ${body?.error?.message || res.statusText}`);
  }
  return body.data;
}

export const ib = {
  // 消息
  createMessage: (msg) => request('POST', '/api/messages', { json: msg }),
  listMessages: (query) => request('GET', '/api/messages', { query }),
  getMessage: (id) => request('GET', `/api/messages/${id}`),
  updateMessage: (id, patch) => request('PATCH', `/api/messages/${id}`, { json: patch }),
  deleteMessage: (id) => request('DELETE', `/api/messages/${id}`),

  // 文件
  uploadFile: (file, meta = {}) => {
    const form = new FormData();
    form.append('file', file); // Node 18+ 的 File / Blob，或浏览器 input.files[0]
    if (meta.title) form.append('title', meta.title);
    if (meta.source) form.append('source', meta.source);
    if (meta.app_type) form.append('app_type', meta.app_type);
    if (meta.fixed) form.append('fixed', '1');
    return request('POST', '/api/files', { form });
  },
  registerLink: (info) => request('POST', '/api/files', { json: info }),
  listFiles: (query) => request('GET', '/api/files', { query }),
  updateFile: (id, patch) => request('PATCH', `/api/files/${id}`, { json: patch }),
  setFixed: (id, fixed) => request('PATCH', `/api/files/${id}`, { json: { fixed } }),
  deleteFile: (id) => request('DELETE', `/api/files/${id}`),
  downloadUrl: (file) => new URL(file.permalink || file.url, BASE).href,

  // 统计
  stats: () => request('GET', '/api/stats'),
};

// ---- 使用示例 ----
if (import.meta.url === `file://${process.argv[1]}`) {
  const created = await ib.createMessage({ source: '示例脚本', title: '联通测试', content: '来自 Node 脚本' });
  console.log('创建消息:', created.id, created.title);

  const list = await ib.listMessages({ status: '待处理', pageSize: 5 });
  console.log('待处理消息数:', list.total);

  const stats = await ib.stats();
  console.log('消息总数:', stats.messages.total, '文件总数:', stats.files.total);
}
```

### 7.2 Python（requests）

```python
import requests

BASE = "http://localhost:3000"
HEADERS = {"X-API-Key": "ib_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}

def check(resp):
    body = resp.json()
    if not resp.ok or not body.get("ok"):
        err = body.get("error", {})
        raise RuntimeError(f"[{resp.status_code}] {err.get('code')}: {err.get('message')}")
    return body["data"]

# 新建消息
msg = check(requests.post(f"{BASE}/api/messages", headers=HEADERS, json={
    "source": "示例脚本",
    "title": "联通测试",
    "content": "来自 Python 脚本",
    "status": "待处理",
}))
print("创建消息:", msg["id"], msg["title"])

# 查询待处理消息
data = check(requests.get(f"{BASE}/api/messages", headers=HEADERS,
                          params={"status": "待处理", "pageSize": 10}))
print("待处理:", data["total"])

# 更新状态
check(requests.patch(f"{BASE}/api/messages/{msg['id']}", headers=HEADERS,
                     json={"status": "已完成"}))

# 上传文件
with open("report.pdf", "rb") as f:
    file_row = check(requests.post(f"{BASE}/api/files", headers=HEADERS,
                                   files={"file": ("report.pdf", f, "application/pdf")},
                                   data={"title": "周报", "source": "示例脚本", "app_type": "公众号"}))
print("下载链接:", BASE + file_row["url"])

# 设为固定链接（之后替换文件，permalink 不变）
file_row = check(requests.patch(f"{BASE}/api/files/{file_row['id']}", headers=HEADERS,
                                json={"fixed": True}))
print("固定链接:", BASE + file_row["permalink"])

# 下载文件（无需 Key；固定链接优先使用 permalink）
share_url = file_row["permalink"] or file_row["url"]
r = requests.get(BASE + share_url)
print("下载状态:", r.status_code, "字节数:", len(r.content))

# 登记外部链接
link = check(requests.post(f"{BASE}/api/files", headers=HEADERS, json={
    "title": "外部素材包", "source": "示例脚本", "app_type": "飞书", "url": "https://example.com/a.zip", "size": 1048576,
}))
```

### 7.3 curl 速查

| 操作 | 命令 |
| --- | --- |
| 新建消息 | `curl -X POST $BASE/api/messages -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"title":"标题","source":"来源","content":"内容"}'` |
| 消息列表 | `curl "$BASE/api/messages?status=待处理&page=1&pageSize=20" -H "X-API-Key: $KEY"` |
| 单条消息 | `curl $BASE/api/messages/1 -H "X-API-Key: $KEY"` |
| 改消息 | `curl -X PATCH $BASE/api/messages/1 -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"status":"已完成"}'` |
| 删消息 | `curl -X DELETE $BASE/api/messages/1 -H "X-API-Key: $KEY"` |
| 上传文件 | `curl -X POST $BASE/api/files -H "X-API-Key: $KEY" -F "file=@./a.pdf" -F "title=标题" -F "source=来源" -F "app_type=公众号"` |
| 登记链接 | `curl -X POST $BASE/api/files -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"title":"标题","app_type":"飞书","url":"https://..."}'` |
| 文件列表 | `curl "$BASE/api/files?source=来源" -H "X-API-Key: $KEY"` |
| 按应用类型筛选 | `curl "$BASE/api/files?app_type=公众号" -H "X-API-Key: $KEY"` |
| 改应用类型 | `curl -X PATCH $BASE/api/files/1 -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"app_type":"公众号"}'` |
| 替换文件 | `curl -X PUT $BASE/api/files/1 -H "X-API-Key: $KEY" -F "file=@./new.pdf"` |
| 设为固定链接 | `curl -X PATCH $BASE/api/files/1 -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"fixed":true}'` |
| 取消固定链接 | `curl -X PATCH $BASE/api/files/1 -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"fixed":false}'` |
| 删文件 | `curl -X DELETE $BASE/api/files/1 -H "X-API-Key: $KEY"` |
| 下载文件 | `curl -O $BASE/d/<文件名>`（无需 Key） |
| 固定链接下载 | `curl -O $BASE/p/<token>`（无需 Key，始终为最新内容） |
| 统计 | `curl $BASE/api/stats -H "X-API-Key: $KEY"` |

---

## 8. 限制、错误码与注意事项

### 8.1 字段限制汇总

| 对象 | 字段 | 上限 |
| --- | --- | --- |
| 消息 | `source` / `title` / `status` / `note` | 100 字符 |
| 消息 | `content` | 1MB（1,048,576 字符） |
| 文件 | `title` / `source` / `app_type` | 100 字符 |
| 文件 | `url` | 1000 字符 |
| 文件 | `size` | 非负整数（字节），非法值按 0 处理 |
| 通用 | JSON 请求体 | 2MB |
| 通用 | 上传单文件 | 默认 200MB（服务端 `MAX_UPLOAD_MB`） |
| 通用 | `pageSize` | 最大 500 |

### 8.2 错误码一览

| HTTP | code | 含义 | 常见 `message` |
| --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | 参数校验失败 | `标题（title）不能为空`、`请上传文件，或填写外部链接（url）`、`ID 不合法`、`没有可更新的字段（…）`、`来源（source） 长度不能超过 100 个字符（当前 101）`、`应用类型（app_type） 长度不能超过 100 个字符（当前 101）` |
| 400 | `INVALID_JSON` | 请求体不是合法 JSON | `请求体不是合法的 JSON` |
| 401 | `UNAUTHORIZED` | 缺少凭证 / 会话失效 / 用 Key 调管理接口 | `未登录或 API Key 缺失`、`请先登录管理后台` |
| 401 | `INVALID_API_KEY` | Key 不存在或已停用 | `API Key 无效或已停用` |
| 404 | `NOT_FOUND` | 资源或接口不存在 | `消息不存在`、`文件不存在`、`API Key 不存在`、`接口不存在` |
| 413 | `FILE_TOO_LARGE` | 上传文件超限 | `文件超过大小限制（最大 200 MB）` |
| 413 | `PAYLOAD_TOO_LARGE` | JSON 请求体超过 2MB | `请求体过大` |
| 500 | `INTERNAL_ERROR` | 服务端异常 | `服务器内部错误` |

下载接口 `/d/:name`、`/p/:token` 失败时返回纯文本 `404`（不是 JSON）。

### 8.3 注意事项

- **API Key 是长期凭证**：不要写进前端页面、代码仓库或聊天记录；按 Agent 分开发放，泄露后到后台「停用」或「删除」即可立即失效。
- **下载链接即凭证**：`/d/...`、`/p/...` 链接不需要 Key，拿到链接即可下载，转发时注意范围；`/d/` 在文件被替换或删除后立即 404，`/p/` 在取消固定或删除记录后立即 404。
- **固定链接是长期凭证**：`permalink` 长期有效且内容会随文件更新变化，适合发给下游长期引用；如需停止使用，取消固定或删除记录即可。
- **`url` 是相对路径**：上传接口返回的 `/d/...`、固定链接 `/p/...` 需拼接服务地址后才能被外部直接访问；若服务部署在反向代理/域名下，请按对外地址拼接。
- **更新是部分更新**：`PATCH` 只改传入的字段；传空字符串 `""` 表示把该字段清空（`title` 不允许清空）。
- **上传文件替换会删旧文件**：确认新文件无误再替换；如需保留旧链接，请先设为固定链接并使用 `permalink`，或新建一条文件记录而不是替换。
- **应用类型 `app_type`**：自由文本（默认空字符串，≤100 字），创建、更新、上传、登记外链均可传；列表按 `app_type` 精确筛选，关键词 `q` 会同时模糊匹配 `title` / `url` / `source` / `app_type`。
- **接口无速率限制**：批量写入请自行控制并发；列表分页建议 `pageSize` 不超过 100，避免单次响应过大。
- **状态值自由文本**：`status` 不限枚举，后台筛选下拉只内置 4 个常用值；自定义状态在列表页会以默认灰色徽章显示，按 `status` 参数仍可精确筛选。
- **时区**：`created_at` / `updated_at` 为服务器本地时间（默认 Asia/Shanghai），非 UTC。

---

*文档最后更新：2026-12-29*