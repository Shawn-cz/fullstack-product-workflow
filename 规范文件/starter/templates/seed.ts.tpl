// @desc 合成测试种子账号工厂（供自动化 Playwright 越权验收与人工黑盒验真，含生产环境熔断保护）
/**
 * 对应规则：STD-QA-12（黑盒与自动化越权验真）、STD-QA-14（测试种子与一键重置）
 *
 * 运行命令：
 *   npm run db:seed    # 幂等写入 4 个固定合成测试账号
 *   npm run db:reset   # 一键清库、重跑迁移并灌入种子账号
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { loadDotEnvIfNeeded } from '../server/config/env'
import { validateLocalWrite } from '../scripts/safe-db-reset.mjs'
import { hashPassword } from '../server/middleware/auth-rbac'
import { TEST_ACCOUNT_MAP, TEST_ACCOUNTS } from './test-accounts'

export { TEST_ACCOUNT_MAP, TEST_ACCOUNTS }

export async function seedTestAccounts(): Promise<void> {
  loadDotEnvIfNeeded()
  const target = validateLocalWrite(process.env)
  const dbUrl = process.env.DATABASE_URL
  if (!target.ok || !dbUrl) throw new Error(target.reason || '缺少本地数据库连接。')

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  try {
    for (const acc of TEST_ACCOUNTS) {
      await prisma.user.upsert({
        where: { email: acc.email },
        update: { displayName: acc.displayName, role: acc.role, isActive: true },
        create: {
          email: acc.email,
          displayName: acc.displayName,
          role: acc.role,
          passwordHash: hashPassword(acc.password),
          isActive: true
        }
      })
    }
    console.log('✅ 4 个合成账号已就绪。')
  } finally {
    await prisma.$disconnect()
  }
}

const entryArg = process.argv[1]
const isMain =
  entryArg !== undefined &&
  fs.existsSync(entryArg) && fs.realpathSync(entryArg) === fileURLToPath(import.meta.url)

if (isMain) {
  seedTestAccounts().catch((err) => {
    console.error('❌ Seed failed:', err)
    process.exit(1)
  })
}
