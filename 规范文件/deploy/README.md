# S8 生产部署、自动 HTTPS 与数据库备份恢复包 (`deploy/`)

版本：1.4.2｜对应规则：`STD-OPS-01~07`、`STD-DAT-04`、`STD-QA-12`

## 包含文件

| 文件 | 复制到业务项目目标路径 | 用途 |
|---|---|---|
| [Dockerfile](Dockerfile) | `Dockerfile` | 基于 `node:22-alpine` 多阶段构建（React `dist/` + 预编译 `dist-server/index.mjs` + `scripts/run-migrate.mjs` + 版本锁定 Prisma CLI + 非 root `USER node` + `/healthz` 内置探针） |
| [docker-compose.prod.yml](docker-compose.prod.yml) | `docker-compose.prod.yml` | 生产四服务编排（Caddy 自动 HTTPS → App〔显式环境变量白名单，仅持最小权限 `APP_DB_USER`〕→ 一次性 `migrate` 先迁移并同步表权限后再启动 → 内网隔离 PostgreSQL 16） |
| [init-app-user.sh](init-app-user.sh) | `deploy/init-app-user.sh` | 容器首次建库时创建非超级用户 `APP_DB_USER`，与迁移管理账号 `POSTGRES_USER` 权限隔离（含未来表默认授权与迁移表收回） |
| [run-migrate.mjs](run-migrate.mjs) | `scripts/run-migrate.mjs` | 在应用启动前执行 `prisma migrate deploy`，随后幂等同步 `APP_DB_USER` 表/序列读写权限并收回 `_prisma_migrations` 写权限（兼顾旧卷升级与新增表，失败立即中止） |
| [Caddyfile](Caddyfile) | `Caddyfile` | 自动申请/续期 Let's Encrypt HTTPS 证书与安全响应头配置 |
| [health-probes.ts.tpl](health-probes.ts.tpl) | `server/routes/health-probes.ts` | `/healthz`（进程存活）与 `/readyz`（PostgreSQL `SELECT 1` + 核心表 `User` 就绪校验）双探针 |
| [backup-postgres.mjs](backup-postgres.mjs) | `scripts/backup-postgres.mjs` | 强制 `--env dev|prod` 隔离目标库、流式 `pg_dump`（无 256MB 内存上限）与 `--single-transaction` 单事务原子恢复脚本 |

## 生产环境变量统一约定（只维护 `.env.production` 一份文件）

生产服务器只需维护项目根目录下的 **`.env.production`**（已加入 `.gitignore`，禁止提交 Git），包含以下必填项：
- `APP_DOMAIN`（如 `app.example.com`）
- 迁移管理账号：`POSTGRES_USER`、`POSTGRES_PASSWORD`（高熵随机密码，仅 `postgres` 初始化与 `migrate` 容器使用）
- 应用运行账号：`APP_DB_USER`、`APP_DB_PASSWORD`（最小权限非超级用户，仅 `app` 运行时容器使用，支持含 `/` `#` `@` 的强密码）
- `POSTGRES_DB`、`SESSION_COOKIE_NAME`（如 `app_sid`）、`SESSION_TTL_HOURS`（如 `168`）

## 零经验团队 S8 生产上线 5 步安全操作卡

1. **前置确认（无授权不发布）**：确认 `T12` 全部门禁全绿、已运行 `npm run gates:lock` 锁定五重指纹基线，并已完成 `STD-QA-12` 复核（独立上下文交叉审计或负责人复核签字）。生产上线另须保留独立审计确认和负责人 `S8` 发布授权，验收结论不能替代发布授权。
2. **迁移前先做生产数据库流式备份**：
   首次部署若尚无数据库，先仅启动并核验 PostgreSQL 服务。既有环境先核对运行实例。核对备份容器、迁移和应用运行的实际主机、端口及库名，注意宿主环境覆盖、`PG_CONTAINER`、`POSTGRES_DB` 与优先于分字段配置的 `MIGRATION_DATABASE_URL`。目标不一致或不能核实时停止，不展示连接串或密码。

   `npm run db:backup:prod`（等价 `node scripts/backup-postgres.mjs --backup --env prod`）
   确认命令成功、终端打印 `env=prod (source=.env.production)`，且容器与库名匹配发布目标。在 `T09` 登记备份位置、摘要、加密保护证据和隔离恢复演练结果。脚本输出的 SQL 为明文，须存入受控加密存储。失败或目标不符时停止迁移。
3. **先迁移再放行应用流量**：
   - 在生产服务器核对 `.env.production`。先在上游保留流量控制，或进入维护窗口。Compose 会在应用通过 HTTP 健康检查后启动 Caddy，不能代替人工核验。第 4 步通过后再开放用户流量；
   - 执行 `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build`（Compose 会自动先运行一次性 `migrate` 服务完成 `prisma migrate deploy` 并成功退出，再启动 `app` 接受 `/readyz` 与 Caddy 流量）；
   - *若含删表/改列等不兼容结构变更，须采用扩展-收缩兼容迁移或在维护窗口停流量执行*。
4. **发布后黑盒探针与核心路径验证**：
   - `/healthz` 返回 200 表示进程存活，不检查数据库。另验 `/readyz` 返回 200 且 `checks.database` 为 `up`（连接正常且 `User` 表存在）。若返回 503、缺字段或检查失败，停止放行并排查；
   - 用测试账号完成 1 条核心业务路径并检查 `T09` 发布后指标与脱敏日志。
5. **异常紧急回滚（代码 + 单事务数据库恢复）**：
   - 先保持流量关闭，核对上一已验收版本与当前数据库结构是否兼容。整套重启会再次运行迁移，不能当作通用回退。按已演练的兼容方案回退或向前修复，复验数据、权限和第 4 步后再放流量；
   - 若涉及不可逆库变更需还原备份，先核对备份来源、目标和数据影响，取得生产恢复授权后执行：`node scripts/backup-postgres.mjs --restore ./backups/<file>.sql --env prod --confirm-restore`（强制校验 `.sha256` 并以 `--single-transaction` 原子执行）。
