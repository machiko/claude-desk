import { expect, test } from 'claude-code/testing'
import { fixture, PANE, CARD_A, CARD_B, NOW, REGISTRY, TRUSTED, SESSION_ROOT, result, flat } from './fixture'
import { screen, busyAgent } from './world'
import { ROOT as ALPHA, alphaOnly, helpers } from './alpha-chain'
import { herdrAgentFor, parseHerdrAgents, approveText } from '../hooks/agents'
import { KIND_LABEL } from '../hooks/kind-label'

// herdr pane 裡互動執行的 Agent 在卡片 worktree 工作時，面板把那張卡當成處理中，不再重複派工（卡片 herdr-pane-busy）。

const BETA = '/home/u/wt/beta'
const PREFIX_A = `case-${CARD_A}-`
const PREFIX_B = `case-${CARD_B}-`
const SID = 'bbbbbbbb-0000-4000-8000-000000000000'
const LAUNCH = 'desk-beta-0'
const BUSY_TOAST = (name: string, doing: string) => `${name}：Agent 處理中，完成後再${doing}`

/** herdr agent list 裡的一筆（照 herdr 1.x 的欄位）。 */
const pane = (o: { cwd: string; status: string; name?: string | null; agent?: string; pane?: string; fg?: string }) => ({
  agent: o.agent ?? 'claude', agent_status: o.status, cwd: o.cwd, foreground_cwd: o.fg ?? o.cwd,
  name: o.name === undefined ? 'impl' : o.name, pane_id: o.pane ?? 'w1:p3', tab_id: 'w1:t1', workspace_id: 'w1', interactive_ready: true,
})

/** 只留 Beta 一件、沒有背景 Agent；完成檢查核准過。 */
function onlyBeta(data: any) {
  data.files[REGISTRY] = `## 任務\n| Project | path |\n| --- | --- |\n| Beta | \`${CARD_B}\` |`
  data.store = { trustedVerify: { ...TRUSTED } }
  data.agents = []
  data.gh = []
  data.git[BETA] = { branch: 'feature/b', head: 'g1', remote: 'git@github.com:acme/shop.git' }
}

async function refresh($: any, clock: any) {
  await $.command.run({ command: 'desk', args: 'refresh' } as any)
  await clock.settle()
}

/** 按鈕這一段沒列就先展開全部動作再按。 */
async function press(ui: any, clock: any, key: string, times = 1) {
  if (!(await ui.find({ key }))) await ui.press({ key: 'more' })
  for (let i = 0; i < times; i++) await ui.press({ key })
  await clock.settle()
}

/** 單元：herdr JSON 解析與對卡片根目錄的比對。 */
test('parseHerdrAgents reads result.agents and returns an empty list on bad JSON', () => {
  const raw = JSON.stringify({ id: 'cli:agent:list', result: { agents: [pane({ cwd: BETA, status: 'working' })], type: 'agent_list' } })
  expect(parseHerdrAgents(raw)).toHaveLength(1)
  expect(parseHerdrAgents('not json')).toEqual([])
  expect(parseHerdrAgents(JSON.stringify({ result: { agents: 'x' } }))).toEqual([])
  expect(parseHerdrAgents('')).toEqual([])
})

/** AC-1 */
test('herdr pane agent working in a card worktree marks the card busy and blocks auto dispatch', async ($, on) => {
  const { data, clock } = fixture(on)
  onlyBeta(data)
  // 子資料夾也算；名稱用 pane 裡的 Agent 名
  data.herdr = [pane({ cwd: `${BETA}/hooks`, status: 'working', name: 'impl' })]
  await refresh($, clock)
  const ui = await $.ui.mount(PANE(120))
  const drawn = await screen(ui)
  expect(drawn).toContain(flat('處理中'))
  expect(drawn).toContain(flat('Agent 在 herdr 的 pane w1:p3 工作（impl）'))
  // 處理中：t、v 不是可按的按鈕
  expect(await ui.find({ type: 'Button', key: `${PREFIX_B}verify` })).toBeUndefined()
  // /desk go 也不派（自動流程各條路徑見檔尾）
  const go = await $.command.run({ command: 'desk', args: 'go Beta' } as any)
  await clock.advance(10_000); await clock.settle()
  expect(data.launches).toHaveLength(0)
  expect(data.toasts.some((x: string) => x.startsWith('Beta：無法'))).toBe(true)
  void go
  await ui.unmount()

  // 沒有名字時用種類
  data.herdr = [pane({ cwd: BETA, status: 'working', name: null, agent: 'codex' })]
  await refresh($, clock)
  const again = await $.ui.mount(PANE(120))
  expect(await screen(again)).toContain(flat('工作（codex）'))
  await again.unmount()
})

