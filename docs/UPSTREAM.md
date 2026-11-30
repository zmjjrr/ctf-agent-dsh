# 上游技能（技巧）与本地经验（踩坑）

这套 bundle 的技能分两层：

| 层 | 目录 / 名字 | 内容 | 维护方式 |
|---|---|---|---|
| **本地经验** | `skills/ctf-*`、`leader-skills/`、`supervisor-skills/`、`research-skills/` | 本机执行通道（WSL/IDA/Python）、已验证命令、踩过的坑、调度/验收/哨兵规则 | 手写，实战复盘后逐条改 |
| **上游技巧** | `upstream/ctf-skills/up-*` | 各方向的攻击技巧、利用模板、工具语法（web/pwn/reverse/crypto/misc/forensics/osint/malware/ai-ml/similar-search/writeup） | 从开源项目 vendored，定期同步 |

## 来源与许可

- 上游：[ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)（**MIT**，见 `upstream/ctf-skills/LICENSE`）
- 固定 commit 与同步日期：见仓库根 `UPSTREAM.json`
- 只做了两处改动：目录名与 frontmatter `name` 加 `up-` 前缀（避免和本地 `ctf-*` 重名）；删除了上游与本仓库无关的 `.github/evals/tests` 等元数据。**正文未改。**
- 上游技能写的是 Claude Code 风格（假设 bash/联网装工具）；在本 bundle 里照用，但执行通道以本地 `ctf-*` 技能和 solver persona 为准。

## 用法约定

- **技巧**（攻击模式、利用模板、专项工具语法）→ 加载 `up-<方向>`；例如堆/IO/kernel 先 `up-pwn`，取证先 `up-forensics`。
- **本机执行/踩坑/验收**→ 加载 `ctf-<方向>`；两者冲突时以本机实测为准。
- 上游大文件：`up-crypto`（~42KB）、`up-forensics`（~38KB）、`up-misc`（~28KB）、`up-pwn`（~21KB）、`up-web`（~17.5KB）的 `SKILL.md` 本身是索引 + 同目录的专题 `.md`。需要细节时优先读对应专题文件（`resourceBase` 就是该技能目录），不要一次吞整个索引。

## 同步检查

```powershell
cd D:\software\dsh-ctf-agent
node scripts/sync-upstream.mjs            # 检查（默认）
node scripts/sync-upstream.mjs --json     # 机器可读
/usr/bin/env node scripts/sync-upstream.mjs --update   # 真同步（拉最新 main、替换目录、更新 UPSTREAM.json）
```

- `--check` 会对比 `UPSTREAM.json` 的 pinned commit 与上游 `main`：落后多少提交、最新提交标题、距上次同步多少天；
- **陈旧阈值** `UPSTREAM.json.stale_after_days`（默认 45 天）：超过即退出码 2 并提示跑 `--update`；
- `--update` 后需要：`plugin_manager remove_bundle` → `install_bundle`，并**新开会话**（技能目录内容会随 watch 生效，但 preset 的新增技能列表要重载）。

## 升级注意

- 上游可能新增/改名技能目录：同步脚本按 `UPSTREAM.json.skills` 列表复制，缺目录会报错；上游加了新方向时，把 `up-<新方向>` 加进 `UPSTREAM.json.skills` 并同步一次即可。
- 上游技能若与本机命令冲突（例如它假设 `python` 在 PATH 或需要联网装包），以本地 `ctf-*` 与 solver persona 的本机事实为准，并在 `agent-issues.md` 记录。
