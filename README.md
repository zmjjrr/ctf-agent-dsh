# CTF 战队（@local/dsh-ctf-agent）

一个"只会调度"的主 agent + 一支按需拉起的解题队伍。装进 profile 后，新建会话时在
**Agent 预设**里选 **CTF 战队（调度）** 即可。

```
你 ──> ctf（指挥/主 agent）
          │  只做：拆题、写 brief、并发派发、盯进度、汇总 flag
          ├─> ctf-solver ×N   单题解题手（pwsh + WSL 工具链 + 技能库）
          ├─> ctf-writer      题解写手（读写 + pwsh 覆盖写 + present）
          ├─> ctf-supervisor  哨兵 watcher（全程巡检，纠偏 + 记录，不解题）
          └─> ctf-researcher  情报手 intel（按卡点定向检索：源码/CVE/论文/文档）
```

## 五个预设

| 预设 | 角色 | 有什么 | 没有什么 |
|---|---|---|---|
| `ctf` | 指挥 | `subagent`（默认派 solver，可派 writer/supervisor）、`send_message`/`list_agents`/`interrupt_agent`、`todo_write` 看板、只读 `read`/`glob`/`grep`、`skill` + `ctf-dispatch` 手册、`ask_user_question`、`request_user_help`、`present` | shell、写文件、web、IDA/MCP、终端、插件管理、`wait_agent` |
| `ctf-solver` | 解题手 | pwsh、WSL（gdb+pwndbg/python3.12+pwntools/z3/…）、读写文件、glob/grep、`web_search`/`web_fetch`、`skill` + CTF 技能库、IDA MCP、todo、`send_message` | 问用户（有问题上报 lead）、派生新 agent |
| `ctf-writer` | 写手 | 读写文件、**pwsh**（WSL UNC 覆盖写只能靠 shell）、glob/grep、`web_fetch`、`skill` + 写题解规范、`present` | IDA/MCP、交互式终端、插件管理、子 agent 通信 |
| `ctf-supervisor` | 哨兵 | `session_trace`/`session_event_search`/`session_event_read`（跨会话观测）、`list_agents`、`send_message`、`wait_agent`（当 sleep 用）、读写问题记录、`skill` + `ctf-supervise` 手册 | shell、IDA、web、派生 agent、用户交互、`present` |
| `ctf-researcher` | 情报手 | `web_search`/`web_fetch`、读材料、glob/grep、写检索笔记、`send_message`/`list_agents`、`skill` + `ctf-intel` 手册 | shell、IDA、答题/exploit、派生 agent、用户交互、`present` |

### 角色围栏（强制，不靠提示词）

`role-guard.js` 在预设作用域里给每个角色装两道防线：

1. `ctx.tools.restrict()` 把 Host 级继承来的工具（`mcp__*`、`terminal_*`、`plugin_manager`、
   `session_search` 等）从该预设的 schema 里隐藏；
2. `ctx.tools.guard()` 在**执行时**按名字拒绝，覆盖围栏注册之后才连上的 MCP 工具（IDA 是异步连的）。

`profile: lead` 额外禁用 `wait_agent`（等待应该结束回合，完成通知会叫醒指挥）；
`profile: writer` 放行 pwsh/读写/检索，挡掉 IDA/终端/插件管理/子 agent 通信；
`profile: intel` 只留 web 检索/读材料/写笔记，挡掉执行、IDA、派生 agent；
`profile: supervisor` 挡掉执行类工具、IDA/终端、插件管理、派生 agent、用户交互，只留观测 + 消息 + 记录。

想放行/多拦某个工具，改 `cordis.patch.yml` 里对应围栏行的 `allow` / `extraDeny`
（工具名精确匹配），`enabled: false` 整体关闭。

**设计取舍**：指挥保留了只读 `read`/`glob`/`grep` 用于核实题面、路径、flag 是否落地——
围栏挡得住执行类工具，挡不住"用只读工具分析"。如果要求绝对只调度，把 `cordis.patch.yml`
里指挥预设的 `recon-fs` 与 `recon-search` 两行删掉即可。

