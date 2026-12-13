#!/usr/bin/env node
// @desc 安全数据库重置与 E2E 隔离执行守卫（先核验非生产/本地主机/目标库名，再执行 reset/seed/Playwright，STD-QA-14）
/**
 * 软件产品设计与全栈交付工作流 v1.4.2 — 数据库安全重置与独立 E2E 闭环执行器
 * 用法：
 *   node scripts/safe-db-reset.mjs --self-check
 *   node scripts/safe-db-reset.mjs                 # 重置开发环境数据库（读取 DATABASE_URL）
 *   node scripts/safe-db-reset.mjs --test          # 仅重置独立测试数据库（强制读取与开发库不同的 TEST_DATABASE_URL）
 *   node scripts/safe-db-reset.mjs --test --run-e2e # 先核验 tests/e2e 用例与双库隔离，再同链执行 reset/seed/Playwright
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'postgres'])

function loadDotEnvMissing(cwd = process.cwd()) {
  if (process.env.NODE_ENV === 'production') return
  const envPath = path.join(cwd, '.env')
  if (!fs.existsSync(envPath)) return
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue
    let val = line.slice(eqIdx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    process.env[key] = val
  }
}

// 本地写入只接受明确的 PostgreSQL 目标，清库、单独灌种和服务使用同一连接。
// 测试与开发即使通过不同主机别名访问，也必须使用不同的库名。
export function validateResetTarget({ nodeEnv = process.env.NODE_ENV || 'development', databaseUrl }) {
  if (!['development', 'test'].includes(nodeEnv)) {
    return { ok: false, reason: '仅开发和测试环境允许写入合成数据。' }
  }
  if (!databaseUrl || /[\s\\#]/.test(databaseUrl)) {
    return { ok: false, reason: '本地数据库连接缺失或格式无效。' }
  }
  let parsed
  try {
    parsed = new URL(databaseUrl)
  } catch {
    return { ok: false, reason: '无法识别本地数据库连接。' }
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const dbName = parsed.pathname.slice(1)
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !LOCAL_HOSTS.has(host) ||
      !parsed.username || parsed.port === '0') {
    return { ok: false, reason: '仅允许带本地账号的 PostgreSQL 连接。' }
  }
  if (parsed.search && parsed.search !== '?schema=public') {
    return { ok: false, reason: '本地重置与灌种仅支持默认 public schema，禁止连接目标覆盖。' }
  }
  if (!/^[a-z0-9_-]{1,63}$/i.test(dbName) || /prod/i.test(dbName) ||
      !/(?:^|[_-])(?:dev|test|local)(?:$|[_-])/i.test(dbName) ||
      !databaseUrl.split('?')[0].endsWith('/' + dbName) ||
      databaseUrl.split('?')[0].split('/').length !== 4) {
    return { ok: false, reason: '库名必须含独立 dev、local 或 test 标识，且只允许单层路径。' }
  }
  return { ok: true, host, dbName }
}

export function validateTestIsolation({ databaseUrl, testDatabaseUrl, nodeEnv }) {
  const dev = validateResetTarget({ databaseUrl, nodeEnv })
  const test = validateResetTarget({ databaseUrl: testDatabaseUrl, nodeEnv })
  if (!dev.ok) return { ok: false, reason: 'DATABASE_URL 无法核实，已停止。' }
  if (!test.ok || !/(?:^|[_-])test(?:$|[_-])/i.test(test.dbName)) {
    return { ok: false, reason: '请配置专用 TEST_DATABASE_URL，库名必须含独立 test 标识。' }
  }
  if (dev.dbName.toLowerCase() === test.dbName.toLowerCase()) {
    return { ok: false, reason: '测试与开发数据库必须使用不同库名。' }
  }
  return test
}

export function validateLocalWrite(env, useTestDb = false) {
  // server/config/env.ts 会优先使用分字段连接。拒绝歧义，以免清库、灌种和服务落在不同的库上。
  if ((env.APP_DB_USER && env.APP_DB_PASSWORD && env.POSTGRES_DB) || env.MIGRATION_DATABASE_URL ||
      env.DIRECT_URL || env.SHADOW_DATABASE_URL) {
    return { ok: false, reason: '检测到多套数据库连接。请在隔离开发环境只配置 DATABASE_URL 与 TEST_DATABASE_URL。' }
  }
  const target = { nodeEnv: env.NODE_ENV || 'development', databaseUrl: env.DATABASE_URL }
  const verdict = useTestDb
    ? validateTestIsolation({ ...target, testDatabaseUrl: env.TEST_DATABASE_URL })
    : validateResetTarget(target)
  if (!verdict.ok) return verdict
  const devName = env.LOCAL_DEV_DB_NAME || 'app_dev_db'
  const testName = env.LOCAL_TEST_DB_NAME || 'app_test_db'
  if (useTestDb && validateResetTarget(target).dbName !== devName) {
    return { ok: false, reason: '开发库与登记名称不一致，无法核实隔离。' }
  }
  const allowed = useTestDb ? [testName] : [devName, testName]
  if (!allowed.includes(verdict.dbName) || devName.toLowerCase() === testName.toLowerCase()) {
    return { ok: false, reason: '目标不在本项目登记的本地库名中，或两库重名。请核对 .env。' }
  }
  return verdict
}

function hasE2eSpecs(rootDir = process.cwd()) {
  const e2eDir = path.join(rootDir, 'tests', 'e2e')
  if (!fs.existsSync(e2eDir)) return false
  const stack = [e2eDir]
  while (stack.length > 0) {
    const cur = stack.pop()
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) {
        stack.push(full)
      } else if (/\.spec\.tsx?$/.test(ent.name)) {
        return true
      }
    }
  }
  return false
}

function runSelfCheck() {
  const dev = 'postgresql://demo@127.0.0.1/app_dev_db?schema=public'
  const test = 'postgresql://demo@[::1]/app_test_db'
  const env = { NODE_ENV: 'test', DATABASE_URL: dev, TEST_DATABASE_URL: test }
  assert.equal(validateLocalWrite(env).dbName, 'app_dev_db')
  assert.equal(validateLocalWrite(env, true).dbName, 'app_test_db')
  for (const databaseUrl of [undefined, 'invalid', dev.replace('app_dev_db', 'contest'),
    dev.replace('127.0.0.1', 'db.example.com'), dev.replace('app_dev', 'prod_dev'),
    dev.replace('postgresql:', 'https:'), dev + '&extra=1', dev.replace('app_dev', 'extra/app_dev')]) {
    const bad = { ...env, DATABASE_URL: databaseUrl }
    assert.equal(validateLocalWrite(bad).ok, false)
    assert.equal(validateLocalWrite(bad, true).ok, false)
  }
  for (const testUrl of [undefined, dev, test.replace('test', 'dev'), test.replace('test', 'local')]) {
    assert.equal(validateLocalWrite({ ...env, TEST_DATABASE_URL: testUrl }, true).ok, false)
  }
  assert.equal(validateLocalWrite({ ...env, DATABASE_URL: dev.replace('app_dev', 'other_dev') }).ok, false)
  assert.equal(validateLocalWrite({ ...env, TEST_DATABASE_URL: test.replace('app_test', 'other_test') }, true).ok, false)
  assert.equal(validateLocalWrite({ ...env, DATABASE_URL: test.replace('[::1]', 'localhost') }, true).ok, false)
  for (const override of [{ NODE_ENV: 'production' }, { MIGRATION_DATABASE_URL: test },
    { APP_DB_USER: 'demo', APP_DB_PASSWORD: 'demo', POSTGRES_DB: 'other' }]) {
    for (const mode of [false, true]) assert.equal(validateLocalWrite({ ...env, ...override }, mode).ok, false)
  }
  console.log('✅ reset / seed 共用目标校验与双库隔离自检通过。')
}

function stop(reason) {
  console.error('❌ [本地数据保护] ' + reason)
  process.exit(1)
}

function runReset(args) {
  const runE2e = args.includes('--run-e2e')
  const useTestDb = args.includes('--test')
  if ((runE2e && !useTestDb) || (args.includes('--require-tests') && !runE2e) ||
      args.some(a => !['--test', '--run-e2e', '--require-tests'].includes(a))) {
    stop('参数不符合本地安全约定，请使用项目预置命令。')
  }
  if (runE2e && !hasE2eSpecs()) {
    if (args.includes('--require-tests')) stop('尚未验证权限：请先绑定真实业务用例。未写入数据库。')
    console.log('ℹ️ S0 没有浏览器用例，已跳过。权限尚未验证，未写入数据库。')
    return
  }
  loadDotEnvMissing()
  const verdict = validateLocalWrite(process.env, useTestDb)
  if (!verdict.ok) stop(verdict.reason)
  const databaseUrl = useTestDb ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL
  const envWithTarget = { ...process.env, DATABASE_URL: databaseUrl }
  // 直接使用锁定的本地 CLI。Windows 无需借助 shell 执行 .cmd，且不会临时下载依赖。
  const resolve = createRequire(import.meta.url).resolve
  const prisma = resolve('prisma/build/index.js')
  const tsx = pathToFileURL(resolve('tsx')).href
  const playwright = runE2e ? resolve('@playwright/test/cli') : ''
  if (runE2e) {
    const apiPort = process.env.E2E_PORT || '3101'
    const webPort = process.env.E2E_FRONTEND_PORT || '5273'
    if (![apiPort, webPort].every(p => /^[1-9]\d{0,4}$/.test(p) && Number(p) <= 65535) ||
        new Set([apiPort, webPort, process.env.PORT || '3001', process.env.FRONTEND_PORT || '5173']).size !== 4) {
      stop('前后端测试端口必须有效、互不相同，且与开发端口分开。')
    }
    if (['E2E_BASE_URL', 'E2E_HEALTH_URL', 'E2E_SERVER_CMD', 'E2E_WEB_CMD'].some(k => process.env[k])) {
      stop('隔离模式不能指定外部服务或命令。')
    }
    Object.assign(envWithTarget, { PORT: apiPort, FRONTEND_PORT: webPort, E2E_FORCE_FRESH_SERVER: '1' })
    // 文件存在不等于可运行。交给 Playwright 先收集，失败或零用例时不触发 reset。
    const list = spawnSync(process.execPath, [playwright, 'test', '--list', '--reporter=json'],
      { env: envWithTarget, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    if (list.status !== 0) stop('浏览器测试收集失败，未清库。请检查用例及测试依赖。')
    let report
    try {
      report = JSON.parse(list.stdout)
    } catch {
      stop('无法确认浏览器用例，未清库。')
    }
    const hasTests = suite => suite.specs?.some(s => s.tests?.some(t => t.expectedStatus === 'passed')) ||
      suite.suites?.some(hasTests)
    if (report?.errors?.length || !report?.suites?.some(hasTests)) stop('没有可运行的浏览器用例，未清库。')
  }

  console.log(`🛡️ [Safe Reset Guard] 目标已核验：host=${verdict.host}, db=${verdict.dbName}，开始执行清库与种子写入...`)
  const resetRes = spawnSync(process.execPath, [prisma, 'migrate', 'reset', '--force', '--skip-seed'], {
    stdio: 'inherit',
    env: envWithTarget
  })
  if (resetRes.status !== 0) {
    process.exit(resetRes.status || 1)
  }

  const seedRes = spawnSync(process.execPath, ['--import', tsx, 'prisma/seed.ts'], {
    stdio: 'inherit',
    env: envWithTarget
  })
  if (seedRes.status !== 0) {
    process.exit(seedRes.status || 1)
  }

  if (runE2e) {
    const pwRes = spawnSync(process.execPath, [playwright, 'test'], {
      stdio: 'inherit',
      env: envWithTarget
    })
    process.exit(pwRes.status ?? 1)
  }
}

const entryArg = process.argv[1]
const isMain =
  entryArg !== undefined &&
  fs.existsSync(entryArg) && fs.realpathSync(entryArg) === fileURLToPath(import.meta.url)

if (isMain) {
  const args = process.argv.slice(2)
  if (args.includes('--self-check')) {
    runSelfCheck()
  } else {
    runReset(args)
  }
}
