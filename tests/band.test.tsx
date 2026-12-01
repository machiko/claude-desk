import { expect, test } from 'claude-code/testing'
import { fixture, BAND, PANE, CARD_B, leaves, text, flat } from './fixture'
import { displayWidth } from '../hooks/model'
import { layoutBand } from '../hooks/band'
import { demoSnapshot } from '../hooks/model'

/** 沒有可見內容的節點：null、undefined、false、空字串，或沒設 height、子節點全空的 Box／Text（設了 height 的是空行佔位，不算空）。 */
const isBlank = (node: any): boolean => {
  if (node === null || node === undefined || node === false || node === '') return true
  if (typeof node !== 'object') return false
  if (node.type !== 'Box' && node.type !== 'Text') return false
  if (node.props?.height !== undefined) return false
  return (node.children ?? []).every(isBlank)
}

/** 剝得掉的包裝：沒設 height 的 column Box，去掉 engine 節點（Claude Code 原生內容）與空節點後只剩一個子節點。 */
const wrappedChild = (node: any): any => {
  if (node?.type !== 'Box' || node.props?.flexDirection !== 'column' || node.props?.height !== undefined) return undefined
  const kept = (node.children ?? []).filter((child: any) => child?.type !== 'engine' && !isBlank(child))
  return kept.length === 1 ? kept[0] : undefined
}

/**
 * 從 drawn() 剝到摘要列的根元件：新版 Claude Code（2.1.332）在 AbovePrompt 多包兩層 column Box（desk 的 band＋原生內容、測試框架外層），
 * 舊版（2.1.302）沒有包裝。遇到 row Box、設了 height 的 Box，或剩兩個以上子節點就停，摘要列退步成多行時斷言仍抓得到。
 */
const unwrapBand = (node: any): any => {
  const inner = wrappedChild(node)
  return inner === undefined ? node : unwrapBand(inner)
}

test('band is one row at every width, never wider than the body, pane button last', async ($, on) => {
  fixture(on)
  await $.command.run({ command: 'desk', args: 'refresh' } as any)
  for (const bodyColumns of [120, 80, 60, 47, 30]) {
    const band = await $.ui.mount(BAND(bodyColumns))
    const root = unwrapBand(await band.drawn())
    expect(root.props.height).toBe(1)
    expect(root.props.width).toBe(bodyColumns)
    const texts = leaves(root, 'Text')
    for (const node of texts) expect(text(node).includes('\n')).toBe(false)
    const button = await band.find({ key: 'pane' })
    expect(button?.text).toBe(bodyColumns < 48 ? '⌗' : '⌗ desk ▸')
    const visible = texts.reduce((sum, node) => sum + displayWidth(text(node)), 0) + displayWidth(button!.text)
    expect(visible <= bodyColumns).toBe(true)
    await band.unmount()
  }
})

/** AC-2：解包只剝包裝與原生內容，不穿透多行的摘要列。 */
test('unwrapBand peels column wrappers and engine nodes but stops at a multi-row band', () => {
  const box = (props: Record<string, unknown>, ...children: any[]) => ({ type: 'Box', props, children })
  const row = () => box({ flexDirection: 'row', width: 80, height: 1 }, { type: 'Text', props: {}, children: ['desk'] })
  const engine = { type: 'engine', props: {}, children: [] }
  // 2.1.332：外層 column Box ＞ desk 的 column 包裝（band＋engine）＋空 Box。
  const wrap = (inner: any, outerProps: Record<string, unknown> = { flexDirection: 'column' }) =>
    box(outerProps, box({ flexDirection: 'column' }, inner, engine), box({}))
  // 沒有包裝（2.1.302）
  const bare = row()
  expect(unwrapBand(bare)).toBe(bare)
  // 兩層 column 包裝＋engine＋空 Box（2.1.332）
  const band = row()
  expect(unwrapBand(wrap(band))).toBe(band)
  expect(unwrapBand(wrap(band)).props.height).toBe(1)
  // 外層包裝剛好設了同寬：照樣往內剝，不停在外層
  const same = row()
  expect(unwrapBand(wrap(same, { flexDirection: 'column', width: 80 }))).toBe(same)
  // 退步成 column Box 裡兩個 row（第二行是只設 height 1 的空行佔位）：停在那個 column Box
  const twoRows = box({ flexDirection: 'column' }, row(), box({ height: 1 }))
  expect(unwrapBand(wrap(twoRows))).toBe(twoRows)
  expect(unwrapBand(wrap(twoRows)).props.height === 1).toBe(false)
  // 設了 height 2、只有一個子節點的 column Box：不往內穿透
  const tall = box({ flexDirection: 'column', height: 2 }, row())
  expect(unwrapBand(wrap(tall))).toBe(tall)
  expect(unwrapBand(wrap(tall)).props.height === 1).toBe(false)
})