### 哨兵（watcher）：比赛期间的监督 agent

指挥**开工第一件事**就派它（`agent_preset: ctf-supervisor`，名字固定 `watcher`）。它是全程在线的旁观者：

- **能看到什么**：`session_trace` 拿整棵树（先 `session_trace()` 找 lead 的 id，再 `session_trace(lead_id)` 拿全部兄弟），
  `session_event_read(seq, after=20)` 用水位线分页读增量，`list_agents` 看谁在跑/停了。
  （live 大会话上 `session_event_search` 会 30s 超时——实测，所以主线是分页不是搜索。）
- **怎么节拍**：每轮用 `wait_agent(timeout_ms=300000)` 当 sleep（约 5 分钟一轮），lead 的消息会提前叫醒它。
- **只盯架构层，不碰技术细节**（这是它和 solver 的分界线）：
  1. **调度/流程问题 → 给 lead**（≤3 行：现象 / 证据 seq / 一个动作）：同题 >2 路、赢了还不停、死路重派、
     brief 假路径、某路长时间无人盯、user 中断被误判、**该派情报手却让 worker 硬猜外部事实**；
  2. **普通局部错误不提醒**：偏移/引号/单次工具报错由 worker 自己解决；只有「连续 ≥3 次同类失败 + 明显卡死」
     才给 worker 一行提示；
  3. **架构级缺陷 → 只记录不打断**：角色边界、验收规则、brief/派单规范、工具契约这类会反复影响整局的问题，
     记一行到 `D:\ctf-supervisor\agent-issues.md`，**不追查根因**；技术细节不记、不查、不仲裁。
- **底线写死在手册里**：没有事实依据不下判断、同一问题只提醒一次、不指导解题思路、不替 lead 做优先级决策；
  记录里的时间戳只能抄 runtime 的 `Time sampled`，不许凭感觉写（它会写出未来时间）。
- **收尾**：lead 说「收工」它才结束并给总结；如果它自己结束了而比赛没完，lead 会补派接力（brief 带记录路径）。

**实测成本**：babel_furnace（35 分钟，早期档位）3.7M；VNCTF realworld 首轮 26.9M（5.4%）；
二次冲关曾涨到 31.9M（11.2%，因为当时它越界做了深度源码复核——已按用户反馈收紧）。
现在手册规定：每轮 ≤6 次工具调用、每小时 ≤6 条消息、禁止读源码/算偏移/复现实验，成本回到「巡检档」。
不想用就别派 watcher，或让 lead 中途发「暂停巡检」——不影响其他四个预设。

### 哨兵实战记录

**第一次（2026-11-29，SCTF2026 babel_furnace，35 分钟 / 60 次调用 / 3 条消息）**

- ✅ **拦下「官方判定」措辞**：题目没有远端 judge，lead 却写了「官方判定通过」，且题解里「跑原 exe」实际跑的是
  清掉 DYNAMICBASE 的副本。哨兵给出证据 seq 与一条自证命令，lead 改写了交付（原文 SHA256 + 原 exe 实跑）。
- ✅ **反向纠偏**：lead 担心黑盒探针是死路、准备叫停，哨兵从 solver 落盘的 NOTES 里找到「单次探针 ~5s」的实测，
  建议不要叫停——最后该路线确实没白走。
- ✅ 记录 9 条缺陷：墙钟误判（同一路连续 3 次、最大偏 1 小时）、`session_event_search` 超时、`glob` 吃 POSIX 路径
  返回 `C:\home\…` 伪路径、pwsh→wsl 引号吃正则、自报数值口径漂移、UNC+cdb 绝对地址断点、题解缺断点证据……
  这些已全部落回本 bundle（persona/技能/手册）。
- ⚠️ 它自己的问题也暴露了：**记录文件里写出过比真实时间晚 16 分钟的未来时间戳**（现已写死「只许抄 Time sampled」）；
  `session_event_search` 超时后改用猜 seq 读窗口，效率低（现已改成水位线分页）。

**第二次（2026-11-29，VNCTF2026 realworld / rsync 3.3.0 daemon，2 小时 07 分 / 230 次调用 / 8 条消息）**

