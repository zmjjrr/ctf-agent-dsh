/**
 * 预设级工具围栏（role fence）。
 *
 * DSH 的 Host 层有一批"所有 agent 都继承"的进程级工具（MCP 服务器、交互式终端、
 * 会话检索、插件管理……）。预设组合本身管不了它们，本插件按角色把它们挡在门外：
 *
 *   1. `ctx.tools.restrict()` 把它们从本预设的 schema 里隐藏（省 token、断掉诱惑）；
 *   2. `ctx.tools.guard()` 在**执行时**按名字拒绝，覆盖围栏注册之后才连上的工具
 *      （MCP server 是异步连上的，restrict 抓不到它）。
 *
 * 两道注册都落在 preset 作用域，链式继承到用该预设的 agent；同一进程里用别的预设的
 * agent 不受影响（已实测：装好后标准预设会话的 `mcp__ida__*` 仍可调用）。
 *
 * profile:
 *   - `lead`   ：指挥。除执行类工具外，`wait_agent` 也禁用——等待应该结束回合，
 *                子 agent 完成时完成通知会开新回合，轮询只会白烧模型调用。
 *   - `writer` ：写手。保留 pwsh（WSL UNC 上覆盖写只能靠 shell），挡掉 IDA/终端/
 *                插件管理/子 agent 通信，避免它越界做分析或用别人的 IDA 会话写盘。
 *
 * Bundle plugin entry: `export function apply(ctx, config)`.
 * @module @local/dsh-ctf-agent/role-guard
 */

/** 本插件激活前必须就绪的服务。 */
export const inject = ['tools']

/** 指挥不许用的工具名模式（默认放行 skill / request_user_help / team_task_* / 只读侦察）。 */
const LEAD_DENY = [
  /^mcp__/,
  /^terminal_/,
  /^user_terminal_/,
  /^(bash|pwsh|run_code|job_output|job_list|job_kill)$/,
  /^(write|edit|apply_patch|str_replace_editor)$/,
  /^(web_search|web_fetch)$/,
  /^(plugin_manager|plugin_market|mcp_manager_[a-z_]+)$/,
  /^(read_mcp_resource|list_mcp_resources|list_mcp_resource_templates)$/,
  /^session_(search|event_search|trace|event_trace|event_read)$/,
  /^cordis_inspect_/,
  /^(create_goal|get_goal|update_goal)$/,
  /^(schedule_create|schedule_edit|schedule_list|schedule_view)$/,
  /^wait_agent$/,
]

/** 写手不许用的工具名模式；pwsh / bash / write / edit 保留（写盘兜底要用 shell）。 */
const WRITER_DENY = [
  /^mcp__/,
  /^terminal_/,
  /^user_terminal_/,
  /^run_code$/,
  /^(job_output|job_list|job_kill)$/,
  /^(plugin_manager|plugin_market|mcp_manager_[a-z_]+)$/,
  /^(read_mcp_resource|list_mcp_resources|list_mcp_resource_templates)$/,
  /^session_(search|event_search|trace|event_trace|event_read)$/,
  /^cordis_inspect_/,
  /^(create_goal|get_goal|update_goal)$/,
  /^(schedule_create|schedule_edit|schedule_list|schedule_view)$/,
  /^(subagent|subagent_fork|send_message|list_agents|interrupt_agent|wait_agent|team_task_[a-z_]+)$/,
]

/** 哨兵不许用的工具名模式；保留 session_* 观测、send_message/list_agents/wait_agent、读写记录。 */
const SUPERVISOR_DENY = [
  /^mcp__/,
  /^terminal_/,
  /^user_terminal_/,
  /^(bash|pwsh|run_code)$/,
  /^(job_output|job_list|job_kill)$/,
  /^(plugin_manager|plugin_market|mcp_manager_[a-z_]+)$/,
  /^(read_mcp_resource|list_mcp_resources|list_mcp_resource_templates)$/,
  /^cordis_inspect_/,
  /^(subagent|subagent_fork|interrupt_agent)$/,
  /^(team_task_[a-z_]+)$/,
  /^(create_goal|get_goal|update_goal)$/,
  /^(schedule_create|schedule_edit|schedule_list|schedule_view)$/,
  /^(present|request_user_help|ask_user_question)$/,
]

/** 情报手不许用的工具名模式；保留 web_search/web_fetch、fs、skill、send_message/list_agents。 */
const INTEL_DENY = [
  /^mcp__/,
  /^terminal_/,
  /^user_terminal_/,
  /^(bash|pwsh|run_code)$/,
  /^(job_output|job_list|job_kill)$/,
  /^(plugin_manager|plugin_market|mcp_manager_[a-z_]+)$/,
  /^(read_mcp_resource|list_mcp_resources|list_mcp_resource_templates)$/,
  /^session_(search|event_search|trace|event_trace|event_read)$/,
  /^cordis_inspect_/,
  /^(subagent|subagent_fork|interrupt_agent)$/,
  /^(team_task_[a-z_]+)$/,
  /^(create_goal|get_goal|update_goal)$/,
  /^(schedule_create|schedule_edit|schedule_list|schedule_view)$/,
  /^(present|request_user_help|ask_user_question)$/,
]

