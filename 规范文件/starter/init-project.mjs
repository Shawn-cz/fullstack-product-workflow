#!/usr/bin/env node
/**
 * 软件产品设计与全栈交付工作流 v1.4.2 — 黄金技术栈全生命周期一键初始化脚手架脚本
 * 对应规则：STD-ARC-09、STD-GOV-05、STD-FE-07、STD-CODE-12、STD-SEC-05、STD-QA-13/14、STD-OPS-07/08
 *
 * 用法：
 *   node init-project.mjs --self-check             # 工作流内校验所有源模板文件齐全
 *   node init-project.mjs --target <dir>           # 初始化目标项目（默认跳过已存在文件）
 *   node init-project.mjs --target <dir> --force   # 强制覆盖脚手架文件
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const specDir = path.resolve(scriptDir, '..')

const FILE_MAPPINGS = [
  // Starter 配置、可运行前后端入口、Brand Theme Token 与黄金栈代码底座
  { src: path.join(scriptDir, 'templates', 'package.json.tpl'), dest: 'package.json' },
  { src: path.join(scriptDir, 'templates', 'package-lock.json.tpl'), dest: 'package-lock.json' },
  { src: path.join(scriptDir, 'templates', 'tsconfig.json.tpl'), dest: 'tsconfig.json' },
  { src: path.join(scriptDir, 'templates', 'vite.config.ts.tpl'), dest: 'vite.config.ts' },
  { src: path.join(scriptDir, 'templates', 'eslint.config.mjs.tpl'), dest: 'eslint.config.mjs' },
  { src: path.join(scriptDir, 'templates', '.env.example.tpl'), dest: '.env.example' },
  { src: path.join(scriptDir, 'templates', 'index.html.tpl'), dest: 'index.html' },
  { src: path.join(scriptDir, 'templates', 'main.tsx.tpl'), dest: 'src/main.tsx' },
  { src: path.join(scriptDir, 'templates', 'App.tsx.tpl'), dest: 'src/App.tsx' },
  { src: path.join(scriptDir, 'templates', 'server-index.ts.tpl'), dest: 'server/index.ts' },
  { src: path.join(scriptDir, 'templates', 'server-env.ts.tpl'), dest: 'server/config/env.ts' },
  { src: path.join(scriptDir, 'templates', 'auth-routes.ts.tpl'), dest: 'server/routes/auth.ts' },
  { src: path.join(scriptDir, 'templates', 'schema.prisma.tpl'), dest: 'prisma/schema.prisma' },
  { src: path.join(scriptDir, 'templates', 'test-accounts.ts.tpl'), dest: 'prisma/test-accounts.ts' },
  { src: path.join(scriptDir, 'templates', 'seed.ts.tpl'), dest: 'prisma/seed.ts' },
  { src: path.join(scriptDir, 'templates', 'playwright.config.ts.tpl'), dest: 'playwright.config.ts' },
  { src: path.join(scriptDir, 'templates', 'auth-contexts.ts.tpl'), dest: 'tests/e2e/fixtures/auth-contexts.ts' },
  { src: path.join(scriptDir, 'templates', 'theme.css.tpl'), dest: 'src/styles/theme.css' },
  { src: path.join(scriptDir, 'templates', 'usePrelineInit.ts.tpl'), dest: 'src/hooks/usePrelineInit.ts' },
  { src: path.join(scriptDir, 'templates', 'auth-rbac.ts.tpl'), dest: 'server/middleware/auth-rbac.ts' },
  { src: path.join(scriptDir, 'templates', 'logger-trace.ts.tpl'), dest: 'server/middleware/logger-trace.ts' },
  // 通用契约包（前后端同构分离）
  { src: path.join(specDir, 'contracts', 'base-contract.schema.ts'), dest: 'shared/contracts/base-contract.schema.ts' },
  { src: path.join(specDir, 'contracts', 'fingerprint.server.ts'), dest: 'shared/contracts/fingerprint.server.ts' },
  { src: path.join(specDir, 'contracts', 'openapi-baseline.yaml'), dest: 'shared/contracts/openapi-baseline.yaml' },
  // CI 四道门禁、索引树生成器、Pre-commit Hook、PR 模板与本地 PostgreSQL 16 容器
  { src: path.join(specDir, 'ci', 'docker-compose.postgres.yml'), dest: 'docker-compose.postgres.yml' },
  { src: path.join(specDir, 'ci', 'github-actions-ci.yml'), dest: '.github/workflows/ci.yml' },
  { src: path.join(specDir, 'ci', 'pull_request_template.md'), dest: '.github/pull_request_template.md' },
  { src: path.join(specDir, 'ci', 'pre-commit.hook'), dest: '.githooks/pre-commit' },
  { src: path.join(specDir, 'ci', 'verify-gates.mjs'), dest: 'scripts/verify-gates.mjs' },
  { src: path.join(specDir, 'ci', 'build-index-tree.mjs'), dest: 'scripts/build-index-tree.mjs' },
  { src: path.join(specDir, 'ci', 'safe-db-reset.mjs'), dest: 'scripts/safe-db-reset.mjs' },
  // S8 生产容器部署、自动 HTTPS、双探针与数据库备份恢复脚本
  { src: path.join(specDir, 'deploy', 'Dockerfile'), dest: 'Dockerfile' },
  { src: path.join(specDir, 'deploy', 'docker-compose.prod.yml'), dest: 'docker-compose.prod.yml' },
  { src: path.join(specDir, 'deploy', 'Caddyfile'), dest: 'Caddyfile' },
  { src: path.join(specDir, 'deploy', 'init-app-user.sh'), dest: 'deploy/init-app-user.sh' },
  { src: path.join(specDir, 'deploy', 'run-migrate.mjs'), dest: 'scripts/run-migrate.mjs' },
  { src: path.join(specDir, 'deploy', 'health-probes.ts.tpl'), dest: 'server/routes/health-probes.ts' },
  { src: path.join(specDir, 'deploy', 'backup-postgres.mjs'), dest: 'scripts/backup-postgres.mjs' }
]

const GENERATED_FILES = [
  {
    dest: '.gitignore',
    content: [
      'node_modules/',
      'dist/',
      'dist-server/',
      'backups/',
      'playwright-report/',
      'docs/evidence/playwright-report/',
      'test-results/',
      '.env',
      '.env.local',
      '.env.production',
      'coverage/',
      '.DS_Store',
      'Thumbs.db',
      ''
    ].join('\n')
  },
  {
    dest: '.dockerignore',
    content: [
      '# 防止宿主机 node_modules 覆盖 Alpine 容器依赖，防止 .env 密钥与备份文件进入 Docker 构建层',
      'node_modules/',
      'dist/',
      'dist-server/',
      '.git/',
      '.githooks/',
      '.env',
      '.env.*',
      '!.env.example',
      'backups/',
      'coverage/',
      'playwright-report/',
      'docs/evidence/playwright-report/',
      'test-results/',
      '*.log',
      '.DS_Store',
      'Thumbs.db',
      ''
    ].join('\n')
  },
  {
    dest: '.gitattributes',
    content: [
      '# 跨操作系统统一 LF 换行符，防止 Windows CRLF 引起钩子报错或跨端 SHA-256 指纹差异',
      '* text=auto eol=lf',
      '.githooks/* text eol=lf',
      '*.sh text eol=lf',
      '*.mjs text eol=lf',
      '*.ts text eol=lf',
      '*.tsx text eol=lf',
      '*.json text eol=lf',
      '*.yml text eol=lf',
      '*.yaml text eol=lf',
      '*.md text eol=lf',
      '*.prisma text eol=lf',
      '*.png binary',
      '*.jpg binary',
      '*.zip binary',
      ''
    ].join('\n')
  }
]

function runSelfCheck() {
  const missing = FILE_MAPPINGS.filter((m) => !fs.existsSync(m.src)).map((m) => m.src)
  const examplePath = path.join(scriptDir, 'examples', 'rbac-isolation.spec.ts.example')
  if (!fs.existsSync(examplePath)) {
    missing.push(examplePath)
  }
  if (missing.length > 0) {
    console.error('❌ init-project.mjs self-check failed, missing templates:')
    missing.forEach((p) => console.error('   - ' + p))
    process.exit(1)
  }
  const readTemplate = name => JSON.parse(fs.readFileSync(path.join(scriptDir, 'templates', name + '.tpl'), 'utf8'))
  const pkg = readTemplate('package.json')
  const lock = readTemplate('package-lock.json')
  for (const field of ['dependencies', 'devDependencies', 'engines']) {
    if (JSON.stringify(pkg[field]) !== JSON.stringify(lock.packages[''][field])) {
      throw new Error('脚手架依赖锁与 package.json 不一致：' + field)
    }
  }
  const isoContract = fs.readFileSync(path.join(specDir, 'contracts', 'base-contract.schema.ts'), 'utf8')
  if (/(?:from|require\s*\()\s*['"](?:node:)?crypto['"]/.test(isoContract)) {
    console.error('❌ base-contract.schema.ts 禁止导入 node:crypto（须隔离至 fingerprint.server.ts）！')
    process.exit(1)
  }
  console.log(
    `✅ init-project.mjs v1.4.2 self-check passed (${FILE_MAPPINGS.length} mapped + ${GENERATED_FILES.length} generated assets + S6 RBAC E2E example verified, isomorphic contract clean).`
  )
}

function runInit(targetDir, force) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (!(major === 24 || (major === 22 && minor >= 14))) {
    throw new Error('新项目请使用 Node.js 22.14+（22 系列）或 24 LTS。尚未写入项目文件。')
  }
  const absTarget = path.resolve(targetDir)
  if (!fs.existsSync(absTarget)) {
    fs.mkdirSync(absTarget, { recursive: true })
  }

  // 重跑初始化时，已有项目的依赖及锁文件由项目自身维护。
  const keepDependencies = !force && ['package.json', 'package-lock.json'].some(
    name => fs.existsSync(path.join(absTarget, name))
  )
  let created = 0
  let skipped = 0
  for (const m of FILE_MAPPINGS) {
    const destPath = path.join(absTarget, m.dest)
    if ((keepDependencies && ['package.json', 'package-lock.json'].includes(m.dest)) ||
        (fs.existsSync(destPath) && !force)) {
      skipped++
      continue
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    // 对文本模板统一写入 LF，避免 Windows 源目录 CRLF 带入目标项目
    const raw = fs.readFileSync(m.src)
    const out = raw.includes(0) ? raw : Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    fs.writeFileSync(destPath, out)
    if (m.dest === '.githooks/pre-commit' || m.dest === 'deploy/init-app-user.sh') {
      try {
        fs.chmodSync(destPath, 0o755)
      } catch {
        // Windows NTFS ignores POSIX chmod safely
      }
    }
    created++
  }

  for (const gen of GENERATED_FILES) {
    const destPath = path.join(absTarget, gen.dest)
    if (fs.existsSync(destPath) && !force) {
      skipped++
      continue
    }
    fs.writeFileSync(destPath, gen.content, 'utf8')
    created++
  }

  for (const dir of ['docs/evidence', 'src/pages', 'src/components', 'tests', 'tests/e2e/fixtures']) {
    fs.mkdirSync(path.join(absTarget, dir), { recursive: true })
  }

  console.log(`✅ 全生命周期黄金栈项目底座初始化完成：目标=${absTarget}（新建/更新 ${created} 个文件，跳过已存在 ${skipped} 个文件）。`)
  console.log('下一步：')
  console.log('  1. 若尚未初始化 Git 仓库先运行 `git init`，并复制 .env.example 为 .env')
  console.log(keepDependencies
    ? '  2. 保留已有项目依赖，按项目原有方式安装，再运行 npm run hooks:install'
    : '  2. npm ci && npm run hooks:install')
  console.log('  3. npm run db:up && npm run db:migrate && npm run db:seed（db:up 已包含 --wait 健康等待）')
  console.log('  4. npm run index:build && npm run gates && npm run check && npm run build（注：gates 运行 Gate 1/2/4；S0 尚无 E2E 用例时 test:e2e:fresh 会安全跳过清库）')
  console.log('  5. 进入 S6 并补齐 tests/e2e/*.spec.ts 后，安装浏览器并运行全流程越权：npx playwright install chromium && npm run test:e2e:fresh -- --require-tests')
}

if (args.includes('--self-check')) {
  runSelfCheck()
} else {
  const targetIdx = args.indexOf('--target')
  const targetDir = targetIdx !== -1 && args[targetIdx + 1] ? args[targetIdx + 1] : '.'
  const force = args.includes('--force')
  runInit(targetDir, force)
}