- 场景比第一次大得多：lead + 4 个 solver（主攻 / 静态审计 / 第二路可控写）+ 写手 + watcher，共 497M tokens；
  watcher 占 5.4%。它全程只发了 8 条消息（6 给 lead、2 给 solver），**4 次纠偏全部闭环**：
  1. 14:22 给 lead 校时（其内部估算快 18 分钟）；2. 14:43 给 main 校时（快 9 分钟）；
  3. 15:06 指出「16:40 被当成用户硬墙 / 多份 brief 钟点互相矛盾」→ lead 承认是内部节点并改口径；
  4. 15:29 纠正技术笔误：`sum1` 偏移 `T+0x10 → T+0xc`（附 `rsync.h:955-961`）。
- ✅ **收工时做独立复核**（不只看 lead 转述）：`grep 官方|judge|提交通过` 只命中 4 处且全是否定句；
  逐条核对「原版 3 文件镜像不可达」的日志行号；抽 10+ 个引用路径实测存在。
- ⚠️ **但它没拦住状态口径**（用户指出）：交付把「原版部署不可直接利用」的 PoC 写成 `SOLVED`、解题数 1/1 收工——
  按验收口径应该是 `PARTIAL` 并继续打到原件端到端。watcher 的 D 级复核原来只查「官方」措辞和证据路径，
  没查「状态列与'原件未改端到端'是否匹配」；现已补进 A 级第 7 条与 D 级第 2 条。
- ⚠️ 新手艺的代价：`session_event_read` 落在 `assistant/message` 上时会把 `stream` 增量原样吐回（单条 10–30KB），
  2 小时里 123 次翻页把 fresh input 推到 255k。已修：**每会话每轮 ≤2 页、target 避开 assistant 事件、
  单页 >10KB 立即停**，并让 lead 每 15 分钟给 watcher 推一条 ≤8 行摘要（减少翻页需求）。
- ⚠️ 墙钟问题在这轮又复发（lead +18、main +9 分钟）——上一轮「写死当前时间」的修法**不够**：
  已改成「brief 只写相对时长 + 用户硬截止单独标注；solver 以每步 `Time sampled` 为唯一时钟并在汇报里自证」，
  同时把「时间校准」列为 watcher 每轮例行公事。

**第三次（2026-11-29 16:13–17:13，同一题二次冲关，约 1 小时 / 227 次调用 / 13 条消息）**

这轮是「验收口径」修复后的第一次实战：用户直接说「继续完成」，lead 派了两路——
`pristine 反转态与端到端` + `oracle 网络泄露 P/PIE`，写手重写题解。**结果：原版 3 文件部署打通，watcher D 级复核通过。**

- ✅ **验收口径生效**：watcher 明确写下「**不是 PARTIAL 冒充 SOLVED**；技术侧我认为成立」，并按新模板逐条核：
  新镜像 15 个构建 Step 与 `ROOT/Dockerfile` 逐行一致（Image.Id 对齐）、只 `-e FLAG` 起容器保持默认 CMD、
  exploit 前后 `/challenge` 三文件 sha256 不变、三个 fresh 实例 A/B 负控（`P_o` 直打 → 0 字节；`P_o-0x30` → 回包 == 注入值）。
  我也独立抽验了：`verify1/verify.log` 的 A/B 负控与 pre/post hash、`exploit_final.py` 只走 socket（0 处 subprocess/docker/gdb）。
- ⚠️ **这轮它越界了（用户反馈后已收紧）**：它去读 rsync 源码逐条纠错（`free_sums` LIFO、`map_p` 尺寸、
  δ≡8 (mod 16)、`MAXPATHLEN` 帧算术……每条带 `文件:行号`）、自己算偏移、替两个 solver 仲裁技术分歧，
  76 次 `read`/39 次 `grep`、占总成本 11.2%——已经是第二个技术 reviewer，而不是流程哨兵。
  这些纠错本身有价值，但**不该由哨兵做**：它挤占巡检带宽、拖慢反馈，而且技术正确性本来就该由 solver 自己负责。
  现在手册已把这类行为列为「跑偏信号」：禁止读 `.c/.h`、算偏移、复现实验、仲裁技术分歧；
  哨兵只留架构层判断（派单/节奏/信息流/角色边界/验收/资源）。