/** AC-2 */
test('herdr pane agent blocked shows approval wait pointing to its pane', async ($, on) => {
  const { data, clock } = fixture(on)
  onlyBeta(data)
  data.herdr = [pane({ cwd: BETA, status: 'blocked', name: 'impl', pane: 'w2:p7' })]
  await refresh($, clock)
  const ui = await $.ui.mount(PANE(120))
  const drawn = await screen(ui)
  expect(drawn).toContain(flat('等批准'))
  expect(drawn).toContain(flat('到 herdr 的 pane w2:p7 確認'))
  await $.command.run({ command: 'desk', args: 'go Beta' } as any)
  await clock.advance(10_000); await clock.settle()
  expect(data.launches).toHaveLength(0)
  await ui.unmount()
  // 同一句也給摘要列用
  expect(approveText({ agent: herdrAgentFor([pane({ cwd: BETA, status: 'blocked', pane: 'w2:p7' })], BETA, SESSION_ROOT) })).toContain('w2:p7')
})

/** AC-3：t、v（Beta 規格段）。 */
test('dispatch press refuses when a herdr pane agent started working after the snapshot', async ($, on) => {
  const { data, clock } = fixture(on)
  onlyBeta(data)
  data.files[CARD_B] = data.files[CARD_B]!.replace('- 關卡：無', '- 關卡：spec：待確認規格（AC-1～AC-2）')
  await refresh($, clock)
  const ui = await $.ui.mount(PANE(120))
  const card = data.files[CARD_B]!
  // 快照之後 pane Agent 才開始
  data.herdr = [pane({ cwd: BETA, status: 'working' })]
  await press(ui, clock, `${PREFIX_B}spec-ok`, 2)
  expect(data.toasts).toContain(BUSY_TOAST('Beta', '確認規格'))
  await press(ui, clock, `${PREFIX_B}verify`)
  expect(data.toasts).toContain(BUSY_TOAST('Beta', '測試'))
  expect(data.processCalls).toHaveLength(0)
  expect(data.files[CARD_B]).toBe(card)
  expect(data.launches).toHaveLength(0)
  await ui.unmount()
})

/** AC-3：g、w（Alpha 實作段）。 */
test('dispatch press refuses when a herdr pane agent started working after the snapshot: g and w', async ($, on) => {
  const { data, clock } = fixture(on)
  alphaOnly(data, clock)
  data.store.trustedVerify = { [CARD_A]: 'node test.mjs' }
  const h = helpers($, data, clock)
  await h.refresh()
  const ui = await $.ui.mount(PANE(160))
  data.herdr = [pane({ cwd: ALPHA, status: 'working' })]
  await press(ui, clock, `${PREFIX_A}continue`, 2)
  expect(data.toasts).toContain(BUSY_TOAST('Alpha', KIND_LABEL.continue))
  await press(ui, clock, `${PREFIX_A}review`, 2)
  expect(data.toasts).toContain(BUSY_TOAST('Alpha', KIND_LABEL.review))
  expect(data.launches).toHaveLength(0)
  await ui.unmount()
})

