---
name: ctf-pwn
description: Pwn 方向 CTF 手册：本机执行通道（WSL 里的 gdb/pwndbg/pwntools/checksec）、漏洞定位、栈/格式化字符串/堆套路与 exp 模板。
whenToUse: 挑战给了 Linux ELF/Windows PE 二进制，要求 getshell、读 flag 或绕过校验时。
---

> **技巧参考**：攻击模式 / 利用模板 / 工具语法优先加载上游技能 `up-pwn`（vendored from [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT，见 `upstream/ctf-skills/`）。
> 本技能只维护**本机执行通道、已验证命令与踩坑**；两者冲突时，以实测为准并回报给 lead。

# Pwn 方向

## 0. 执行环境（先看这一节，能省半小时）

- **Linux ELF：在 WSL 里跑**，不要在 Windows 侧纠结"ELF 不能原生运行"。WSL（Ubuntu 24.04）里已装好：
  `gdb 15 + pwndbg`、`python3.12 + pwntools`、`checksec`、`ROPgadget`、`one_gadget`、`seccomp-tools`、
  `patchelf`、`nc`、`socat`、`gcc`、`objdump`、`readelf`、`strings`、`upx`、`docker`（引擎在跑）。
- **Windows PE：本机直接跑**，`cdb.exe` 调试（`C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\`）。
- 路径：`\\wsl.localhost\<发行版>\home\<用户>\x` == WSL 里的 `~/x`。给 `wsl.exe` 的命令里用 POSIX 路径。
- **引号**：pwsh → `wsl.exe -e bash -lc` 会先被 PowerShell 吃掉 `$`、嵌套引号、管道。带这些的命令一律写成
  `.py` / `.sh` / `.gdb` 文件，再 `wsl.exe -e python3 /abs/x.py`、`wsl.exe -e bash /abs/x.sh`。
- **`write`/`edit` 覆盖 WSL UNC 上已存在文件会报 `GetFileSecurityW EIO`**：先 `Remove-Item` 再写，或 pwsh `Set-Content`。

```powershell
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && checksec ./pwn'
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && python3 exp.py'
```

## 1. 侦察与本地复现

```bash
# 保护
checksec ./pwn
python3 -c "from pwn import ELF; e=ELF('./pwn'); print(e.checksec())"
# 架构/依赖/版本
file pwn; readelf -h pwn | head -5; ldd ./pwn; strings -a libc.so.6 | grep 'GNU C Library'
# seccomp 用哪些 syscall
seccomp-tools dump ./pwn
# 换 libc 复现（题目自带 libc 时）
patchelf --set-interpreter ./ld-linux-x86-64.so.2 --set-rpath . ./pwn
# 找 one_gadget
one_gadget ./libc.so.6
```
- 没装 `checksec` 也不影响：`from pwn import ELF; ELF('./pwn').checksec()` 一样出 RELRO/Canary/NX/PIE。
- 本地必须能复现再打远程：`python3 -c "from pwn import *; p=process('./pwn'); print(p.recv())"`。

## 2. 调试（WSL gdb + pwndbg）

- 交互：`wsl.exe -e bash -lc 'cd <dir> && gdb -q ./pwn'`——但终端是 pwsh 的，交互体验差；**优先写脚本**：
```bash
# dbg.gdb
set pagination off
b *0x401234
run < /tmp/inp
info registers
x/32gx $rsp-0x40
```
```powershell
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && gdb -q -x dbg.gdb ./pwn 2>&1 | tail -60'
```
- 崩溃信息：`ulimit -c unlimited` + `coredumpctl`（或直接看 gdb 的 `bt`/`$rip`）。
- 用 pwndbg 的 `cyclic`/`telescope`/`vis_heap_chunks` 代替手算；`pwn cyclic -l <崩溃值>` 求偏移。
- **样本与 IDA**：静态分析用 IDA MCP 时先复制到 `D:\samples\` 再 `open_database`，别在题目目录开
  （会生成 .i64/id0 锁文件，别人 grep 会失败）；用完 `close_database`。

## 3. 定位漏洞（IDA + 源码）

1. 输入点：`read`/`gets`/`scanf("%s")`/`strcpy`/`memcpy` 长度是否可控 → 栈溢出。
2. `printf(buf)` → 格式化字符串；`%p` 泄栈，`%n` 写任意地址。
3. `malloc`/`free` 配对、size 可控、free 后未清指针 → 堆溢出 / UAF / double free / off-by-one。
4. 菜单题先画结构体：每项存什么、下标检查是否带符号、free 后是否清空。
5. 快速胜利：二进制里有 `system("/bin/sh")`（ret2text）、有 `win`/`get_flag` 函数（直接返回）、
   `win` 函数只差一个条件（构造参数或改 GOT）。
6. 保护读法：`ET_EXEC`=无 PIE；`BIND_NOW`/Full RELRO=不能改 GOT；有 `__stack_chk_fail`=有 Canary。

## 4. 栈溢出模板（pwntools）

```python
# exp.py —— wsl.exe -e python3 exp.py
from pwn import *
context.binary = elf = ELF('./pwn')
context.log_level = 'debug'

if args.REMOTE:
    io = remote('1.2.3.4', 31337)
else:
    io = process('./pwn')

# 偏移：本地 `pwn cyclic 200` → 崩溃值 → `pwn cyclic -l <值>`
payload  = b'A' * 0x88
payload += p64(0x401234)          # ret2win / pop rdi; ret
io.sendline(payload)
io.interactive()
```
- 没有 `/bin/sh`：`pop rdi; ret` + `puts@plt` + `puts@got` 泄 libc → 返回 `main` 二次利用。
- libc 版本：`puts` 泄露低 12 位匹配 libc-database/libc.rip；`libc_base = leak - libc.symbols['puts']`。
- 无 `pop rdi`：`__libc_csu_init` 的 ret2csu；`ROP(elf)` 可自动找链。
- 栈对齐：调用 `system` 前 `ret` 一次补 16 字节对齐。

## 5. 格式化字符串

- 泄栈：`%1$p %2$p ...`，找 `0x41414141` 或输入位置的下标。
- 泄任意地址：地址放 payload 尾部，`%<n>$s`。
- 写：`%<value>c%<idx>$n`（4 字节）/ `%hn`（2 字节）；无 Full RELRO 时写 GOT（`printf@got`→`system`）。
- 大数慢：`%hn` 分片写，地址升序排。

## 6. 堆（glibc）

- 先确认版本：`strings -a libc.so.6 | grep 'GNU C Library'`；2.27 无 safe-linking，2.32+ 有。
- 套路：tcache 投毒（同 size free 两次 → 改 fd → 分配到目标）、fastbin dup、UAF 改函数指针、
  `_IO_FILE`/FSOP（`exit` 触发，2.34+ 用 `house of apple`）、unsorted bin 泄 `main_arena`。
- 菜单题先画对象结构（size/content 指针/引用计数），再想"读哪里、写哪里、什么时候触发"。
- `/proc/self/maps`、`environ`、`__free_hook`/`__malloc_hook`（2.34 已移除）看版本用。

## 7. Windows PE pwn（本机能跑）

- `pefile` 看 `DllCharacteristics`（ASLR/DEP/CFG），`cdb -o -c "g .\pwn.exe"` 崩溃看 `rsp/rip`。
- 栈溢出 offset 用 `pwn cyclic` + cdb；DEP 开 → ROP 调 `VirtualProtect` 改页属性再跳 shellcode；
  本机有 `nasm` 写 shellcode、MSVC 写 loader。

## 8. WSL / 容器调试硬事实（换环境前先看，省 10–20 分钟）

在 WSL 里用 Docker 容器调题目时，下面四件事会连续挡住你（实战连踩）：

1. **`core_pattern` 是管道**：WSL 的 `/proc/sys/kernel/core_pattern` 形如 `|/wsl-capture-crash …`，
   即使 `ulimit -c unlimited`，容器里也**不会落 core 文件**。要 core 只能在**宿主**上
   `sudo sh -c 'echo /tmp/core.%p > /proc/sys/kernel/core_pattern'`（需要用户操作）；
   否则改用 gdb 直接起目标 / 自建 hook，别反复试 `ulimit -c`。
2. **`ptrace_scope=1`**：WSL 内核默认 `kernel.yama.ptrace_scope=1`，容器内 root 也 attach 不上非子进程
   （`Could not attach … ptrace: Operation not permitted`）。替代：让目标进程当调试器的**子进程**
   （`gdb --args ./binary` 直接跑），或把 daemon 改成单进程副本再调。
3. **老镜像的 gdb 别用**：`ubuntu:18.04` 自带 gdb 8.1，`set follow-fork-mode child` 命中后常报
   `Cannot remove breakpoints because program is no longer writable` → 换 gdb 12+/pwndbg（源码编译），
   或改「int3 补丁 + 抓 core/自建 hook」，或把 daemon 跑成非 fork 模式。
4. **版本必须由二进制自证**：`ldd ./binary` 看缺哪个 so（例：`libcrypto.so.1.1` → 必须 18.04 容器）；
   版本从 `.comment` / DWARF `DW_AT_comp_dir` / strings 取。**别拿宿主同名的 `rsync --version` 当目标版本**
   （宿主常常是另一个版本，实测因此白干过一轮）。

## 9. 纪律

- 只打 brief 授权的目标；控制连接数/速率，别打挂服务。
- 每次失败记一条：`假设 → 实际响应`；三个方向都不通就报 lead 换路（附已排除项）——**BLOCKED 只用于外部故障，不许拿"不会"当结论**。
- exp 存 `exp.py`（本地/远程都能跑的写法），flag 原文进回报；本地测试 flag 要注明来源。
