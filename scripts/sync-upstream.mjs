#!/usr/bin/env node
/**
 * 检查 / 同步 vendored upstream 技能包（ljagiello/ctf-skills）。
 *
 * 用法：
 *   node scripts/sync-upstream.mjs            # 检查是否落后（默认）
 *   node scripts/sync-upstream.mjs --check    # 同上
 *   node scripts/sync-upstream.mjs --update   # 拉取最新 main，替换 upstream/ctf-skills 并更新 UPSTREAM.json
 *   node scripts/sync-upstream.mjs --json     # 机器可读输出
 *
 * 退出码：0 = 已是最新；2 = 落后或超过 stale_after_days；1 = 出错。
 * 依赖：Node 18+（内置 fetch）、系统 tar（Windows 10+ 自带）。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const META_PATH = join(ROOT, 'UPSTREAM.json')
const args = new Set(process.argv.slice(2))
const UPDATE = args.has('--update')
const JSON_OUT = args.has('--json')

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8')
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 86400000))
const today = () => new Date().toISOString().slice(0, 10)

function loadMeta() {
  if (!existsSync(META_PATH)) throw new Error('缺少 UPSTREAM.json（先以 --update 初始化一次）')
  return readJson(META_PATH)
}

function gh(repo, path) {
  const url = `https://api.github.com/repos/${repo}${path}`
  return fetch(url, {
    headers: { 'User-Agent': 'dsh-ctf-agent-upstream-sync', Accept: 'application/vnd.github+json' },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`GitHub API ${r.status} ${r.statusText}：${url}`)
    return r.json()
  })
}

async function latest(repo) {
  const c = await gh(repo, '/commits/main')
  return { sha: c.sha, date: c.commit.author.date, message: c.commit.message.split('\n')[0] }
}

async function behind(repo, base) {
  const cmp = await gh(repo, `/compare/${base}...main`)
  const commits = (cmp.commits ?? []).slice(-20).map((c) => ({
    sha: c.sha.slice(0, 8),
    message: c.commit.message.split('\n')[0],
  }))
  return { aheadBy: cmp.ahead_by ?? commits.length, commits }
}

function skillDirs(meta) {
  // up-pwn -> ctf-pwn；up-ai-ml -> ctf-ai-ml
  return (meta.skills ?? []).map((s) => ({ vendored: s, upstream: `ctf-${s.replace(/^up-/, '')}` }))
}

function rewriteName(skillMd, upstreamName, vendoredName) {
  const text = readFileSync(skillMd, 'utf8')
  const re = new RegExp(`^name:\\s*${upstreamName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b.*$`, 'm')
  if (!re.test(text)) throw new Error(`frontmatter 里找不到 name: ${upstreamName}（${skillMd}）`)
  writeFileSync(skillMd, text.replace(re, `name: ${vendoredName}`), 'utf8')
}

function extract(tarPath, dest) {
  mkdirSync(dest, { recursive: true })
  execFileSync('tar', ['-xzf', tarPath, '-C', dest], { stdio: 'inherit' })
}

async function sync(meta, target) {
  const repo = meta.repo.replace(/^https:\/\/github\.com\//, '')
  const tarPath = join(tmpdir(), `ctf-skills-${target.sha}.tar.gz`)
  const workDir = join(tmpdir(), `ctf-skills-${target.sha}`)
  rmSync(workDir, { recursive: true, force: true })
  console.log(`下载 ${repo}@${target.sha.slice(0, 8)} …`)
  const res = await fetch(`https://codeload.github.com/${repo}/tar.gz/${target.sha}`, {
    headers: { 'User-Agent': 'dsh-ctf-agent-upstream-sync' },
  })
  if (!res.ok) throw new Error(`下载失败 ${res.status} ${res.statusText}`)
  writeFileSync(tarPath, Buffer.from(await res.arrayBuffer()))
  extract(tarPath, workDir)

  const srcRoot = join(workDir, `ctf-skills-${target.sha}`)
  if (!existsSync(srcRoot)) throw new Error('解压目录不符合预期，检查 tarball 结构')
  const vendorRoot = join(ROOT, meta.vendor_dir)
  mkdirSync(vendorRoot, { recursive: true })

  for (const { vendored, upstream } of skillDirs(meta)) {
    const src = join(srcRoot, upstream)
    const dst = join(vendorRoot, vendored)
    if (!existsSync(src)) throw new Error(`上游缺少 ${upstream}，meta.skills 需要更新`)
    rmSync(dst, { recursive: true, force: true })
    cpSync(src, dst, { recursive: true })
    rewriteName(join(dst, 'SKILL.md'), upstream, vendored)
    console.log(`  同步 ${upstream} -> ${vendored}`)
  }

  const license = join(srcRoot, 'LICENSE')
  if (existsSync(license)) cpSync(license, join(vendorRoot, 'LICENSE'))
  writeFileSync(
    join(vendorRoot, 'NOTICE.md'),
    [
      '# NOTICE',
      '',
      '本目录下的 `up-*` 技能来自开源项目 [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，',
      'License: MIT（见同目录 LICENSE）。',
      '',
      `- 固定 commit：\`${target.sha}\``,
      `- 同步日期：${today()}`,
      '- 仅改动目录名与 frontmatter `name`（加 `up-` 前缀避免与本地经验技能重名）；正文未改。',
      '- 更新方式：`node scripts/sync-upstream.mjs --update`。',
      '',
    ].join('\n'),
    'utf8',
  )

  meta.pinned_sha = target.sha
  meta.pinned_date = today()
  writeJson(META_PATH, meta)
  console.log(`已更新 UPSTREAM.json（${target.sha.slice(0, 8)}，${meta.pinned_date}）`)
  rmSync(workDir, { recursive: true, force: true })
  rmSync(tarPath, { force: true })
}

async function main() {
  const meta = loadMeta()
  const repo = meta.repo.replace(/^https:\/\/github\.com\//, '')
  const pinnedDays = daysBetween(meta.pinned_date, today())
  const head = await latest(repo)
  const staleByAge = pinnedDays > (meta.stale_after_days ?? 45)

  let result
  if (head.sha === meta.pinned_sha) {
    result = { status: 'up-to-date', pinned: meta.pinned_sha, latest: head.sha, pinnedDays, stale: staleByAge }
  } else {
    const diff = await behind(repo, meta.pinned_sha)
    result = {
      status: staleByAge || diff.aheadBy > 0 ? 'behind' : 'up-to-date',
      pinned: meta.pinned_sha,
      latest: head.sha,
      latestDate: head.date,
      latestMessage: head.message,
      aheadBy: diff.aheadBy,
      headCommits: diff.commits,
      pinnedDays,
      stale: staleByAge,
    }
  }

  // 顺带检查 vendored 目录是否齐全
  const missing = skillDirs(meta).filter(({ vendored }) => !existsSync(join(ROOT, meta.vendor_dir, vendored, 'SKILL.md')))
  if (missing.length > 0) result.missing = missing.map((m) => m.vendored)

  if (JSON_OUT) {
    console.log(JSON.stringify(result, null, 2))
  } else if (result.status === 'up-to-date') {
    console.log(`✓ upstream 已是最新：${meta.pinned_sha.slice(0, 8)}（同步于 ${meta.pinned_date}，${pinnedDays} 天前）`)
    if (staleByAge) console.log(`⚠ 但距上次同步已 ${pinnedDays} 天（阈值 ${meta.stale_after_days}），建议跑一次 --update 确认。`)
  } else {
    console.log(`✗ upstream 落后 ${result.aheadBy} 个提交（本地 ${meta.pinned_sha.slice(0, 8)} → 最新 ${head.sha.slice(0, 8)}）`)
    console.log(`  最新提交：${head.date.slice(0, 10)}  ${head.message}`)
    if (pinnedDays > 30) console.log(`  距上次同步已 ${pinnedDays} 天（阈值 ${meta.stale_after_days}）。`)
    for (const c of (result.headCommits ?? []).slice(-8)) console.log(`    - ${c.sha} ${c.message}`)
    console.log('  同步：node scripts/sync-upstream.mjs --update（同步后重装 bundle、新开会话生效）')
  }
  if (result.missing) console.log(`✗ 缺少 vendored 技能：${result.missing.join(', ')}`)

  return result.status === 'up-to-date' ? (staleByAge ? 2 : 0) : 2
}

try {
  const code = await main()
  if (UPDATE) {
    const meta = loadMeta()
    const head = await latest(meta.repo.replace(/^https:\/\/github\.com\//, ''))
    if (head.sha !== meta.pinned_sha) await sync(meta, head)
    else console.log('已是最新，无需更新。')
    process.exit(0)
  }
  process.exit(code)
} catch (error) {
  console.error(`同步检查失败：${error?.message ?? error}`)
  process.exit(1)
}
