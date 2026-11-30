---
name: ctf-crypto
description: Crypto 方向 CTF 手册：RSA 各类攻击、分组密码模式利用、流密码与 PRNG、经典密码、z3/格攻击与可直接跑的解密模板。
whenToUse: 挑战给了数学参数（n/e/c、密钥流、密文段）、加密脚本或提示是编码/古典密码时。
---

> **技巧参考**：攻击模式 / 利用模板 / 工具语法优先加载上游技能 `up-crypto`（vendored from [ljagiello/ctf-skills](https://github.com/ljagiello/ctf-skills)，MIT，见 `upstream/ctf-skills/`）。
> 本技能只维护**本机执行通道、已验证命令与踩坑**；两者冲突时，以实测为准并回报给 lead。

# Crypto 方向

**WSL 的 python3.12 已经装好 `pwn`(pwntools)、`z3`、`gmpy2`、`sympy`、`Crypto`、`pyelftools`**，
直接 `wsl.exe -e python3 solve.py` 就能跑，不用装包（`\\wsl.localhost\<发行版>\home\<用户>\x` == `~/x`）。
Windows 侧 `C:\Python313\python.exe` 有 `Crypto`、`sympy`、`numpy`，缺的用
`& "$env:APPDATA\Python\Python313\Scripts\uv.exe" run --python 3.13 --with gmpy2,z3-solver python solve.py`。
两边都**没有** sage；格攻击用 `fpylll`（`--with fpylll` 或 WSL `pip install fpylll`）。
大整数暴力/爆破优先放 WSL（5 核），写完脚本再用 `wsl.exe -e python3` 跑。

## 0. 先做三件事

1. 把题目给的脚本**逐行读完**：它怎么生成密钥、怎么加密、哪个参数泄露/太小/复用。
2. 把参数落成 Python 变量，先算 `n` 的位数、`e` 的大小、`gcd`、是否是素数、有没有平方关系。
3. 能直接解就别暴力：密码题 90% 是「参数有缺陷」，不是「算法强」。

```python
from Crypto.Util.number import *
from math import gcd, isqrt
n, e, c = 0, 65537, 0
print(n.bit_length(), e.bit_length())
print('e==3?', e <= 5)
print('n square?', isqrt(n) ** 2 == n)
```

## 1. RSA 攻击速查

| 条件 | 攻击 | 做法 |
|---|---|---|
| `e=3`，`m^3 < n` | 小指数直接开方 | `long_to_bytes(iroot(c, 3)[0])` |
| `e=3`，同一 `m` 发给多人 | Hastad 广播 | CRT 合并 `c` 后开 e 次方 |
| 同一 `n`，两个互素的 `e1,e2` | 共模攻击 | `egcd(e1,e2)` → `c1^a * c2^b mod n` |
| `n1,n2` 共享素数 | GCD 分解 | `gcd(n1, n2)` 得 `p` |
| `d` 很小 | Wiener | 连分数逼近 `e/n` |
| `p,q` 很近 | Fermat | `a=isqrt(n)`, 递增直到 `a^2-n` 是平方 |
| 已知 `dp`/`dq`/`phi` | 直接算 | `d = pow(e, -1, phi)` |
| 有多组 `(n,c)` 且 `n` 小 | 分解 | `sympy.factorint` / `yafu` 思路（先试 `n < 2^256`） |
| `n` 是 `p^2` 或 `p*q` 且 `p=q` | 开方 | `isqrt` |
| 给了 `n` 和 `hint`（如 `p^2+q^2`） | 解方程 | 联立 `p+q`、`p*q` 用 sympy `solve` |

```python
# 共模攻击
from Crypto.Util.number import long_to_bytes
g, a, b = egcd(e1, e2)                      # a*e1 + b*e2 = 1
m = pow(c1, a, n) * pow(c2, b, n) % n
print(long_to_bytes(m))
```
```python
# Wiener（e 很大、d 很小）
from Crypto.Util.number import continued_fraction, convergents
for k, d in convergents(e, n):
    if k == 0: continue
    phi = (e * d - 1) // k
    s = n - phi + 1                       # p+q
    disc = s * s - 4 * n
    if disc >= 0 and isqrt(disc) ** 2 == disc:
        p = (s + isqrt(disc)) // 2
        print('d =', d, 'p =', p)
```

## 2. 分组密码（AES/DES）

- **ECB**：相同明文块 → 相同密文块。用「块重排/逐字节爆破」还原：把 `prefix + 你的猜测` 对齐到块边界。
- **CBC**：翻转前一块的第 i 字节 → 改变下一块第 i 字节（不知道明文也能改）；**padding oracle**：
  逐个字节爆破 pad 值（错误/正确响应不同即可）。
- **CTR/OFB**：异或流，已知明文位置直接恢复密钥流，再加密任意同长度明文。
- **CBC IV 可控**：改 IV 控制第一块明文 = 伪造身份。
- **结构题**：题目把 flag 拼在明文里做 CBC，要求找回 → 看能否控制前面块（如 username），用 bit-flip 把 `admin` 改出来。

```python
# CBC padding oracle 骨架（改 URL/判定即可）
import requests
def oracle(ct):
    r = requests.get('http://host/decrypt', params={'ct': ct.hex()})
    return 'padding' not in r.text
def decrypt_block(prev, block):
    out = bytearray(16)
    for i in range(1, 17):
        for guess in range(256):
            forged = bytearray(16)
            forged[16 - i] = guess
            for j in range(16 - i + 1, 16): forged[j] = out[j] ^ i ^ 0   # 已恢复字节
            if oracle(bytes(forged) + block): out[16 - i] = guess ^ i; break
    return bytes(out)
```

## 3. 流密码 / PRNG

- **LCG**：已知连续输出 → `a = (s2-s1)*inv(s1-s0) mod m`；不给 `m` 就用连续差值的 gcd。
- **MT19937**：泄露 624 个 32 位输出 → `randcrack`（uv 装）或手写 untemper；
  只泄露部分位（如 `rand()%128`）→ 用 z3 或 `mt19937predictor`。
- **XOR 流**：`key = ct ^ known_plain`；重复 key（短）→ 用 `crib-dragging` 或按列频率分析。
- **random.seed(time)**：seed 是时间戳时爆破秒数（本机 time 基准用 UTC/本地差要试两遍）。

## 4. 经典密码 / 编码

- 先跑一遍识别：`base64/base32/base16`、`rot13`、`rot-n`、`atbash`、`morse`、`bacon`、`rail fence`、`affine`、`vigenere`、`playfair`、`hill`。
- 特征：全大写+空格 → morse/rot；`=` 结尾 → base64；`%` 编码 → URL；不可见字符 → 零宽字符
  （`\u200b \u200c \u200d \ufeff`）；`\x1f\x8b` → gzip。
- 工具：`uv run --with pycipher`（古典密码），或直接写 10 行脚本。flag 前缀通常是最好用的 crib。
- **哈希长度扩展**：`hashpump` 没装，用 python `hlextend`（uv 装）。

## 5. 约束求解与格

- `z3` 直接把题目条件翻译成约束，比手推快得多：
```python
import z3
s = [z3.BitVec(f's{i}', 8) for i in range(32)]
solver = z3.Solver()
# solver.add(...)  ← 把校验式抄进来
for i in range(32): solver.add(s[i] >= 0x20, s[i] <= 0x7e)
solver.add(z3.Concat(*s) == 0x1234)        # 例：整体等于某常数
if solver.check() == z3.sat:
    m = solver.model(); print(bytes([m.eval(x).as_long() for x in s]))
```
- **格攻击**（小根/背包/LCG 高位泄露）：`fpylll` 构造 LLL 基，先画矩阵再 `LLL.reduction(B)`。
- **离散对数**：小群直接 BSGS；`sympy.discrete_log` 可用。

## 6. 纪律

- 参数先验证再假设：`n` 是不是素数、`p` 是否共享、`e` 是否异常。凭直觉套错攻击是最常见的浪费。
- 每个攻击写成一个函数，成功即打印明文；失败保留现场（参数 dump 到 `params.txt`）。
- 解出的明文先 `bytes` 打印，再找 `flag{`；拿到就是 SOLVED。
