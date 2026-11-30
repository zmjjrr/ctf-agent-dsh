# 适配到你的机器

这套预设是「参考实现」，技能和 persona 里写的是作者本机的事实（WSL 发行版、Python 路径、IDA MCP 等）。
换机器时按下面逐项替换即可，**不需要改代码结构**。

## 1. bundle 身份（可选）

| 位置 | 现值 | 说明 |
|---|---|---|
| `package.json` → `name` | `@local/dsh-ctf-agent` | 想用自己的 scope 就一起改 |
| `cordis.patch.yml` → 5 处 `name: '@deepseek-ai/dsh-agent-preset'` | 不用改 | DSH 内置包名 |
| `cordis.patch.yml` → `@local/dsh-ctf-agent/role-guard` | 4 处（lead / writer / supervisor / intel 围栏） | 跟 `package.json` 的 `name` 同步 |
| `cordis.patch.yml` → 5 处 `!!js ... resolve('@local/dsh-ctf-agent/package.json')` | 技能目录自解析 | 同上，同步改名即可；不用改绝对路径 |
| `package.json` → `engines.dsh` | `>=0.2.2-rc.5 <0.3.0` | 按你的 DSH 版本调整 |

技能目录由 `!!js` 在运行时从**本包自身**解析，仓库可以放在任意目录，装完不需要再改路径。

## 2. WSL（Linux 题的执行环境）

技能的 WSL 示例用 `Ubuntu` 发行版和 `~`（家目录）。如果你的发行版不叫 Ubuntu：

- `cordis.patch.yml`（solver persona 环境段）与 `skills/ctf-*.md` 里
  `\\wsl.localhost\Ubuntu\home\<用户>\...` 的 `Ubuntu` → 你的发行版名；
- 确认 WSL 里装了这些（缺哪个就从技能里删掉对应段落）：
  `gdb`（建议 + pwndbg）、`python3`（pwntools / z3 / gmpy2 / sympy / pyelftools / capstone）、
  `checksec`、`ROPgadget`、`one_gadget`、`seccomp-tools`、`patchelf`、`binwalk`、`nmap`、`tshark`、
  `socat`、`nc`、`docker`（并把用户加进 docker 组：`sudo usermod -aG docker $USER`）。

## 3. Windows 侧路径

| 出现在 | 现值 | 改成 |
|---|---|---|
| solver persona / `ctf-misc` / `ctf-reverse` / `ctf-crypto` | `C:\Python313\python.exe` | 你的 Python 3.13 解释器路径 |
| `ctf-crypto` | `$env:APPDATA\Python\Python313\Scripts\uv.exe` | `uv` 的安装路径（在 PATH 里就直接写 `uv`） |
| solver persona / `ctf-pwn` / `ctf-reverse` / `ctf-supervise` | `D:\samples\<名字>`（IDA 样本副本目录） | 任何**本地**可写目录（别放 WSL UNC，9p 上覆盖写会 EIO） |
| solver persona / `ctf-reverse` | `C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe` | 你的 Windows 调试器路径（可选项） |
| supervisor persona / `ctf-supervise` / `ctf-dispatch` | `D:\ctf-supervisor\agent-issues.md` | 哨兵缺陷记录落盘位置（必须在 **Windows 本地盘**，不能是 WSL UNC） |
| researcher persona / `ctf-intel` | `D:\ctf-intel\<题目>-<主题>.md` | 情报手笔记目录（同样放在 Windows 本地盘） |

## 4. 可选能力（没有就删掉对应行）

- **IDA Pro MCP**（`mcp__ida__*`）：需要 Hex-Rays `ida-mcp` + IDA 9.x 授权，在 DSH profile 里配一条
  `@deepseek-ai/dsh-mcp-client`。没有的话把 persona/技能里 `IDA` 相关段落删掉，改用纯静态（objdump/radare2）。
- **`request_user_help` 工具**：solver 用它向用户求助，如果 profile 没装对应插件，
  lead 的 `request_user_help` 不存在——persona 里保留即可（工具缺失不会报错）。
- **Team 看板**：DSH 会话菜单里开 **Use Agent Teams** 后 `team_task_*` 才可见；不开也不影响。
- **web 检索 provider**：情报手（`ctf-researcher`）依赖 `dsh-tool-web`，即 profile 里要有 web capability provider
  （本机是 `dsh-web-search-deepseek` + `dsh-web-fetch-http`，都在 web 层 active）。没有的话把
  `preset-ctf-researcher` 那一行删掉即可，其余四个预设不受影响。

## 5. DSH profile 侧需要确认的设置

- `@deepseek-ai/dsh-subagent`：`maxActiveSubagents`（默认 16 够用）、`maxDepth`（本设计只用 1 层）；
- `permission-presets`：CTF 要跑 exploit/容器，通常选 `danger-full-access`（或按需 `workspace-write`）；
- `agent-preset-registry`：`default` 保持 `standard`，CTF 预设按会话手动选即可。

## 6. 上游技能同步

技巧类技能 `up-*` 是从 [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)（MIT）vendored 的，固定 commit 在 `UPSTREAM.json`。
开工前/每月跑一次：`node scripts/sync-upstream.mjs`（落后或超过 45 天退出码 2）；
需要更新：`node scripts/sync-upstream.mjs --update`，然后重装 bundle 并新开会话。
上游新增方向时，把 `up-<方向>` 加进 `UPSTREAM.json` 的 `skills` 列表再同步。

## 7. 装完自检

1. `plugin_manager list_plugins`：5 个 `preset-ctf*`（ctf / solver / writer / supervisor / researcher）都是 `active`；
2. 新开一个 **CTF 战队（调度）** 会话，问指挥「列一下你能用的工具」——
   应该没有 `terminal_*` / `mcp__ida__*` / `plugin_manager`（围栏生效）；
3. 让它派一个 solver 做侦察，solver 的首个动作应该是加载方向技能、按 WSL 通道执行；
4. 伪造一个「卡点」派情报手（例如「查一下 CVE-2024-12084 的修复 commit」），
   情报手应先加载 `ctf-intel`，回来给 ≤6 条带链接/用法/可信度的 LEADS。