test('the bar leads with the running case and its stages, and names who waits on you', () => {
  const s = demoSnapshot(Date.parse('2030-01-05T12:00:00Z'))
  const text = (parts: { text: string }[]) => parts.map(p => p.text).join('')
  const wide = layoutBand(s, 140, false)
  expect(text(wide.lead).startsWith('示範  ▶ 訂單匯出 CSV')).toBe(true)
  expect(text(wide.lead)).toContain('● 規格')
  expect(text(wide.lead)).toContain('◉ 實作')
  expect(wide.wait?.text).toBe('● 主工作區（release/v1.4） 等你 +1')
  const mid = layoutBand(s, 72, false)
  expect(text(mid.lead)).toContain('●◉○○○○ 實作')
  expect(displayWidth(text(mid.lead)) + (mid.wait ? displayWidth(mid.wait.text) + 3 : 0) + mid.buttonWidth <= 72).toBe(true)
  const narrow = layoutBand(s, 40, true)
  expect(narrow.button).toBe('⌗')
  expect(narrow.wait).toBeNull()
  const quiet = layoutBand({ ...s, cases: s.cases.map(c => ({ ...c, state: 'idle' as const })) }, 100, false)
  expect(text(quiet.lead)).toBe('示範  ○ 4 件都閒置')
})

test('band yields to a survey and stays hidden after /desk band', async ($, on) => {
  fixture(on)
  await $.command.run({ command: 'desk', args: 'refresh' } as any)
  let band = await $.ui.mount({ ...BAND(80), props: { ...BAND(80).props, hasSurvey: true } })
  expect(await band.find({ key: 'pane' })).toBeUndefined()
  await band.unmount()
  await $.command.run({ command: 'desk', args: 'band' } as any)
  band = await $.ui.mount(BAND(80))
  expect(await band.find({ key: 'pane' })).toBeUndefined()
  await band.unmount()
})

test('plain /desk opens or focuses the panel (never closes it, never the bar); /desk close closes', async ($, on) => {
  const { data } = fixture(on)
  const opens = data.opens
  const first = await $.command.run({ command: 'desk', args: '' } as any)
  expect(String(first.text).startsWith('工作桌已開')).toBe(true)
  const second = await $.command.run({ command: 'desk', args: '' } as any)
  expect(String(second.text).startsWith('已切到面板')).toBe(true)
  expect(opens.length).toBe(2)
  // Esc 只把鍵盤交回輸入框、面板留著：開面板不帶 closeOnEscape。
  expect(opens.every(o => o.focus === true && o.closeOnEscape === undefined)).toBe(true)
  const third = await $.command.run({ command: 'desk', args: 'close' } as any)
  expect(third.text).toBe('工作桌已收起。')
  const band = await $.ui.mount(BAND(80))
  expect(await band.find({ key: 'pane' })).toBeDefined()
  await band.unmount()
})

