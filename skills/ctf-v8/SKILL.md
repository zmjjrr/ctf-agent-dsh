---
name: ctf-v8
description: V8/JS 引擎 pwn 手册：d8+snapshot 启动、版本与沙箱判定、DebugPrint/gdb 量偏移、指针压缩解 cage、addrof/OOB/任意读写与 getshell 路线。
whenToUse: 挑战给了 d8 / snapshot_blob.bin / Chrome 或 Node 引擎相关二进制，或题目是 JS 引擎漏洞利用时。
---

> **技巧参考**：攻击模式 / 利用模板 / 工具语法优先加载上游技能 `up-pwn（V8 利用）与 up-reverse`（vendored from [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT，见 `upstream/ctf-skills/`）。
> 本技能只维护**本机执行通道、已验证命令与踩坑**；两者冲突时，以实测为准并回报给 lead。

# V8 方向

V8 题的最大浪费是**每个 agent 从零点重新发明偏移**。做法固定：先把 d8 跑起来，再用现场工具量偏移，别背常量。

## 0. 先跑起来（5 分钟）

```powershell
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && ls -la && ./d8 --version 2>&1 | head -3'
wsl.exe -e bash -lc 'cd ~/pwn-challenges/X/Y && ./d8 --allow-natives-syntax -e "print(%GetOptimizationStatus(function(){}))"'
```
- 常见目录：`d8`（或 `d8.release`）、`snapshot_blob.bin`、`rootfs/`、`pwn`（wrapper 脚本，用 nsjail/chroot 起 d8）。
- 有 `snapshot_blob.bin` 就必须配套：`./d8 --snapshot_blob=snapshot_blob.bin ...`，snapshot 与版本不匹配会直接起不来。
- **本地能跑通 d8 + 能执行 `--allow-natives-syntax` 是前提**；跑不通先报 lead 换环境/工具（附报错），别硬啃，也别标 BLOCKED 收工。
- 版本锚：`./d8 --version`；`strings d8 | grep -m3 -i 'v8 version'`。同版本官方源码/commit 决定哪些已知 bug 可用。
- wrapper 里看 `/flag` 是否被 seccomp/nsjail 限制：`cat pwn`，`strings pwn | grep -i -E 'flag|seccomp|nsjail'`。

## 1. 题型判定

| 现象 | 方向 |
|---|---|
| 给了 patch.diff / commit / 源码 | 审计 diff，找类型混淆、越界、UAF |
| 只有 d8 + snapshot | 已知 CVE/公开 bug 复现，或黑盒 fuzz 出的崩溃 |
| d8 带 `--wasm-*` | JIT/wasm 可写可执行页（RWX）→ 写 shellcode |
| 有 `rootfs/flag` | 本地判定：读文件即可，不必起远程 |
| rootfs 里是 setuid 布局 | 需要逃 seccomp 的 ORW（open/read/write） |

## 2. 量偏移（不要背数字）

V8 内部结构随版本变，**全部现场量**：

```js
// probe.js
let o = {a: 1, b: 2};
%DebugPrint(o);                       // 打印 map/地址/元素
let ab = new ArrayBuffer(0x100);
%DebugPrint(ab);
```
```bash
# WSL 里跑，gdb -nx 避免插件干扰脚本
wsl.exe -e bash -lc 'cd <dir> && gdb -nx -q -batch -ex "b <崩溃/断点地址>" -ex "run --allow-natives-syntax probe.js" -ex "info registers" -ex "x/16gx $rsp" ./d8 2>&1 | tail -40'
```
- **指针压缩（pointer compression，默认开）**：JS 对象里的字段是 32 位偏移，真实地址 = cage base + offset。
  从完整指针反推 cage base：`ptr & ~0xffffffff`（低 32 位清零，对齐 4GB cage）。伪造指针时也按这个规则算。
- 需要看 JIT 代码：`--print-opt-code --trace-turbo`；看字节码：`--print-bytecode`。
- Ignition 帧 / BytecodeArray / feedback vector / code object 的偏移：用 `%DebugPrint` + gdb 在运行时对比，
  或用 `%SystemBreak()` 在目标点断下来读内存。

## 3. 利用链（按拿到什么原语走）

- **addrof / fakeobj**：类型混淆或 `DataView`/`ArrayBuffer` 越界后，构造 read/write 原语。
- **OOB → 任意读写**：改相邻 `ArrayBuffer` 的 `backing_store`（或 Array 的 length/elements），
  再建 `DataView` 读写任意地址；`backing_store` 偏移现场量。
- **RCE**：
  1. wasm 路线：`WebAssembly.Instance` 的 RWX 代码页写 shellcode（先确认 wasm 开着）。
  2. JIT 路线：把 shellcode 写进 JIT code 页，跳过去。
  3. ORW 路线：seccomp 只放 open/read/write 时，用 ROP 或 shellcode 直接读 `/flag`。
- **逃 sandbox**：V8 有独立 sandbox（`--sandbox-testing`）时，光有 arbitrary r/w 还不够，要 `
  MemoryCorruptionApi`/external pointer 表；在 rootfs 里 d8 通常是**没开 sandbox** 的构建，先验证。
- 拿 shell 后立刻 `cat /flag`、`/flag.txt`、`/home/*/flag`、`env` 全试一遍；本地测试值要标注来源。

## 4. 常见坑（都踩过）

- `%DebugPrint` 在 release 构建可能需要 `--allow-natives-syntax`，且输出格式/字段随版本变。
- `snapshot_blob.bin` 必须与 d8 同版本；换 d8 记得换 blob。
- `gdb -nx`（跳过 `~/.gdbinit`/pwndbg）能避免 V8 自带 gdb 脚本被插件覆盖。
- 不要在 d8 里用超长 `print` 调试：会触发优化/GC，改变对象地址，干扰测量。
- seccomp 只杀 `execve/execveat` 时，别硬打 `system("/bin/sh")`，直接 ORW。
- 5 核 / 3GB：V8 编译/fuzz 要限并行（`--single-threaded`、`taskset -c 0-1`）。

## 5. 交付

- exp 存 `exp.js` + 运行脚本 `run.sh`（含 d8 参数与 blob 路径），本地验证命令写进回报。
- flag：本地 rootfs 里读到的测试值必须标注「本地测试」，官方 flag 需要远程服务地址。