/** AC-4 */
test('herdr pane agents outside the worktree, idle, or in the desk session root do not mark a card busy', async ($, on) => {
  // 單元：路徑與狀態的邊界
  const at = (cwd: string, status = 'working') => herdrAgentFor([pane({ cwd, status })], BETA, SESSION_ROOT)
  for (const status of ['idle', 'done', 'unknown']) expect(at(BETA, status)).toBeUndefined()
  expect(at('/home/u/wt/beta-2')).toBeUndefined()
  expect(at('/home/u/wt')).toBeUndefined()
  expect(at('/home/u/wt/alpha')).toBeUndefined()
  expect(at(SESSION_ROOT)).toBeUndefined()
  expect(at(`${BETA}/`)?.status).toBe('busy')
  // 工作桌對話的根目錄就是這張卡的 worktree：不算
  expect(herdrAgentFor([pane({ cwd: BETA, status: 'working' })], BETA, BETA)).toBeUndefined()
  // cwd 不在、前景 cwd 在 worktree 裡：算
  expect(herdrAgentFor([pane({ cwd: '/home/u', fg: `${BETA}/src`, status: 'working' })], BETA, SESSION_ROOT)?.status).toBe('busy')
  // 多個時 blocked 優先
  expect(herdrAgentFor([pane({ cwd: BETA, status: 'working', pane: 'a' }), pane({ cwd: BETA, status: 'blocked', pane: 'b' })], BETA, SESSION_ROOT)?.pane).toBe('b')

  // 面板：都不算處理中，g 照常派得出去
  const { data, clock } = fixture(on)
  alphaOnly(data, clock)
  data.store.trustedVerify = { [CARD_A]: 'node test.mjs' }
  data.herdr = [
    pane({ cwd: SESSION_ROOT, status: 'working', pane: 'w1:p1' }),
    pane({ cwd: `${ALPHA}-2`, status: 'working', pane: 'w1:p2' }),
    pane({ cwd: ALPHA, status: 'idle', pane: 'w1:p3' }),
    pane({ cwd: ALPHA, status: 'unknown', pane: 'w1:p4' }),
  ]
  const h = helpers($, data, clock)
  await h.refresh()
  const ui = await $.ui.mount(PANE(160))
  expect(await screen(ui)).not.toContain(flat('處理中'))
  await press(ui, clock, `${PREFIX_A}continue`, 2)
  expect(data.launches).toHaveLength(1)
  await ui.unmount()
})

/** AC-5：沒裝、失敗、逾時、輸出不對，各自一個乾淨的 fixture。 */
const HERDR_FAILURES: [string, any][] = [
  ['not installed', null],
  ['exits non-zero', () => result(1, '', 'herdr: server not running')],
  ['times out', () => { throw new Error('timed out after 5000ms') }],
  ['prints non-JSON', 'not json'],
  ['prints unexpected JSON', JSON.stringify({ id: 'x', result: { agents: null } })],
]
for (const [label, herdr] of HERDR_FAILURES) {
  test(`missing or failing herdr leaves panel and dispatch unchanged — ${label}`, async ($, on) => {
    const { data, clock } = fixture(on)
    alphaOnly(data, clock)
    data.store.trustedVerify = { [CARD_A]: 'node test.mjs' }
    data.herdr = herdr
    const h = helpers($, data, clock)
    await h.refresh()
    const ui = await $.ui.mount(PANE(160))
    expect(await screen(ui)).not.toContain(flat('處理中'))
    await press(ui, clock, `${PREFIX_A}continue`, 2)
    expect(data.launches).toHaveLength(1)
    expect(data.toasts.some((x: string) => /herdr/i.test(x))).toBe(false)
    expect(data.herdrCalls.length).toBeGreaterThan(0)
    await ui.unmount()
  })
}

/** AC-6 */
test('desk background agent and beacon keep priority over herdr pane agent', async ($, on) => {
  const { data, clock } = fixture(on)
  onlyBeta(data)
  data.herdr = [pane({ cwd: BETA, status: 'blocked', name: 'impl', pane: 'w2:p7' })]
  // 工作桌派的背景 Agent 在跑
  data.agents = [{ id: 'bbbbbbbb', kind: 'background', cwd: BETA, state: 'working', status: 'busy', name: LAUNCH, sessionId: SID, startedAt: NOW - 60_000 }]
  data.store.jobs = { [BETA]: { sessionId: SID, last: { launchName: LAUNCH, nativeId: 'bbbbbbbb', sessionId: SID, kind: 'continue', startedAt: NOW - 60_000, fresh: false } } }
  data.logs.bbbbbbbb = '跑測試中\n'
  await refresh($, clock)
  const ui = await $.ui.mount(PANE(120))
  const drawn = await screen(ui)
  expect(drawn).toContain(flat('跑測試中'))
  expect(drawn).not.toContain('w2:p7')
  expect((await ui.find({ key: `${PREFIX_B}logs` }))?.props?.hotkey).toBe('l')
  await ui.unmount()

  // 信標也優先
  data.agents = []
  data.store.jobs = {}
  data.files[`${BETA}/.task/agent-state.json`] = JSON.stringify({ state: 'working', agent: 'agy', message: '信標在跑', startedAt: NOW - 30_000 })
  await refresh($, clock)
  const beacon = await $.ui.mount(PANE(120))
  const shown = await screen(beacon)
  expect(shown).toContain(flat('信標在跑'))
  expect(shown).not.toContain('w2:p7')
  expect((await beacon.find({ key: `${PREFIX_B}logs` }))?.props?.hotkey).toBe('l')
  await beacon.unmount()
})

