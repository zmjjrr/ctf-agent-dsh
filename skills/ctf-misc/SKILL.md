---
name: ctf-misc
description: Misc/Forensics 方向手册：文件分诊、pcap/流量、图片/音频隐写、压缩包与 git 恢复、内存镜像、pyjail/沙箱逃逸、OSINT 与区块链。
whenToUse: 题目不是明确的 web/pwn/rev/crypto，或给的是流量包、图片、音频、内存镜像、压缩包、jail、密文块时。
---

> **技巧参考**：攻击模式 / 利用模板 / 工具语法优先加载上游技能 `up-misc`（vendored from [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT，见 `upstream/ctf-skills/`）。
> 本技能只维护**本机执行通道、已验证命令与踩坑**；两者冲突时，以实测为准并回报给 lead。

# Misc / Forensics 方向

## 0. 三分钟分诊表

```powershell
& 'C:\Python313\python.exe' -c "from pathlib import Path; p=Path(r'C:\path\file'); b=p.read_bytes(); print(len(b), b[:16].hex())"
```
| 看到 | 是什么 | 第一动作 |
|---|---|---|
| `504b0304` | zip/jar/docx/apk | 解包看结构（`tar -xf` 能解 zip） |
| `1f8b` / `425a68` / `fd377a585a00` | gzip/bz2/xz | `tar` 或 python 解 |
| `89504e47` `ffd8ff` `47494638` | png/jpg/gif | 图像分析（§2） |
| `52494646...57415645` | wav | 音频分析（§3） |
| `d4c3b2a1` `0a0d0d0a` | pcap/pcapng | 流量（§1） |
| `7f454c46` / `4d5a` | 二进制 | 转 reverse/pwn 技能 |
| 全可打印 + 无头 | 编码/古典密码 | 转 crypto 技能 |
| 自定义/乱码 | 先找文件头尾、隐藏分区、加密容器 | 用 Python 扫已知 magic |

通用第一步：**看文件尾有没有追加数据**（zip/图片后面常塞东西）。
```python
b = open(r'C:\ctf\file','rb').read(); print(b[-64:])          # 尾部
print(b.find(b'PK\x03\x04'), b.find(b'flag'), b.count(b'flag'))
```

## 0.1 工具在哪一侧（别找不存在的命令）

- **WSL（Linux 分析主力）**：`wsl.exe -e bash -lc '<命令>'` 里有 `tshark`、`tcpdump`、`binwalk`、`steghide`、
  `strings`、`file`、`upx`、`nmap`、`nc`、`socat`、`gcc`、`docker`。pcap 用 tshark 过滤比 scapy 快得多。
- **Windows 3.13 Python**：`C:\Python313\python.exe` 有 `scapy`、`PIL`、`cv2`、`numpy`、`matplotlib`、
  `fitz`(PyMuPDF)、`androguard`。`read_image` 工具可直接看图片。
- 路径：`\\wsl.localhost\<发行版>\home\<用户>\x` == WSL `~/x`；UNC 上**覆盖**已有文件会
  `GetFileSecurityW EIO`（先 `Remove-Item` 再写，或 pwsh `Set-Content`）。
- 带 `$`/管道/heredoc 的命令写成 `.sh` 再 `wsl.exe -e bash /abs/x.sh`，否则会被 PowerShell 先展开。
- 缺的工具用 `uv run --python 3.13 --with <pkg> python x.py`（Windows）或 `python3 -m pip install`（WSL，需要时先问）。

## 1. 流量分析（scapy 已装，不用 tshark）

```python
from scapy.all import rdpcap, IP, TCP, UDP, Raw
pkts = rdpcap(r'C:\ctf\a.pcap')
print(len(pkts))
for p in pkts[:20]: print(p.summary())
```
- **tshark（WSL，大包首选）**：`wsl.exe -e bash -lc 'tshark -r a.pcap -Y "http.request" -T fields -e http.host -e http.request.uri | head'`；
  `-Y "dns"`、`-z follow,tcp,ascii,0` 跟流、`--export-objects http,out` 导对象。
- **HTTP**：`for p in pkts: if p.haslayer(Raw) and b'HTTP' in bytes(p[Raw].load): print(p[IP].src, bytes(p[Raw].load)[:200])`
- **TCP 重组**：按 `(src,sport,dst,dport)` 分组按 `seq` 排序拼 `payload`。
- **DNS 隧道**：抓 `DNSQR.qname`，把标签拼起来（hex/base32 → 文件）。
- **ICMP 隐写**：`bytes(p[ICMP].payload)` 取数据段前 N 字节。
- **USB HID 键盘**：解析 `USBHID`（需要 `usbhid` 层，scapy 有 `scapy.layers.usb`），
  左Shift 位 + keycode 表 → 还原按键（脚本 30 行，先找 `1.11.1` 之类的设备地址）。
- **FTP/SMTP**：同样找 `USER/PASS/MAIL FROM`。
- 有密码的 pcap（802.11 WPA）→ WSL 里没有 aircrack：报 lead 换工具/换环境（工具缺失不是解题能力问题），**别标 BLOCKED 收工**。
- 先看协议分布：`from collections import Counter; print(Counter(p.summary().split()[1] for p in pkts).most_common(10))`

## 2. 图片隐写（Windows 3.13 有 PIL/opencv；WSL 有 binwalk/strings/steghide）

顺序：元数据 → 追加数据 → LSB → 图层/通道 → 格式异常。
```powershell
wsl.exe -e bash -lc 'binwalk -e a.png 2>/dev/null; strings -a a.png | grep -E "flag|PK" | head'
wsl.exe -e bash -lc 'steghide info a.jpg'            # 有口令时试 steghide extract -sf a.jpg
```
```python
from PIL import Image
im = Image.open(r'C:\ctf\a.png')
print(im.size, im.mode, im.info, getattr(im, 'text', None))     # 元数据/文本块
print(im.getexif())                                              # EXIF
# LSB：逐通道最低位拼字节
pix = list(im.convert('RGB').getdata())
bits = ''.join(str(p[i] & 1) for p in pix for i in range(3))
print(bytes(int(bits[i:i+8], 2) for i in range(0, len(bits) - 7, 8))[:80])
```
- PNG 特殊块：`tEXt/iTXt/zTXt`、`pHYs`、IDAT 尾部；用 Python 扫 `b'tEXt'`。
- 调色板/通道：`im.split()` 分别看 R/G/B/A，或 `im.getchannel('A')` 看 alpha 平面。
- 盲水印：`cv2` 做差值（两张图相减、`cv2.absdiff`）。
- 二维码/条码：`cv2.QRCodeDetector().detectAndDecode(img)`（opencv 已装）。
- GIF 多帧：逐帧存出来看差异（`im.seek(i)`），帧数可能是密码。
- JPEG：尾部追加 zip；`DCT` 系数隐写（少见，先做常规）。

## 3. 音频

```python
import numpy as np, matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from scipy.io import wavfile   # 没有 scipy 就用 wave 模块
sr, x = wavfile.read(r'C:\ctf\a.wav')
plt.specgram(x if x.ndim == 1 else x[:, 0], Fs=sr); plt.savefig('spec.png', dpi=120)
```
- 看频谱图 → 常见「图上写字」「DTMF 拨号」「摩斯」「SSTV」。
- 用 `read_image` 看生成的 `spec.png`（图像能力可用）。
- 反相：`(x[0::2] - x[1::2])`；左右声道相减藏数据；LSB 直接拼。
- 需要 scipy/librosa/soundfile 时用 uv 临时装。

## 4. 压缩包 / 容器

- 真加密（zipcrypto/AES）没密码：先试 `字典`（题目名、`password`、`flag`、`123456`）和**已知明文攻击**
  （有同版本文件的 CRC 相同 → `bkcrack`，需 Linux/编译，可 `uv run --with` 无解，报告 lead）。
- 伪加密：只改过头里的 flag 位 → 手工修 zip 头（`flag & 0xFFFB`）。
- 嵌套：解一层看一层（`tar -tf` / python `zipfile`）。文件名编码乱码用 `zipfile` 的 `cp437` 重解。
- `7z/rar` 两边都没有 CLI：`uv run --with py7zr python -c ...` 解 7z；rar 用 `uv run --with rarfile`（依赖 unrar，通常没有）。
- docx/xlsx/pptx 就是 zip：解出 `word/document.xml` 等直接 `grep` 文本。
- PDF：`pymupdf`（Windows 3.13 已装）`import fitz; doc=fitz.open(p); print(doc.metadata); print(doc[0].get_text())`。
- WSL 有 `binwalk -e`、`file`、`strings`，未知容器先用它们看结构。

## 5. Git / 源码泄露恢复

```powershell
git -C .\leak fsck --lost-found --unreachable      # 悬空对象
git -C .\leak log --all --oneline
git -C .\leak show <blob>                          # 直接看对象
```
- 有 `.git/` 但工作区空 → `git checkout -- .`；只给了 `.git` 目录就 `git log` 逐个 `cat-file`。
- 网站泄露：`/.git/HEAD`、`/.svn/entries`、`/.DS_Store`（用 python 解析目录列表）。

## 6. 内存镜像

- `volatility3` 两边都没装：Windows 用 `uv run --with volatility3 vol -f mem.raw windows.info`，
  或 WSL `python3 -m pip install volatility3`（首次要下符号包，网络先确认）。
- 常见目标：`windows.pslist`、`cmdline`、`filescan | findstr flag`、`hashdump`、`clipboard`。
- 简单题直接用 Python 扫字符串找 flag（`b'flag{' in data` 附近 200 字节）。


## 7. Jail / 沙箱逃逸（本质是读代码找遗漏的过滤）

- **Python jail**：先 `help()`/`__builtins__` 看过滤；常见逃逸：
  `().__class__.__base__.__subclasses__()`、`getattr(__builtins__,'__import__')('os').system('sh')`、
  `__import__('os').popen('cat /flag').read()`、`` `` 反引号、`breakpoint()`（3.7+ 直接进 pdb）。
  字符被过滤就用 `chr()`、`getattr`、`''.join`、`\x` 转义、`__builtins__['eval']`。
- **bash jail**：`$0`、`${PATH:0:1}`、`/???/??t /???/????`、`$(<flag)`、`ls | xargs cat`、`base64` 管道。
- **vim/less 等编辑器 jail**：`:!sh`、`!sh`。
- 判题脚本给你执行权但禁了敏感名 → 看它到底过滤了什么（读源码），找没过滤的等价物。

## 8. 其他高频

- **OSINT**：图片反查（先 `web_search` 描述特征）、航班/酒店/照片定位（阴影、路牌、语言）、Whois/DNS、GitHub 提交历史。
- **区块链**：`web3` 已装。读合约 storage/logs、拿私钥签交易、找未验证合约的源码（`eth_getCode` 反汇编）。
- **esolang/沙箱**：Brainfuck（`uv run --with` 无必要，手写 15 行解释器）、Whitespace、Malbolge（找在线）、
  C 语言 UB/未定义行为题 → 直接编译试（MSVC 有）。
- **协议题**：给二进制协议/自定义传输 → 用 Python socket 重放 + 观察。
- **二维码/条码/条形码**：opencv 已覆盖；损坏图片先修复再解。
- **Office 宏**：解 zip 读 `vbaProject.bin`，找 `Auto_Open`/`Shell`。
- **APK**：`androguard`（已装）读 manifest/字符串/方法。
- **固件**：先 `tar`/python 解包，再 `strings`，找 `flag` 或初始化脚本。

## 9. 纪律

- 先做**最便宜的检查**（尾字节、元数据、strings、文件头），再上复杂手段。
- 每个发现都记进 `notes.md`：拿到什么、在哪、下一步。
- 生成中间文件统一放 `ctf\<slug>\`，别污染工作区根目录。