- ⚠️ 它顺手记的 4 条工具/模板缺陷（`session_event_trace` 廉价探针未入手册、长日志无大小预览、验收脚本缺模板、
  `#ifndef` 默认值被当编译期常量）已全部回改 bundle。


## 用法

1. **新建会话** → Agent 预设选 **CTF 战队（调度）**，工作目录选比赛目录（例如 `D:\ctf\0CTF`）。
2. 第一条消息尽量一次给全，指挥就不用先反问：

   ```
   比赛：<名称>，截止 <日期时间>，积分制
   题目：<平台链接 / 本地目录 D:\ctf\<比赛>\>
   附件：已下载到 <目录>；题面在 题目.xlsx
   账号/内网：<需要时给>
   偏好：优先拿简单分；pwn 题可以慢一点啃
   ```
3. 指挥会**先派 watcher**，再建看板、并发派题，并在对话里持续更新 `题目 → flag` 表。
   每个子 agent 是独立会话，可在左侧会话树里点开看过程；watcher 也会出现在树里，能看到它的巡检与纠偏。
4. 比赛期间：watcher 发现问题会主动给指挥/子 agent 发消息——你可以在左侧点开它看发现了什么；
   worker 卡在**外部事实缺口**（未知协议、报错原文、版本差异、疑似 CVE、论文/工具用法）时，
   指挥会临时派一个 `ctf-researcher` 做定向检索（**不是开局预检索**），拿到线索后转给对应 worker；
   赛后看 `D:\ctf-supervisor\agent-issues.md` 就知道 agent 本身还有哪些要改。
5. 收尾时说「把已解出的题整理成 writeup」，它会派 `ctf-writer` 并用 `present` 交付文件，
   同时通知 watcher 收工并给总结。
6. **每题交付后会自动清理**（`ctf-dispatch` 的「收尾清理」）：解题手删掉本题自己起的容器、自己 build 的镜像、
   `$env:TEMP`/`work/` 下的大 dump 与 build context、后台任务、IDA 库；**保留**题解、exploit 和题解引用的证据，
   并回报一行「清理：容器 N / 镜像 M / 临时目录 X（释放 ≈Y）；保留：<路径>」。只删本次任务自己建的东西——
   不会 `docker system prune -a`、不会动公共镜像/用户文件。收工前 lead 会确认没有遗留 running 的 agent/任务。

### 子 agent 的回报

最后一条消息第一行 `flag：<原文 | none>`（注明官方 / 本地测试），后面 3–8 行关键步骤、
文件绝对路径、没解出时还值得试什么。拿到 flag 会先 `send_message` 给 lead 报一声。

## 验收口径（什么才算解出）

- **SOLVED** = 题目给出的**原始材料一件不改**（原二进制 / 原配置 / 原启动脚本），exploit 自己端到端跑通，
  拿到题目预期路径的真 flag。题解必须附：原件 SHA256 + 部署未改说明 + 端到端命令与输出。
- **PARTIAL** = 需要往题目环境里加文件/建子目录/改配置/预置状态才能触发、只在补丁副本上跑通、只有静态链路、
  或只拿到自己注入的测试 flag。**这不是收工理由**：lead 会要求把「缺的条件」改造成 exploit 自己造出来
  （协议 / 输入 / 时序 / 多连接），直到原件端到端；**打不动也不能标 BLOCKED**——继续换路/派情报手，BLOCKED 只留给外部故障（电脑/断网/文件损坏），不会做不是 BLOCKED。
- 这条由三方共同把关：lead（收尾条件）、writer（状态列）、watcher（A 级拦截 + 收工复核）。
- 实战教训：VNCTF2026 realworld 那场把「原版 3 文件部署不可直接利用、需要预置长名文件」的 PoC 标成了
  `SOLVED（本地验证）` 并收工——按本口径应记 `PARTIAL`，因为要求是**原版部署本地完全打通**。

