# Amanah Community 白皮书 — v1.1

| | |
| --- | --- |
| **版本** | v1.1 |
| **状态** | 发布前草案 |
| **日期** | 2026年12月20日 |
| **语言** | 简体中文（印尼语基准文本译本 — 未经母语人士审阅） |
| **前身文档** | [白皮书 1.0 版（重建）](./white-paper-v1.0-rekonstruksi.md) · 原始 PDF 位于 `adjuntos/White_Paper_Amanah_Community.pdf` |
| **文档许可证** | MIT — 与项目代码许可证相同 |

**对透明度的承诺。** 本文档不会将计划当作现实宣传。每一项功能都带有读者可以在代码库中自行验证的状态：**运行中**（可用且带有自动化测试）、**部分实现**（基础已存在但不完整或未经生产验证）、**仅设计**（已深思熟虑并记录，尚无代码）或**未开始**（尚无任何内容）。所引用的证据均为配置文件或真实代码文件 — SQL 迁移、模块、测试文件 — 任何人都可以重新运行它们。

本文档为**发布前草案**。其内容在正式发布前可能会发生变化，任何属于法律、教法（Fiqh）或资金领域的章节仍需等待项目所有者的确认。

---

## 目录

1. [执行摘要与愿景](#1-执行摘要与愿景)
2. [组织与机构结构](#2-组织与机构结构)
3. [实际功能状态矩阵](#3-实际功能状态矩阵)
4. [安全、隐私与治理](#4-安全隐私与治理)
5. [局限性与生产前置条件](#5-局限性与生产前置条件)
6. [交易原则、法律与资金](#6-交易原则法律与资金)
7. [路线图与自 v1.0 以来的变更](#7-路线图与自-v10-以来的变更)

---

## 1. 执行摘要与愿景

Amanah Community 是一个**多社区、多机构的渐进式 Web 应用（PWA）**平台，旨在帮助管理清真寺、小型礼拜所（mushola）、古兰经学习中心（TPQ/TPA/LPQ）、伊斯兰学校（madrasah）、伊斯兰寄宿学校（pesantren）以及社区和社会团体。一个账户可以同时成为多个机构的管理者，在每个机构中拥有不同的角色，且机构之间具有严格的数据边界。

自 1.0 版以来，它所回答的问题保持不变：数据分散在笔记本、表格和即时消息中；手动记录难以追溯；报告延迟；以及管理者之间的沟通流程不统一。Amanah Community 不会强制每个机构使用相同的菜单 — 统一的是安全基础和结构，而不是菜单内容。

**愿景。** 成为易于使用的数字工具，帮助社区以有序且负责任的方式管理信托（Amanah）、活动和信息。

**使命。**

1. 提供可根据各机构治理需求进行配置的平台。
2. 在不牺牲可追溯性的前提下简化记录和报告。
3. 从设计阶段起加强访问控制和隐私保护。
4. 保证移动设备作为主要访问路径（而非事后补充）的良好体验。
5. 提供可以开源（MIT）和可持续发展的坚实基础。

**工作原则。** 信托与透明；简单与包容；原生隐私；与责任挂钩的访问权限；数据可导出；关键变更可记录；以及基于实际需求的渐进式开发。

**本版本的真实定位。** 当前真正可用的功能是**基础部分**：账户身份、多机构支持、多层角色与权限、成员邀请、机构设置、4 种语言支持（包括阿拉伯语的 RTL 布局）、帮助与用户报告以及加密备份。现金账本、礼拜时间引擎、教育模块和离线同步**尚未存在**。详细项目见 [§3](#3-实际功能状态矩阵)。

---

## 2. 组织与机构结构

项目的数据基础包含三个层级，阅读任何功能前必须予以理解：

| 层级 | 数据库表 | 界面术语 | 说明 |
| --- | --- | --- | --- |
| 母组织 | `organizations` | “组织” | 拥有多个单元的法人实体或基金会。 |
| 单元 | `organization_units` | **“机构”**（印尼语：*Lembaga*） | 清真寺、礼拜所、古兰经中心、学校、寄宿学校、社区。 |
| 成员关系 | `memberships`, `organization_memberships`, `unit_invitations` | “成员”、“邀请”、“管理者” | 谁在哪个机构担任什么角色。 |

> **术语说明。** 在代码中，单元称为 `organization_unit`（列名为 `unit_id`）。在用户界面中使用的词是**“机构”**（印尼语 *Lembaga*），因为这是清真寺或学校管理者所理解的词汇。本文档使用“机构”指代单元，并在涉及文件或 Schema 时保留 `organization_unit`。

**一个机构，多个人；一个人，多个机构。** 每个机构都有自己的数据、管理者、活动和账目。一个人可以关联到多个机构而无需创建重复身份；监护人、学员、管理者、教师或志愿者的关系以独立访问限制的关系形式存储。母组织层级的聚合数据仅供拥有组织权限（`ORG_*`）的人员读取，并非自动面向所有单元管理者开放。

**机构类型。** `institution_type` 列存储 16 个值：`MASJID`, `MUSHOLA`, `TPQ`, `TPA`, `LPQ_OTHER`, `MADRASAH_FORMAL_*`, `MADRASAH_DINIYAH_ULA/WUSTHA/ULYA`, `PESANTREN`, `RT_RW`, `COMMUNITY`, `SOCIAL_ORGANIZATION`。必须强调的是，机构类型目前仅用于**显示标签和通知推送定位**。**按机构类型划分的菜单和模块模板尚未存在** — 不存在 `src/modules/institutions/` 目录；其职责由 `education/`、`finance/`、`inventory/` 和 `platform/` 承担。这已被列入路线图（[§7](#7-路线图与自-v10-以来的变更)）。

**区分正规伊斯兰学校与宗教学校。** 正规 school (MADRASAH_FORMAL) 与宗教 school (MADRASAH_DINIYAH) 被有意区分，以免日后自动合并菜单和数据模板。

**平台管理者。** 在所有组织之上是**平台**层级，拥有员工角色（`platform_staff`: `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `PLATFORM_SUPPORT` 等），其权限以 `platform:` 开头。这些权限**绝不会**从客户端的角色名称中推断，而是从服务器数据库中读取。平台员工可以处理用户报告和维护，但不会被自动允许读取机构数据。

---

## 3. 实际功能状态矩阵

状态图例：**运行中** = 已使用且包含自动化测试 · **部分实现** = 基础存在但不完整或未经生产验证 · **仅设计** = 已记录但无代码 · **未开始** = 无任何内容。

### 3.1 运行中

| 功能 | 授权用户 | 状态 | 证据 |
| --- | --- | --- | --- |
| 账户注册与登录 | 公开（未登录） | 运行中 | `workers/index.js` (`/api/auth/register`, `/api/auth/login`), `src/modules/auth/authService.js`, `tests/integration/worker.test.js` |
| 登录尝试限制器（双键：标识符 + IP，递增延迟 15→30→60 分钟，HTTP 429 + `Retry-After`） | 所有登录路径 | 运行中 | `migrations/0015_login_attempts.sql`, `src/modules/auth/loginAttemptService.js`, `tests/unit/login-attempts.test.js`, `tests/unit/login-attempts-invariant.test.js`, `tests/integration/login-pembatas-percobaan.test.js`, `docs/security/pembatas-percobaan-login.md` |
| 账户枚举防范（未知邮箱统一响应） | 公开 | 运行中 | `tests/integration/login-antipenebakan.test.js` |
| 在会话内修改密码 | 任何已登录用户 | 运行中 | `tests/integration/ubah-kata-sandi.test.js` |
| 机构选择器（当前上下文） | ≥1 个机构的成员 | 运行中 | `public/src/app.js` (上下文偏好), `tests/e2e/pemilih-konteks.mjs` |
| 组织管理（组织、单元/机构、权限、范围通知） | `ORG_OWNER`, `ORG_ADMIN` | 运行中 | `migrations/0010`–`0013`, `src/modules/organization/`, `src/modules/orgs/`, `tests/integration/pengelola-organisasi.test.js`, `tests/e2e/panel-pengelola-organisasi.mjs` |
| 邀请与成员（发送、接受、拒绝；按单元角色） | 拥有 `members:*` / `invitations:*` 的机构管理者 | 运行中 | `migrations/0008_unit_invitations.sql`, `src/modules/members/`, `tests/integration/unit-membership.test.js`, `tests/integration/invitation-response-session.test.js`, `tests/e2e/panel-anggota.mjs` |
| 帮助与反馈 / 用户报告（报告编号 `AC-<年份>-<nnnn>`，公开回复 + 内部备注，分级状态） | 报告者：所有账户。员工面板：`platform:reports` | 运行中 | `migrations/0014_support_reports.sql`, `src/modules/support/supportReportService.js`, `docs/BANTUAN-DAN-LAPORAN.md`, `tests/integration/bantuan-dan-laporan.test.js`, `tests/e2e/laporan-pengguna.mjs` |
| 限定组织范围的加密备份与恢复（审计发现 B1–B11 已修复） | `ORG_OWNER` / `backup:*` | 运行中 | `src/modules/backup/backupService.js`, `tests/unit/backup.test.js`, `tests/audit/backup-adversarial.mjs` (11 项探针，11 项安全), `docs/audit-temuan.md` |
| PWA 外壳（可安装，Service Worker 缓存外壳） | 所有人 | 运行中 | `public/manifest.webmanifest`, `public/sw.js`, `tests/e2e/flujo-navegador.mjs` |
| 四种语言（印尼语、英语、阿拉伯语、简体中文）+ 阿拉伯语 RTL 布局 | 所有人 | 运行中 | `public/src/locales/{id,en,ar,zh-Hans}.js`, `public/src/i18n.js`, `tests/unit/i18n.test.js`, `docs/dukungan-bahasa.md` |
| 按机构/年龄段定向通知 + 发送日志（应用内通道） | 机构管理者、平台员工 | 运行中 | `migrations/0002`, `0003`, `0005`, `0009`, `0012`, `src/modules/notifications/`, `tests/integration/notifikasi-organisasi.test.js`, `tests/e2e/panel-pemeliharaan.mjs` |

### 3.2 部分实现

| 功能 | 授权用户 | 状态 | 证据 |
| --- | --- | --- | --- |
| 平台通知与组织广播 | 平台员工 (`platform:*`)、机构管理者 | 部分实现 — Web Push (VAPID) 推送**未经 Cloudflare 生产环境测试**；仅订阅、发送日志和接收者过滤经过验证 | `src/modules/notifications/webpush.js`, `src/modules/notifications/platformMaintenanceService.js`, `tests/integration/notifikasi-platform.test.js` |
| 首页 / 按角色摘要 | 所有人 | 部分实现 — PWA 外壳和按角色菜单存在；日程/现金挂件尚不存在 | `public/index.html`, `public/src/app.js`, `tests/e2e/captura-dasbor.mjs` |
| 现金/财务引擎 | 每单位 `finance:*` | 部分实现 — **代码、路由、迁移和面板均已存在**；尚未被任何机构使用，也没有汇总报表 | `src/modules/finance/`, `workers/index.js`（`/api/finance/*`：账户、分类、期间、设置、交易）, `migrations/0019`, `0020`, `0031`, `0032`, `0034`, `0035`, `0037`, `public/index.html` 中的 `finance.*` 面板 |
| 库存与设施 | 每单位 `inventory:*` | 部分实现 — **代码、路由、迁移和面板均已存在**（物品、盘点、明细、差异校验）；尚未在生产使用 | `src/modules/inventory/`, `workers/index.js`（`/api/inventory/*`：items、stocktakes）, `migrations/0021`, `0032`, `0036`, `public/src/inventory-ui.js` |
| 教育：学员、监护人、班级、考勤、评分 | `student:*`, `class:*` | 部分实现 — **学员与班级已编码并有面板**；监护人、考勤、评分和成绩单尚不存在 | `src/modules/education/educationService.js`, `workers/index.js`（`/api/education/students`、`/api/education/classes`）, `migrations/0030`, `0038`, `0039`, `0040`, `public/src/education-ui.js` |

### 3.3 仅设计 / 未开始

以下所有行**均无可用代码**。迁移中已预置部分权限以便日后无需更改 Schema — 这并不意味着功能已存在。

| 功能 | 授权用户（计划） | 状态 | 证据 / 说明 |
| --- | --- | --- | --- |
| 受限资金（特定用途资金） | `finance:*` | 未开始 | 现金引擎已存在；受限资金尚无表和流程 |
| 瓦克夫（Waqf）物资与分发 | 仅设计 | 仅设计 | 尚无 Schema 或流程 |
| 礼拜时间（时间表、计算方法、时区、`scheduled()`） | 所有人 | 未开始 — 仅存在 `prayer_reminders` 偏好列；无计算引擎 | `migrations/` (`notification_preferences`), `workers/index.js` |
| 教育中的考勤、评分与成绩单 | `attendance:*`, `assessment:*`, `report:*` | 未开始 — 权限已预置，表尚不存在 | 学员与班级已存在；见 §3.2 |
| 通过电子邮件找回密码 | 公开 | 未开始 — 仅书面设计，无 Endpoint，无邮件服务商 | `docs/security/lupa-password.md` |
| 注册二维码 | 仅设计 | 仅设计 | 不存在 |
| 离线数据同步（IndexedDB / Outbox） | 所有人 | 未开始 — Service Worker 仅缓存外壳；断网时应用可显示但无法保存 | `public/sw.js` |
| 自动备份至 Google Drive | 仅设计 | 仅设计 | 无任何集成 |

---

## 4. 安全、隐私与治理

本节阐述**真正存在的内容**，包括尚未完美的方面。

### 4.1 运行中的安全措施

- **服务器端权限检查。** 每个 Endpoint 都在 Worker 中检查权限和范围（`unit_id`, `organization_id`）。
- **租户隔离。** 一个机构的数据无法从另一个机构读取。组织备份泄露漏洞（B1-B11）已修复并经受住了恶意文件测试：`tests/audit/backup-adversarial.mjs` — **11 项探针，11 项安全，0 泄露**。
- **安全响应头。** CSP, `X-Frame-Options`, `nosniff`, `no-referrer`, `Permissions-Policy`。
- **PBKDF2 600,000 次迭代**密码哈希，具有常数时间验证。
- **登录尝试限制器**（双键 + 递增延迟）。
- **账户枚举防范**。
- **审计日志**带有 `organization_id`。
- **限定组织的加密备份**。
- **内部备注保留在服务器端**。

### 4.2 坦诚说明的局限性

- **会话仍存储在 `localStorage` 中。** 令牌存在 `localStorage` (`amanah_token`) 中。生产上线前需迁移至 `HttpOnly` + `SameSite` Cookie。详情见 `docs/security/sesi-dan-token.md`。
- **登录限制器仅放慢攻击速度，并不完全锁定。**
- **尚未实现 MFA** 和自行重置密码功能。
- **儿童数据保护尚未包含在代码中。**
- **缺乏生产监视与集中式错误跟踪。**
- **组织层级的隔离**（`organization_memberships` 角色）仍处于完善过程中（ADR `docs/decisions/0002-peran-organisasi.md`）。

---

## 5. 局限性与生产前置条件

此清单被有意设置为**关卡**；只要相关项目未满足，本平台就仍然是**发布前草案**。

### 5.1 因技术局限尚未准备好投入生产

- 使用 `HttpOnly` + `SameSite` Cookie 的会话。
- 通过邮件自行找回密码。
- 电子邮件验证。
- 管理员账户 MFA。
- Cloudflare 生产环境 Web Push 测试。
- 真实 Android/iOS 设备测试。
- 监控与配额警报。
- 离线同步与冲突解决。
- 儿童数据保护。
- 生产迁移与回滚计划。

### 5.2 非技术前置条件

- 生产部署前获得项目所有者的批准。
- 对 §6 进行法律和教法审查。
- 指定数据控制者。
- 明确的 Cloudflare 配额预算。

---

## 6. 交易原则、法律与资金

<!-- perlu konfirmasi pemilik: 本节全文从 1.0 版复制，未作更改。 -->

机构资金与平台运营方资金必须分开。Amanah Community 充当记录和报告工具，并非所有者、保管人或获授权自动转移社区资金的方。

财务类别因机构而异。指定用于特殊用途的资金必须予以标记，未经合法授权不得挪用。重要交易变更需要审计追踪。

平台早期考虑的资金模式是真实、透明且具有明确服务产出的赞助或推广合作。赞助材料必须加盖标签、设定期限和条件，且不得访问个人数据。

初始设计中未启用公共捐赠和筹款功能。

推广材料必须避免欺诈、虚假声明和宗教利用。

平台强调信托、诚实、契约明确、责任和隐私保护。

功能不得承诺以宗教赏赐作为购买服务的回报。

本文档为产品设计，非教法解答（Fatwa）或法律建议。

---

## 7. 路线图与自 v1.0 以来的变更

### 7.1 从 v1.0 到 v1.1 的变更

1. **状态与叙事分离。** 使用包含*授权用户*和*证据*的表格式矩阵。
2. **帮助与反馈上升为“运行中”。**
3. **登录尝试限制器上升为“运行中”。**
4. **备份审计发现 B1–B11 已修复。**
5. **统一术语与 4 种语言支持（含 RTL）。**
6. **坦诚说明未完成的部分。**
7. **新增 §5 作为生产前置条件关卡。**
8. **文档被翻译为英文、阿拉伯文和中文。**

### 7.2 渐进式路线图

| 阶段 | 内容 | v1.1 状态 |
| --- | --- | --- |
| 0 | 现状审计与盘点 | **已完成** |
| 1 | 组织与机构基础 | **即将完成** |
| 2 | 会话安全与账户恢复 | **下一阶段** |
| 3 | 现金与财务引擎 | 未开始 |
| 4 | 活动、日程与库存 | 未开始 |
| 5 | 教育（儿童数据保护后） | 仅设计 |
| 6 | 礼拜时间 | 完成一半 |
| 7 | 离线同步 | 未开始 |
| 8 | 加固与扩展 | 部分实现 |

---

*AMANAH COMMUNITY | 白皮书 v1.1 — 发布前草案 · 2026年12月20日 · 简体中文译本 · MIT 许可证。*