/** AC-7 */
test('desk never stops or reads output of a herdr pane agent', async ($, on) => {
  const { data, clock } = fixture(on)
  onlyBeta(data)
  data.herdr = [pane({ cwd: BETA, status: 'working', name: 'impl' })]
  await refresh($, clock)
  const ui = await $.ui.mount(PANE(120))
  expect(await screen(ui)).toContain(flat('處理中'))
  // 不提示 l 看輸出、沒有 l，也沒有可按的停止（k）
  expect(await screen(ui)).not.toContain(flat('l 看輸出'))
  expect(await ui.find({ key: `${PREFIX_B}logs` })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: `${PREFIX_B}stop` })).toBeUndefined()
  const hotkeys = (await ui.findAll({ type: 'Button' })).map((b: any) => b.props?.hotkey)
  expect(hotkeys).not.toContain('k')
  expect(hotkeys).not.toContain('l')
  // 重新整理收尾也不停它
  await refresh($, clock)
  expect(data.stops).toEqual([])
  // 不讀 pane 輸出、不操作 pane：對 herdr 只問過 agent list
  expect(data.herdrCalls.length).toBeGreaterThan(0)
  for (const argv of data.herdrCalls) expect(argv.slice(0, 3)).toEqual(['herdr', 'agent', 'list'])
  await ui.unmount()
})

/**
 * AC-1、AC-2 的「自動流程不派工」：自動流程會派工或跑檢查的每一條路徑，各給一個「下一次觸發就會動」的狀態，
 * pane Agent working／blocked 時什麼都不動；同一個狀態 pane Agent 是 idle 時照常派出（對照組，證明擋下的是 pane Agent）。
 */
const ME = 'fixture-session'
const OPEN_PR = { number: 12, state: 'OPEN', baseRefName: 'main', headRepositoryOwner: { login: 'acme' }, url: 'https://github.com/acme/shop/pull/12', statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }] }
const SPEC_GATE = '- 關卡：spec：待確認規格（AC-1～AC-2）'
const turnDone = (turnId: string) => ({ answer: '', durationMs: 4000, isAborted: false, turnId, reason: 'answer' }) as any
const ranChecks = (data: any) => data.processCalls.filter((c: any) => c.argv[0] === 'sh').length
const step = async (clock: any, times = 1) => { for (let i = 0; i < times; i++) { await clock.advance(2500); await clock.settle() } }

/** 派出去的 Agent 出現在 claude agents 清單（在跑），原本的清單留著。 */
function launchesShow(data: any, clock: any) {
  data.launch = async (e: any) => {
    const id = `e000000${data.launches.length}`
    data.agents = [...data.agents, { ...busyAgent(e.argv[3], e.init.cwd), id, sessionId: `${id}-0000-4000-8000-000000000000`, startedAt: clock.now() }]
    return result(0, id)
  }
}

/** 只留一張卡（Alpha 或 Beta）、可派工、完成檢查核准過。 */
function only(data: any, clock: any, name: 'Alpha' | 'Beta') {
  if (name === 'Alpha') alphaOnly(data, clock)
  else onlyBeta(data)
  data.store.trustedVerify = { [CARD_A]: 'node test.mjs', [CARD_B]: 'npm test' }
  launchesShow(data, clock)
}

/** 這個對話的流程剛結束一次派工（kind）、還沒處理。 */
function justFinished(data: any, root: string, kind: string, chain: Record<string, unknown> = {}) {
  data.store.chains = { [root]: { owner: ME, startedAt: 0, round: 0, ...chain } }
  data.store.jobs = { [root]: { sessionId: 'a0000009-0000-4000-8000-000000000000', last: { launchName: 'desk-x-0', nativeId: 'a0000009', sessionId: 'a0000009-0000-4000-8000-000000000000', kind, startedAt: 0, fresh: false, owner: ME } } }
}