/** AC-1 */
test('Esc 只回輸入框，回覆與說明不再寫 Esc 收起', async ($, on) => {
  const { data } = fixture(on)
  // 開新對話由引擎發；測試裡補最底下的回答，並記下 /desk 指令的說明。
  const registered: any[] = []
  on('command.register', (_: any, e: any) => { registered.push(e); return { value: { command: e.name } } })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/home/u', surface: null, isInteractive: true } as any)
  const first = await $.command.run({ command: 'desk', args: '' } as any)
  const second = await $.command.run({ command: 'desk', args: '' } as any)
  // 面板不隨 Esc 收起：開啟時不要求 closeOnEscape（mod API：不設時 Esc 交回鍵盤、面板留著）
  expect(data.opens.length).toBe(2)
  expect(data.opens.some(o => 'closeOnEscape' in o)).toBe(false)
  expect(data.closes).toHaveLength(0)
  // /desk 的回覆說 Esc 回輸入框，收起用 /desk close
  expect(first.text).toBe('工作桌已開（Esc 回輸入框；收起用 /desk close）')
  expect(second.text).toBe('已切到面板（Esc 回輸入框）')
  // 指令說明
  const desk = registered.find(x => x.name === 'desk')
  expect(String(desk?.description)).toContain('Esc 回輸入框')
  expect(String(desk?.description)).not.toContain('Esc 收起')
  // 面板說明頁：Esc 回輸入框（面板留著），收起用 /desk close 或摘要列的 ⌗ desk
  const ui = await $.ui.mount(PANE(160))
  await ui.press({ key: 'help' })
  const shown = flat(text(await ui.drawn()))
  expect(shown).toContain(flat('Esc 回輸入框（面板留著）'))
  expect(shown).toContain(flat('/desk close 收起面板（不用時，也可點摘要列的 ⌗ desk）'))
  expect(shown).not.toContain(flat('收起面板 ctrl+x'))
  expect(shown).not.toContain(flat('Esc 收起'))
  await ui.unmount()
})

test('band: clicking the now card title keeps it selected', async ($, on) => {
  const { data } = fixture(on)
  data.agents = []
  await $.command.run({ command: 'desk', args: 'refresh' } as any)
  const band = await $.ui.mount(BAND(160))
  const pane = await $.ui.mount(PANE(100))
  const line = async () => leaves(await band.drawn(), 'Text').map(text).join('')
  // 預設：最需要你的那件（Alpha 等你）。
  expect((await line()).startsWith('● Alpha')).toBe(true)
  // 點 Beta：摘要列馬上換成 Beta 的名稱、六段與輪到你那句；Alpha 在等你，右側照舊提示。
  await pane.press({ key: `row-${CARD_B}` })
  const picked = await line()
  expect(picked.includes('Alpha 等你')).toBe(true)
  const lead = picked.slice(0, picked.indexOf('● Alpha'))
  expect(lead).toContain('Beta')
  expect(lead).toContain('● 規格')
  expect(lead).toContain('輪到你：g 派 Agent 做下一步（依審核修正）')
  // 選了的那件是對話的主角，前面標「已選」。
  expect(lead).toContain('已選')
  // 點現在卡的標題：標題只是文字，沒有按鈕可按；Beta 仍是現在卡、仍標「已選」，不會被取消選取。
  await expect(pane.press({ key: `case-${CARD_B}-name` })).rejects.toThrow()
  // 清單照舊留著 Beta 那列（以 ▸ 開頭），是 Beta 唯一的按鈕。
  expect((await pane.findAll({ type: 'Button' })).filter((b: any) => String(b.text ?? '').includes('Beta')).map((b: any) => b.key)).toEqual([`row-${CARD_B}`])
  const still = await line()
  expect(still.slice(0, still.indexOf('● Alpha'))).toContain('Beta')
  expect(still).toContain('已選')
  expect(await pane.find({ type: 'Text', text: /^Beta$/ })).toBeDefined()
  expect((await pane.find({ key: `row-${CARD_B}` }))?.text.startsWith('▸')).toBe(true)
  await pane.unmount()
  await band.unmount()
})