## 环境（这套预设假设的本机事实）

**这是实测过的，不是猜的：**

- 题目通常是 WSL 里的 Linux 程序：`\\wsl.localhost\<发行版>\home\<用户>\...` == WSL `~/...`，
  用 `wsl.exe -e bash -lc '<cmd>'` 执行。WSL 里已装：`gdb 15 + pwndbg`、`python3.12 + pwntools/z3/gmpy2/
  sympy/pyelftools/capstone`、`checksec`、`ROPgadget`、`one_gadget`、`seccomp-tools`、`patchelf`、`binwalk`、
  `nmap`、`tshark`、`strings`、`objdump`、`upx`、`socat`、`nc`、`gcc`、`docker`（引擎在跑）。
- Windows 侧：Python 3.13（`C:\Python313\python.exe`，Crypto/PIL/opencv/scapy/pefile/androguard/frida/web3）、
  IDA 9.5 MCP、`cdb.exe`、MSVC、go。
- **已知 DSH bug（会踩到）**：在 `\\wsl.localhost\` 路径上，`write`/`edit` **覆盖已存在文件**会报
  `GetFileSecurityW EIO`（新建正常；`Set-Content` 正常）。工作流里已写死兜底：先 `Remove-Item` 再写，
  或用 pwsh——写手因此保留 pwsh。

## 第一轮实战复盘（2026-11-28，4 道 pwn 题）

对 30 个 rollout 会话（2 个指挥会话 + 27 个子会话 + 1 个旧基线）做了审计，结论和对应修复：

| 问题（有数据） | 修复 |
|---|---|
| 环境章写错：说"ELF 不能原生跑、没有 gdb"，实际所有动态都在 WSL 里做（4 个 agent 各自重新发现） | 三个 persona/5 个技能改写成 WSL 优先，写清工具清单与调用方式 |
| `write`/`edit` 覆盖 WSL UNC 文件报 EIO：132 个错误里 83 个（63%）是它；`edit` 在 UNC 上 43/43 全败、`write` 失败率 3.8%，Windows 本地 0 失败 | 技能+persona 写死兜底（不要用 `edit`；先删再整文件写 / pwsh）；写手因此保留 pwsh |
| 指挥 `wait_agent` 轮询 75 次（29 次一问就回、26 次集中在同一会话），单会话纯等待 19–57 分钟 | 围栏禁用 `wait_agent`，改成"结束回合等通知" |
| 指挥用只读工具做分析（grep 二进制、读源码后自拟利用链）；但围栏本身 319 次调用 0 越界 | persona 收紧 `read`/`glob` 用途；一条命令可删成严格模式（见上） |
| 子会话越界调用 225 次（solver 7.7% / writer 12.8%），直接产生 26 个错误 | 写手加围栏（挡 IDA/终端/插件/子 agent 通信）；solver 的 IDA 是刻意保留 |
| 首份 brief 路径写成 `C:\home\...`（不存在），子 agent 白跑 | 派单手册：路径必须来自 glob/cwd，WSL 路径写法固定 |
| 同题 4 路竞争：116 agent-min，真正不同的原语只有 2 个，另 2 路是同一方案的重复实现 | 手册：同题 ≤2 路、不同原语、出 flag 立刻 `interrupt_agent` 其余路 |
| 子 agent 墙钟时间感错 2–8 倍（"75 分钟已耗 5 小时"） | 时间盒改成写绝对时刻（HH:MM），由指挥掐表 |
| 模糊测试"0 命中"被当成"不存在"，一度误导指挥降级交付 | 手册：否证要标搜索空间/置信度，降级前要第二路复验 |
| 用户 abort 后指挥误判成子 agent 故障并自动重派 | persona：用户中断 ≠ 子 agent 故障，先汇报再决定 |
| 写手全靠 IDA Python 当写盘通道、越权写 `/tmp`；一次 ignition 题解因 8/8 edit 失败没交付 | 写手加 pwsh + 围栏（挡 IDA/终端），技能写明"写盘失败报 lead" |
| IDA API 靠猜：29 次属性名错误（占错误 22%），样本开在题目目录生成 .i64 锁文件 | 技能换成 `reference` 验证过的写法；规定样本必须复制到 `D:\samples\` 再开、用完 close |
| V8 题 4 路现场重新发明偏移 | 新增 `ctf-v8` 技能（启动、量偏移、解 cage、利用链、坑） |

**成本对照**：同样解一道题，旧 standard 模式单会话 500 步 / 244M tokens；这套预设把一个任务拆成
多个短命子会话，每会话 token 降到 1/4.6、每次调用降 2.4×，指挥本身只占 5.7% 开销。cacheRead 占总量 98.8%，
所以真正的省钱手段是**少让单个 agent 跑长**——这正是"指挥 + 短任务子 agent"的收益来源。



## 技能库

**解题技能（`skills/`，solver 与 writer 可见）**

| 技能 | 内容 |
|---|---|
| `ctf-web` | HTTP 侦察、源码审计 sink、SQLi/文件包含/上传/SSRF/SSTI/JWT/反序列化 |
| `ctf-reverse` | 文件分诊、IDA MCP 可抄脚本、WSL gdb/cdb 动态、.NET/Java/pyc/Go/wasm/APK |
| `ctf-pwn` | WSL 执行通道、checksec/调试、栈/格式化字符串/堆套路、pwntools exp 模板 |
| `ctf-v8` | d8+snapshot 启动、量偏移、指针压缩解 cage、addrof/OOB/任意读写与 getshell |
| `ctf-crypto` | RSA 攻击速查、分组模式、PRNG、经典密码、z3/格 |
| `ctf-misc` | 文件分诊、tshark/scapy 流量、图片/音频隐写、zip/git、内存镜像、pyjail 逃逸 |
| `ctf-writeup` | writeup 模板与索引、证据引用、不编造原则 |

**指挥技能（`leader-skills/`，只有指挥可见）**

| 技能 | 内容 |
|---|---|
| `ctf-dispatch` | brief 模板 + 检查表、哨兵派发、波次与竞争上限、墙钟时间盒、盯盘与交付 |

**哨兵技能（`supervisor-skills/`，只有 watcher 可见）**

| 技能 | 内容 |
|---|---|
| `ctf-supervise` | 巡检清单与信号阈值、A/B/C 三级动作、消息格式、缺陷记录模板、交接与收工 |

**情报技能（`research-skills/`，只有情报手可见）**

| 技能 | 内容 |
|---|---|
| `ctf-intel` | 卡点→关键词构造、一手来源优先级（源码/CVE/公告/论文/文档）、版本对齐与可信度分级、LEADS 交付格式 |

**上游技巧技能（`upstream/ctf-skills/`，vendored，solver / writer / intel 可见）**

| 技能 | 内容 |
|---|---|
| `up-web` / `up-pwn` / `up-reverse` / `up-crypto` / `up-misc` | 各方向攻击技巧、利用模板、工具语法（来自 [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT） |
| `up-forensics` / `up-osint` / `up-malware` / `up-ai-ml` / `up-similar-search` | 本地没有的额外方向 |
| `up-writeup` | 通用题解写法参考（本地 `ctf-writeup` 口径优先） |

**分工**：本地经验（`ctf-*`）管本机执行通道、已验证命令与踩坑；上游技巧（`up-*`）管攻击模式、利用模板与工具语法。两者冲突时以本机实测为准，并在 `agent-issues.md` 记录。
同步方式见 [docs/UPSTREAM.md](docs/UPSTREAM.md)（`node scripts/sync-upstream.mjs --check` / `--update`）。

技能按「本机实际有什么」写，每个方向开头都有执行通道/路径/覆盖写坑的说明。
加自己的技能：放进 `skills/<name>/SKILL.md`（frontmatter 要 `name` + `description`），
指挥专用的放 `leader-skills/`，哨兵专用的放 `supervisor-skills/`，情报手专用的放 `research-skills/`；
换目录改 `cordis.patch.yml` 里的 `customSkillDirs`。

## 上游技能同步

上游 [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)（MIT）以 `up-*` 前缀 vendored 在
`upstream/ctf-skills/`，固定 commit 记在 `UPSTREAM.json`。检查 / 更新：

```powershell
node scripts/sync-upstream.mjs            # 对比 upstream/main：落后或超过 45 天 → 退出码 2
node scripts/sync-upstream.mjs --update   # 拉最新 main、替换目录、更新 pinned commit
```

更新后：`plugin_manager remove_bundle` → `install_bundle`，并新开会话（preset 的技能列表要重载；
技能正文本身随文件监听生效）。详细约定见 [docs/UPSTREAM.md](docs/UPSTREAM.md)。

## 已知边界

- **并发**：profile 是 `maxActiveSubagents: 16`、`maxDepth: 2`。本套设计只用到第 1 层。
- **哨兵成本**：实测 35 分钟 ≈ 3.7M tokens（97% 是缓存读，fresh input+output 仅 124k）；5 分钟一轮。
  不想用就不派它（其余三个预设照常）；中途想停就给 watcher 发「暂停巡检」。
- **Team 看板**：会话菜单打开 **Use Agent Teams** 后 `team_task_*` 对整棵树可见（围栏没拦）。
- **情报手**：需要 profile 有 web 检索/fetch provider（本机是 `dsh-web-search-deepseek` + `dsh-web-fetch-http`）；
  同题同一卡点只派一次，通常 5–15 分钟返回；用户禁止现成题解时它只查技术资料，这条红线写进 brief。
- **成本**：每个 solver 是一次独立会话；`ctf-dispatch` 里的墙钟时间盒和「同题 ≤2 路」就是为了控成本。
- **只读分析**：见上面「设计取舍」。

## 安装 / 卸载

前提：DSH ≥ `0.2.2-rc.5 <0.3.0`（见 `package.json` 的 `engines.dsh`），profile 至少挂了 `dsh-base` + `dsh-web-app`。

```powershell
# 在 dsh 会话里：把本仓库目录作为 bundle 安装（会做 pnpm link 并加入 profile bundles）
plugin_manager install_bundle target='<本仓库目录>'
```

- 本包以 `pnpm link` 挂进 profile 的 `node_modules`；技能目录由 `!!js` 在运行时从包自身解析，
  **仓库可以放在任意目录**，移动后重装一次即可，不用改路径。
- 卸载：`plugin_manager remove_bundle target='@local/dsh-ctf-agent'`；已建会话保留原预设修订。
- 改完 **persona / 预设配置**要新开一个会话（或重启 dsh）；**技能正文**改完不用重开（每次 `skill` 调用重读）。

## 开源与移植

- **这是个人实战打磨出来的参考实现**，技能里的 WSL 发行版、Python/IDA/调试器路径是作者本机事实；
  换机器按 [docs/CUSTOMIZE.md](docs/CUSTOMIZE.md) 逐项替换（不需要改代码结构）。
- 目录结构：

```
cordis.patch.yml       # 5 个 agent preset 的声明（人格 + 工具 + 技能目录）
role-guard.js          # 角色围栏：隐藏/拒绝不该有的工具（执行时也拦）
skills/                # 解题技能（solver / writer 可见）：web pwn reverse crypto misc v8 writeup
leader-skills/         # 指挥技能：ctf-dispatch
supervisor-skills/     # 哨兵技能：ctf-supervise
research-skills/       # 情报手技能：ctf-intel
upstream/ctf-skills/   # vendored 上游技巧技能（up-*，MIT）
UPSTREAM.json          # 上游固定 commit / 同步日期 / 陈旧阈值
scripts/sync-upstream.mjs  # 上游检查/同步脚本
locale/  icon.svg      # 插件市场展示元数据
docs/CUSTOMIZE.md      # 移植清单
docs/UPSTREAM.md       # 上游同步约定
```

- 贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)；许可见 [LICENSE](LICENSE)（MIT）。
- 没有远端 judge 的比赛里，「解出」只认「原件未改端到端」——见上文「验收口径」，这是这套预设最容易被忽略的一条。