const PROFILES = {
  lead: {
    patterns: LEAD_DENY,
    reason: '这个角色不使用工具本身：分析、执行、写盘都派给子 agent。',
  },
  writer: {
    patterns: WRITER_DENY,
    reason: '写手的活儿是读材料、写题解、交付；执行类工具请用 pwsh 处理文件即可。',
  },
  supervisor: {
    patterns: SUPERVISOR_DENY,
    reason: '哨兵只观察、纠偏、记录：用 session_trace / session_event_search / send_message，不要亲自执行或派生 agent。',
  },
  intel: {
    patterns: INTEL_DENY,
    reason: '情报手只做外部检索，不执行、不逆向、不碰题目：用 web_search / web_fetch / 读材料 / 写笔记。',
  },
}

/** 个别工具的专用拒绝理由（比通用理由更能教会模型该怎么做）。 */
const SPECIAL_REASON = {
  wait_agent: 'wait_agent 已禁用：不要轮询等待。结束当前回合即可——子 agent 完成时你会被自动叫醒，回复和通知都会送达。',
}

/**
 * 判断工具名是否被围栏拦住。
 * @param {string} name - 工具名。
 * @param {{ patterns: RegExp[], extraDeny: string[], allow: Set<string> }} options - 解析后的配置。
 * @returns {boolean} 是否拒绝。
 */
function isDenied(name, options) {
  if (options.allow.has(name)) return false
  if (options.extraDeny.includes(name)) return true
  return options.patterns.some(pattern => pattern.test(name))
}

/**
 * 安装围栏。
 * @param {import('@deepseek-ai/cordis').Context} ctx - preset 作用域的插件 context。
 * @param {{ profile?: 'lead' | 'writer', enabled?: boolean, extraDeny?: string[], allow?: string[] } | undefined} config - 行配置。
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  const profile = PROFILES[config.profile ?? 'lead']
  if (profile === undefined) {
    console.warn(`[ctf-role-guard] 未知 profile "${config.profile}"，支持 ${Object.keys(PROFILES).join(' / ')}；本行不生效`)
    return
  }
  const options = {
    patterns: profile.patterns,
    extraDeny: Array.isArray(config.extraDeny) ? config.extraDeny.filter(name => typeof name === 'string') : [],
    allow: new Set(Array.isArray(config.allow) ? config.allow : []),
  }

  // 第一层：把已注册的全局工具从本 preset 的 schema 里隐藏。
  //
  // 注意重入：`ctx.tools.restrict()` 内部会同步 `emit('tools/change')`，而我们又监听这个事件
  // 来跟随「激活后才注册的工具」（MCP 是异步连的）。若不设防，listener 里再调 restrict 就会
  // 同步递归 → `Maximum call stack size exceeded`（启动日志里那三条 ctf-role-guard 警告就是这个）。
  // 两道防护：① 先把名字登记进 hidden 再 restrict，重入时 fresh 已为空；② 重入直接排队，退出后补跑。
  const hidden = new Set()
  let running = false
  let queued = false
  const sync = () => {
    if (running) {
      queued = true
      return
    }
    running = true
    try {
      let names
      try {
        // 不传 scope = 全局视图，恰好是 restrict 能约束的那一层。
        names = ctx.tools.definitions().map(definition => definition.name)
      } catch {
        return
      }
      const fresh = names.filter(name => isDenied(name, options) && !hidden.has(name))
      if (fresh.length === 0) return
      for (const name of fresh) hidden.add(name)
      try {
        ctx.tools.restrict({ deny: fresh })
      } catch (error) {
        for (const name of fresh) hidden.delete(name)
        console.warn(`[ctf-role-guard] 隐藏全局工具失败：${error?.message ?? String(error)}`)
      }
    } finally {
      running = false
      if (queued) {
        queued = false
        queueMicrotask(sync)
      }
    }
  }
  sync()
  ctx.effect(() => {
    const off = ctx.on('tools/change', sync)
    return () => {
      if (typeof off === 'function') off()
    }
  }, 'ctf-role-guard: follow late tool registrations')

  // 第二层：执行时按名字拒绝，覆盖 MCP 这类激活后才出现的工具。
  ctx.tools.guard(execution => {
    if (!isDenied(execution.name, options)) return undefined
    const reason = SPECIAL_REASON[execution.name] ?? `${profile.reason}（被拦下的工具：${execution.name}）`
    return {
      reason,
      info: { name: 'CTF_ROLE_FENCE', code: 'ROLE_TOOL_FORBIDDEN' },
    }
  })
}
