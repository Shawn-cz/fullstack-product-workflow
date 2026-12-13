// 母版回归。仅在临时目录运行，模拟 CLI，不连接数据库，不进入生成的业务项目。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const init = fileURLToPath(new URL('../starter/init-project.mjs', import.meta.url))
const dev = 'postgresql://demo@localhost/app_dev_db?schema=public'
const target = 'postgresql://demo@127.0.0.1/app_test_db?schema=public'

function sandbox(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), '工作流 smoke-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const run = (args, env = {}) => spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '',
      NODE_ENV: 'test', DATABASE_URL: dev, TEST_DATABASE_URL: target, ...env
    }
  })
  const write = (name, data) => {
    const file = path.join(cwd, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
  }
  const read = name => fs.readFileSync(path.join(cwd, name), 'utf8')
  const first = run([init])
  assert.equal(first.status, 0, first.stderr)
  return { run, write, read }
}

test('初始化结果可复现，已有依赖不被重置', t => {
  const a = sandbox(t)
  const b = sandbox(t)
  assert.equal(a.read('package-lock.json'), b.read('package-lock.json'))
  a.write('package.json', '{}')
  a.write('package-lock.json', 'custom')
  assert.equal(a.run([init]).status, 0)
  assert.equal(a.read('package.json'), '{}')
  assert.equal(a.read('package-lock.json'), 'custom')
})

test('S0 无用例安全跳过，S6 缺用例、配置冲突及零有效用例全部在写入前停止', t => {
  const { run, write, read } = sandbox(t)
  const args = ['scripts/safe-db-reset.mjs', '--test', '--run-e2e']
  assert.equal(run(args).status, 0)
  assert.equal(run([...args, '--require-tests']).status, 1)
  write('tests/e2e/sample.spec.ts', '')
  write('events', '')
  const probe = String.raw`
    const fs = require('node:fs')
    const list = process.argv.includes('--list')
    if (list) {
      const tests = [{ expectedStatus: process.env.SAMPLE_STATUS || 'passed' }]
      console.log(JSON.stringify({ suites: [{ suites: [{ specs: [{ tests }] }] }] }))
    } else {
      const tool = __filename.split('node_modules').pop().split(/[\\/]/).filter(Boolean)[0]
      fs.appendFileSync('events', JSON.stringify([tool, process.env.DATABASE_URL, process.env.PORT, process.env.FRONTEND_PORT, process.env.E2E_FORCE_FRESH_SERVER]) + '\n')
      if (process.env.FAIL_STEP === tool) process.exit(3)
    }
  `
  for (const name of ['prisma/build/index.js', 'tsx/index.js', '@playwright/test/cli.js']) {
    write('node_modules/' + name, name === 'tsx/index.js' ? probe + '\nprocess.exit(0)' : probe)
  }
  for (const env of [
    { TEST_DATABASE_URL: '' }, { DATABASE_URL: 'missing' }, { TEST_DATABASE_URL: dev },
    { TEST_DATABASE_URL: target.replace('app_test_db', 'other_test_db') },
    { E2E_PORT: '5173' }, { E2E_BASE_URL: 'https://example.invalid' }, { SAMPLE_STATUS: 'skipped' },
    { DATABASE_URL: target.replace('127.0.0.1', 'localhost') },
    { APP_DB_USER: 'demo', APP_DB_PASSWORD: 'dummy', POSTGRES_DB: 'app_dev_db' }
  ]) {
    assert.equal(run(args, env).status, 1)
    assert.equal(read('events'), '')
  }
  const failed = run(args, { FAIL_STEP: 'prisma' })
  assert.equal(failed.status, 3, failed.stderr)
  assert.equal(read('events').trim().split('\n').length, 1)
  write('events', '')
  const result = run([...args, '--require-tests'], { E2E_PORT: '4101', E2E_FRONTEND_PORT: '6273' })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(read('events').trim().split('\n').map(line => JSON.parse(line)),
    ['prisma', 'tsx', '@playwright'].map(tool => [tool, target, '4101', '6273', '1']))
})

test('T05 复制命令将 reset 和 seed 都指向独立测试库，缺失或同库时零写入', t => {
  const { run, write, read } = sandbox(t)
  const card = fs.readFileSync(new URL('../templates/T05_技术决策数据接口与复用.md', import.meta.url), 'utf8')
  const reset = card.match(/`npm run db:reset -- ([^`]+)`/)
  assert.ok(reset, 'T05 需要明确指定测试库')
  const args = ['scripts/safe-db-reset.mjs', ...reset[1].split(' ')]
  const probe = "require('node:fs').appendFileSync('targets', process.env.DATABASE_URL + '\\n'); process.exit(0)"
  write('targets', '')
  write('node_modules/prisma/build/index.js', probe)
  write('node_modules/tsx/index.js', probe)
  for (const url of ['', dev]) {
    assert.equal(run(args, { TEST_DATABASE_URL: url }).status, 1)
    assert.equal(read('targets'), '')
  }
  const result = run(args)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(read('targets').trim().split('\n'), [target, target])
})