/** 這個對話的流程在 head 審查過關、上一次派工處理過。 */
function passedAt(data: any, root: string, card: string, head: string, chain: Record<string, unknown> = {}) {
  const branch = data.git[root]?.branch
  data.store.chains = { [root]: { owner: ME, startedAt: 0, round: 0, passed: true, reviewHead: head, reviewBranch: branch, judgedHead: head, judgedBranch: branch, ...chain } }
  data.store.verifies = { [card]: { command: data.store.trustedVerify[card], at: 0, ok: true, exitCode: 0, tail: [], truncated: false, head } }
  data.store.jobs = { [root]: { sessionId: 'a0000009-0000-4000-8000-000000000000', last: { launchName: 'desk-x-0', nativeId: 'a0000009', sessionId: 'a0000009-0000-4000-8000-000000000000', kind: 'review', startedAt: 0, fresh: true, owner: ME, handled: true, ended: { how: 'finished' } } } }
}

const setGate = (data: any, card: string, gate: string) => { data.files[card] = data.files[card]!.replace(/- 關卡：.*$/m, `- 關卡：${gate}`) }

type AutoPath = {
  label: string
  root: string
  /** 準備到「下一次觸發，自動流程就會派工或跑檢查」。 */
  setup: ($: any, data: any, clock: any, on: any) => Promise<void> | void
  /** 觸發自動流程（重新整理、回合結束、名額空出）。 */
  trigger: ($: any, data: any, clock: any) => Promise<void>
}

