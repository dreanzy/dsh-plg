/**
 * 孤儿附件清理的浏览器半边：右下角一张提醒卡片。
 *
 * 只做三件事：挂上 `shell.overlay` 的一个槽位、挂载后问一次服务端「今天要不要提醒」、
 * 要提醒就画一张可关闭的卡片。其余一概不管——`/attachment-cleanup` 命令与真正的清理都在服务端。
 *
 * 拼接位置：本文件在 `window.__ModuleLoader__.load` 的 factory 末尾，共享层的
 * `S` / `T` / `Button` / `post` 都已在作用域里。
 */

/** 挂载点、槽位 id 与排序。宿主按 id 去重、按 order 排，三样都是对外契约。 */
const TOAST_SLOT = 'shell.overlay'
const TOAST_ID = 'attachment-cleanup-reminder'
const TOAST_ORDER = 60

/** 服务端契约：POST 空对象，结论一律在信封里（`{ ok, value }` / `{ ok: false, error }`）。 */
const TOAST_PATH = '/api/attachment-cleanup/reminder'

/**
 * 服务端给的值 → 卡片要显示的东西；不该提醒时返回 null。
 *
 * `remind` 必须**严格**为 true：服务端说的是「今天已经提示过了」这件事由它自己管，
 * 客户端只按这一个布尔值办事。文案缺失时也当不提醒——画一张没有字的卡片比不画更糟。
 */
function reminderOf(value) {
  if (value === null || typeof value !== 'object') return null
  if (value.remind !== true) return null
  const text = typeof value.text === 'string' ? value.text.trim() : ''
  return text === '' ? null : { text: text }
}

/**
 * 卡片本身：只画「要提醒」这一个分支，不碰网络、不带状态。
 *
 * 独立成组件是为了能脱离挂载直接渲染断言（见 test/client.test.js），也让「要不要出现」
 * 与「出现时长什么样」两件事不搅在一起。
 *
 * `CHIP_CSS` 与 `PANEL_CSS` 在这里各注入一次（红线 13）：关闭按钮是共享层的 `Button`、
 * 角上的 × 是 chip 形状的按钮，两套类名都定义在共享层样式表里。挂载点 `shell.overlay`
 * 与设置页是两棵没有父子关系的 DOM，只在设置页渲染的话，这里的按钮会落回浏览器默认样式
 * ——「一条黑框」。两张表都带本包前缀，塞进浮层不会碰到别人的类。
 */
function ReminderCard(props) {
  return h(
    'div',
    { style: S.toast, role: 'status' },
    h('style', { key: 'sheets' }, CHIP_CSS + PANEL_CSS),
    h('div', { style: S.toastText }, props.text),
    h(
      'div',
      { style: S.toastFoot },
      h('span', { key: 'hint', style: S.toastHint }, '输入 /attachment-cleanup 查看'),
      h(Button, { variant: 'quiet', onClick: props.onDismiss, title: '关闭提醒' }, '知道了'),
    ),
    /*
     * 角上的 × 与「知道了」等价。两种关法都有人用：习惯键盘/鼠标划到角落的一眼就看到它，
     * 习惯读完整句的会去找按钮，只留一个总有一半人在找。
     */
    h(
      'button',
      {
        type: 'button',
        key: 'close',
        className: 'dsh-attachment-cleanup-chip',
        // 尺寸内联、颜色留在类里：内联写 background / color 会压掉 CHIP_CSS 的 :hover（红线 7）。
        style: { ...S.chip, position: 'absolute', top: '6px', right: '6px', height: '22px', padding: '0 6px' },
        title: '关闭提醒',
        'aria-label': '关闭提醒',
        onClick: props.onDismiss,
      },
      '×',
    ),
  )
}

/**
 * 提醒卡片。
 *
 * 挂载后只问一次服务端（空依赖的 effect，一次挂载一次请求）。四条静默路径：
 * `remind !== true`、请求失败、`ok: false`、组件卸载后响应才到——提醒是附加信息，
 * 它出不来是少一张卡片，不该在界面上留一行红字，更不该让 apply 抛错。
 *
 * 关闭不回写服务端：服务端自己记「今天已提示过」，否则用户关一次就要多一条写请求。
 */
function ReminderToast() {
  const [reminder, setReminder] = useState(null)
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    let alive = true
    // post 已经把「HTTP 200 + ok:false」「不是 JSON」「网络失败」统一成了 reject。
    post(TOAST_PATH, {}).then(
      (value) => {
        // 卸载后回来的响应不能再 setState：组件已经不在了，那个状态也没有下一帧。
        if (alive) setReminder(reminderOf(value))
      },
      () => {
        // 静默：失败就是这一次不提醒。
      },
    )
    return () => {
      alive = false
    }
  }, [])

  if (hidden || reminder === null) return null
  return h(ReminderCard, { text: reminder.text, onDismiss: () => setHidden(true) })
}

/** 只 `console.error`，绝不外抛：这里的失败不该把整个桌面端拖下去。 */
function reportFailure(what, error) {
  try {
    console.error('[attachment-cleanup] ' + what + '：', error)
  } catch {
    // console 也不可用时无计可施。
  }
}

return {
  // 测试出口：只供 test/ 断言结构与纯逻辑用，运行期不要读它。
  __internals: { reminderOf, ReminderCard, ReminderToast, TOAST_SLOT, TOAST_ID, TOAST_ORDER, TOAST_PATH },
  // 服务是否在 `ctx` 上由 inject 决定。本包只用槽位注册这一项；`slots` 来自
  // `@deepseek-ai/dsh-client-ui-layout`（已写在 package.json 的 dsh.client.inject 里）。
  inject: ['slots'],
  apply(ctx) {
    // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
    // 任何意外都只降级成「提醒卡片不出现」，绝不连坐宿主（AGENTS.md 客户端红线 1）。
    try {
      const slots = ctx && ctx.slots
      // 取不到槽位就静默跳过：提醒少一张卡片不算故障，值不得让它变成一条启动错误。
      if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return

      // 组件必须是稳定标识符（这里是函数声明）：内联箭头每次渲染都是新类型，
      // React 会整棵卸载重挂（客户端红线 4）。
      slots.inject(TOAST_SLOT, () => {
        // 注册回调可能延后到父 slot 声明之后才执行，那时的异常已经不在上面那个 try 里。
        try {
          return slots.register({ name: TOAST_SLOT, id: TOAST_ID, order: TOAST_ORDER }, ReminderToast)
        } catch (error) {
          reportFailure('提醒卡片注册失败', error)
          return () => undefined
        }
      })
    } catch (error) {
      reportFailure('提醒卡片挂载失败', error)
    }
  },
}
