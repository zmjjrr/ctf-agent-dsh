# Contributing

这是一个 **DSH（DeepSeek Harness）agent 预设 bundle**，不是一个独立程序。欢迎用 issue / PR 提改进，尤其是：

## 可贡献的方向

- **新的 CTF 方向技能**：`skills/<name>/SKILL.md`（frontmatter 必须有 kebab-case 的 `name` 和 `description`，
  且 `name` 与目录同名；单文件建议 < 8KB）。内容以「本机可执行的命令 + 常见套路 + 踩坑」为主，避免泛泛而谈。
- **调度/验收规则**：`leader-skills/ctf-dispatch/SKILL.md`（指挥手册）。
- **哨兵巡检规则**：`supervisor-skills/ctf-supervise/SKILL.md`。
- **围栏与角色能力**：`cordis.patch.yml`（preset 声明）、`role-guard.js`（工具围栏）。
- **实战复盘**：如果你用这套预设打了比赛，把「agent 的缺陷 + 证据」贴出来比功能请求更有价值。

## 提交前

1. `node -e "import('./role-guard.js').then(m => console.log(Object.keys(m)))"` 确认插件能加载；
2. 用你的 DSH 重新 `plugin_manager install_bundle`，确认 4 个预设 `active`（预设激活失败会显示诊断）；
3. 改 persona / 技能后新开一个会话验证行为，别只看 YAML 合法；
4. 不要把个人机器路径、比赛题目文件、flag、凭据提交进仓库。

## 约定

- persona 只写「角色 + 不明显的关键约束 + 不确定时怎么办」，流程写进技能（渐进披露）；
- 同一事实只写一处（persona / 技能 / 手册 不重复）；
- 新增的硬规则要有实战依据（写清是哪次 rollout 的什么问题），否则先做成「建议」而不是「红线」。

## License

提交即表示同意以 [MIT](LICENSE) 授权。