const AUTO_PATHS: AutoPath[] = [
  {
    label: 'check and review after the build ends',
    root: ALPHA,
    setup: (_$, data, clock) => { only(data, clock, 'Alpha'); justFinished(data, ALPHA, 'continue') },
    trigger: async ($, _data, clock) => { await refresh($, clock); await step(clock, 3) },
  },
  {
    label: 'fix after a review with HIGH',
    root: ALPHA,
    setup: (_$, data, clock) => {
      only(data, clock, 'Alpha')
      setGate(data, CARD_A, 'review：CRITICAL 0、HIGH 1、MEDIUM 0、LOW 0；漏稽核')
      data.store.verifies = { [CARD_A]: { command: 'node test.mjs', at: 0, ok: true, exitCode: 0, tail: [], truncated: false, head: 'h1' } }
      justFinished(data, ALPHA, 'review', { reviewHead: 'h1', reviewBranch: 'feature/alpha' })
    },
    trigger: async ($, _data, clock) => { await refresh($, clock); await step(clock, 2) },
  },
  {
    label: 'recheck after a new commit on a passed branch',
    root: ALPHA,
    setup: (_$, data, clock) => {
      only(data, clock, 'Alpha')
      setGate(data, CARD_A, 'review：CRITICAL 0、HIGH 0、MEDIUM 0、LOW 0；過')
      passedAt(data, ALPHA, CARD_A, 'h1')
      data.git[ALPHA].head = 'h2'
    },
    trigger: async ($, _data, clock) => { await refresh($, clock); await step(clock, 3) },
  },
  {
    label: 'conflict agent when the passed branch conflicts with base',
    root: BETA,
    setup: (_$, data, clock) => {
      only(data, clock, 'Beta')
      data.gh = [OPEN_PR]
      data.files[CARD_B] = '<!-- DESK -->\n- 狀態：Beta 過關\n- 驗證：`npm test`\n- 等你：無\n- 下一步：合併\n- 關卡：review：CRITICAL 0、HIGH 0、MEDIUM 0、LOW 1；可合併\n<!-- /DESK -->'
      data.git[BETA] = { branch: 'feature/b', head: 'h1', remote: 'git@github.com:acme/shop.git', releases: '', conflicts: ['src/a.ts'] }
      passedAt(data, BETA, CARD_B, 'h1')
    },
    trigger: async ($, _data, clock) => { for (let i = 0; i < 3; i++) { await refresh($, clock); await step(clock) } },
  },
  {
    label: 'build of a stacked card released after its original merged',
    root: BETA,
    setup: (_$, data, clock) => {
      only(data, clock, 'Beta')
      data.store.chains = { [BETA]: { owner: ME, startedAt: 0, round: 0, stackDispatch: true } }
    },
    trigger: async ($, _data, clock) => { await refresh($, clock); await step(clock) },
  },
  {
    label: 'fix of a review MEDIUM you picked to fix',
    root: ALPHA,
    setup: (_$, data, clock) => {
      only(data, clock, 'Alpha')
      setGate(data, CARD_A, 'review：CRITICAL 0、HIGH 0、MEDIUM 1、LOW 0；可')
      passedAt(data, ALPHA, CARD_A, 'h1', { fixTotal: 2, fixBranch: 'feature/alpha', mediumFixAt: 'h1' })
    },
    trigger: async ($, _data, clock) => { await refresh($, clock); await step(clock) },
  },
  {
    label: 'build when the conversation confirms the spec and the turn ends',
    root: BETA,
    setup: (_$, data, clock, on) => {
      only(data, clock, 'Beta')
      data.files[CARD_B] = data.files[CARD_B]!.replace('- 關卡：無', SPEC_GATE)
      // 主對話跑 card.py spec-ok beta：照腳本的效果清掉關卡（腳本本身在 skills/card/tests 驗）
      on('tool.call', { tool: 'Bash' }, () => {
        data.files[CARD_B] = data.files[CARD_B]!.replace(SPEC_GATE, '- 關卡：無').replace(/- 狀態：.*$/m, '- 狀態：規格已確認（AC-1～AC-2），可派實作')
        return { result: { stdout: `規格已確認（AC-1～AC-2），關卡清為「無」：${CARD_B}\n`, stderr: '', interrupted: false } }
      })
      on('turn.complete', () => ({ text: '' }))
    },
    trigger: async ($, _data, clock) => {
      await refresh($, clock)
      await $.tool.call({ tool: 'Bash', command: 'python3 /home/u/.claude/plugins/desk/skills/card/scripts/card.py spec-ok beta' } as any)
      await clock.advance(1000); await clock.settle()
      await $.turn.complete(turnDone('t1'))
      await clock.settle()
    },
  },
  {
    label: 'queued auto review when a slot frees up',
    root: ALPHA,
    setup: async ($, data, clock) => {
      only(data, clock, 'Alpha')
      // 名額滿（別的專案 3 個工作桌 Agent）：實作結束、檢查通過後的審查排進隊伍
      data.agents = [busyAgent('desk-m0-0', '/home/u/other/one'), busyAgent('desk-m0-1', '/home/u/other/two'), busyAgent('desk-m0-2', '/home/u/other/three')]
      justFinished(data, ALPHA, 'continue')
      await refresh($, clock); await step(clock, 3)
      expect(data.launches).toHaveLength(0)
    },
    trigger: async ($, data, clock) => {
      data.agents = data.agents.map((a: any) => a.name === 'desk-m0-0' ? { ...a, status: 'idle', state: 'done' } : a)
      await refresh($, clock); await step(clock)
    },
  },
]

for (const path of AUTO_PATHS) {
  for (const status of ['working', 'blocked', 'idle'] as const) {
    const name = status === 'working'
      ? `herdr pane agent working in a card worktree marks the card busy and blocks auto dispatch — ${path.label}`
      : status === 'blocked'
        ? `herdr pane agent blocked shows approval wait pointing to its pane — no auto dispatch: ${path.label}`
        : `herdr pane agents outside the worktree, idle, or in the desk session root do not mark a card busy — idle pane lets auto dispatch run: ${path.label}`
    test(name, { timeoutMs: 15_000 }, async ($, on) => {
      const { data, clock } = fixture(on)
      await path.setup($, data, clock, on)
      const launched = data.launches.length
      const checked = ranChecks(data)
      data.herdr = [pane({ cwd: `${path.root}/src`, status })]
      await path.trigger($, data, clock)
      const started = data.launches.slice(launched).filter((e: any) => e.init?.cwd === path.root).length + ranChecks(data) - checked
      if (status === 'idle') expect(started).toBeGreaterThan(0)
      else expect(started).toBe(0)
    })
  }
}
