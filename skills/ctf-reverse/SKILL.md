---
name: ctf-reverse
description: Reverse 方向 CTF 手册：文件分诊、IDA Pro 9.5 idalib 的可抄脚本、WSL/cdb 动态调试、.NET/Java/pyc/Go/wasm/Android 变体。
whenToUse: 挑战给的是可执行文件/固件/字节码/算法黑盒，要求还原逻辑或输入验证时。
---

> **技巧参考**：攻击模式 / 利用模板 / 工具语法优先加载上游技能 `up-reverse`（vendored from [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT，见 `upstream/ctf-skills/`）。
> 本技能只维护**本机执行通道、已验证命令与踩坑**；两者冲突时，以实测为准并回报给 lead。

# Reverse 方向

## 0. 三分钟分诊（先认文件，再选工具）

```powershell
& 'C:\Python313\python.exe' -c "from pathlib import Path; b=Path(r'C:\path\chall').read_bytes(); print(len(b), b[:16].hex())"
```
| 特征 | 类型 | 走哪条路 |
|---|---|---|
| `4d5a` | PE (Windows) | IDA + 本机直接跑 + `cdb.exe` |
| `7f454c46` | ELF | IDA 静态；动态用 **WSL gdb**（见 §2） |
| `cafebabe` / `504b0304` | Java class / jar | `jawa`（已装）或 IDA |
| `1f8b` / `504b` + `py` | 压缩 / pyc | 解包后看 pyc magic |
| `0061736d` | wasm | 读导出表，或 node 跑 |
| `dex\n` / APK | Android | `androguard`（Windows 3.13 已装） |
| 高熵、区段名怪 | 加壳/加密 | 先脱壳（UPX: `upx -d` 在 WSL） |

- 有 PE/ELF 头就看保护：`pefile` / `pyelftools`（Windows 3.13 都装了），或 WSL `checksec`。
  导入表里 `IsDebuggerPresent`/`ptrace`/`VirtualProtect` 是反调试/自解密信号。
- 字符串先行：IDA 的 `db.strings`，或 WSL `strings -a ./chall | head -100`。
- 是 `flag{` 比对程序？Windows PE 先直接跑；Linux ELF 进 WSL 跑。
- **源码里的 `#ifndef X / #define 1024` 不是编译期真值**：先确认系统头/构建宏有没有定义它
  （例：某题 `rsync.h` 默认 `MAXPATHLEN=1024`，但 `sys/param.h` 已给 4096）。拿不准就用二进制证据裁决：
  函数帧大小（`sub $0x2128` 这类立即数）、常量引用、或实测边界（发送超限值看报错里的 bufsize-1）。

## 1. IDA MCP 工作流（静态分析主力）

6 个工具：`open_database(path)` → `reference(query)` → `execute_python(code)` →（改了就 `save_database`）→ `close_database`。

规则：
- **先把样本复制到 `D:\samples\<名字>` 再 open，绝不在题目目录里开**——IDA 会在样本旁生成
  `.i64`/`id0`/`.nam` 锁文件，别的 agent 在题目目录 `grep` 会 `os error 32`。用完 `close_database`。
- **写 `execute_python` 前先 `reference` 查 API**，报错会提示 `Did you mean ...`。别凭印象写属性名
  （实测常错：`db.functions()`、`s.value`、`db.disasm`、`Functions.get`）。
- 第一次 open 要等自动分析（大样本几分钟）；`timeout` 只管代码执行。

已验证的写法（直接抄）：

```python
# 函数清单 + 找函数
funcs = list(db.functions.get_all())
print(len(funcs))
for f in funcs[:30]:
    print(hex(f.start_ea), db.functions.get_name(f))

main = db.functions.get_by_name('main') or db.functions.get_at(0x401000)
print(db.functions.get_signature(main))
print('\n'.join(db.functions.get_pseudocode(main).to_text()))
```
```python
# 按地址反编译 / 反汇编范围 / 调用关系
print(db.pseudocode.get_text(0x401000))
for insn in db.instructions.get_between(0x401000, 0x401200):
    print(hex(insn.ea), db.instructions.get_disassembly(insn))
print([db.functions.get_name(f) for f in db.functions.get_callers(main)])
print([db.functions.get_name(f) for f in db.functions.get_callees(main)])
```
```python
# 字符串（StringItem 有 .address / .contents(bytes) / .length / .type）
for s in db.strings.get_all():
    text = s.contents.decode('utf-8', 'replace')
    if 'flag' in text or len(text) > 20:
        print(hex(s.address), repr(text[:80]))
```
- xref：`reference("xrefs")` 查 `db.xrefs` 的方法名（`calls_to_ea`/`jumps_to_ea` 等），不要猜。

## 2. 动态调试

**Linux ELF → WSL**（`\\wsl.localhost\<发行版>\home\<用户>\x` == `~/x`）：
```powershell
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && gdb -q -batch -ex "b *0x401000" -ex "run < inp" -ex "info registers" -ex "bt" ./chall'
```
- WSL 里有 gdb 15 + pwndbg；交互调试体验差，**用 `-batch -ex` 或 `.gdb` 脚本**。
- 引号/`$` 会被 PowerShell 先展开：写 `.gdb` 文件，`gdb -q -x dbg.gdb ./chall`。
- 反调试（ptrace/`IsDebuggerPresent`）：优先 patch 掉判断或纯静态读算法，逆 80% 不需要跑起来。

**Windows PE → 本机 cdb**：
```powershell
& 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe' -o -c '.symfix; g' .\chall.exe
```
`bp <地址>`、`g`、`r`、`dq <addr>`、`u <addr> L20`、`.dump /ma C:\ctf\dump.bin`。需要编译辅助程序用 MSVC
（`vcvars64.bat` + `cl`）。

**Linux 题在 WSL 容器里调**（`core_pattern` 是管道、`ptrace_scope=1`、老镜像 gdb 8.1 的 follow-fork 失效、
版本自证）→ 见 `ctf-pwn` §8，那四条同样适用于 reverse 的动态调试。

**PE 在 WSL UNC 工作区时的三条硬规则**（实战踩了 ~10 分钟）：
1. **先复制到本地盘**：`Copy-Item '\\wsl.localhost\...\chall.exe' 'D:\samples\'`——UNC 上调试器
   的 `writemem`/dump 会报 `Range error`、`Win32 error 0n29`；IDA 也不要在 UNC 上开数据库。
2. **ASLR（DYNAMICBASE）会让绝对地址断点每轮落空**：改用「模块基址 + 偏移」——`lm` 看模块基址，
   `bp <base>+0x1A5A`；或做一份固定基址副本（改 `DllCharacteristics` 清 0x40 位，通常只有 1 字节差异，
   例：`0x8160 → 0x8120`，用 `cmp -l` 确认只有 offset 0x156 变了）。
   **固定基址副本只用于抓运行期快照/断点，最终 flag 验证必须用原始未修改文件**，并在题解里写明两者差异。
3. **`.writemem` 报 `Range error`** 基本是长度取错（寄存器值/字节数）；先 `? <length>` 确认再写。

调试脚本与日志按文件留存（`dbg_trace4.txt`、`trace4.log` 这类），题解的证据节要引用它们（含断点地址与文件大小）。

## 3. 常见题型套路

- **输入校验**：找 `strcmp`/`memcmp`/逐字符比较 → 逆变换。自写校验常配 XOR/加减/编码表，读常量数组用 Python 逆。
- **VM 保护**：`opcode` 数组 + `switch` 分发 = 自定义 VM。dump opcode 表，写 Python 解释器跑。
- **控制流平坦化**：找状态变量与分发器，按块编号还原顺序。
- **加壳/自解密**：找 `mprotect`/`VirtualProtect` + 写循环；Windows 用 cdb `.dump /ma` 拿解密后内存。
- **.NET**：`dnfile`（`uv run --with dnfile`）或 ILSpy 类工具；IDA 对 CIL 支持一般。
- **Java**：`jawa`（已装）解析常量池；jar 用 `tar -tf`（能读 zip）；本机只有 JRE，没 `javap`。
- **Python 字节码**：pyc magic 对版本；新版只有 `dis` 手读，旧版（≤3.8）可用 `uncompyle6`。
- **Go/Rust**：先按字符串和 `main.` 前缀定位；Rust 看 `core::fmt` 附近。
- **wasm**：读导出函数与段，必要时 node 里跑。
- **APK**：`androguard` 看 manifest/字符串/方法。

## 4. 爆破与约束求解

- 逐字符 + 早退的校验：计时/输出长度差分就能定位字符。
- `angr`（WSL `python3 -m pip install angr` 或 Windows `uv run --with angr`）：
```python
import angr
p = angr.Project('./chall', auto_load_libs=False)
sm = p.factory.simulation_manager(p.factory.entry_state())
sm.explore(find=lambda st: b'Correct' in st.posix.dumps(1), avoid=lambda st: b'Wrong' in st.posix.dumps(1))
print(sm.found[0].posix.dumps(0))
```
- 注册机类：翻成 Python 直接生成输入，别手算。

## 5. 交付

还原出的算法/注册机放 `solve.py`（能直接跑），flag 原文进回报。改过 IDA 数据库（改名/注释/类型）
就 `save_database` 再 `close_database`；纯读也要 close。
