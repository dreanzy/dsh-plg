/**
 * 清理插件的浏览器半边，两件事：
 *
 * 1. 右下角一张提醒卡片（`shell.overlay`）；
 * 2. 插件页里的一块设置卡（`plugins.item`），读写同一份 Host 配置——与终端 `/settings` 同源。
 *
 * 设置卡的控件全部自绘：本仓库不许第三方插件 import primitives（无版本承诺，抛错会让整个
 * slot entry 空白）。读值用 `configForms.get(entryId)` 拿到的 `ConfigForm`，写值走它的 `mutate`，
 * revision 回传由它自己处理。
 *
 * 拼接位置：本文件在 `window.__ModuleLoader__.load` 的 factory 末尾，共享层的
 * `S` / `T` / `Button` / `post` / `h` / `useState` / `useEffect` 都已在作用域里。
 */

/** 挂载点、槽位 id 与排序。宿主按 id 去重、按 order 排，三样都是对外契约。 */
const TOAST_SLOT = 'shell.overlay'
const TOAST_ID = 'session-cleanup-reminder'
const TOAST_ORDER = 60

/** 服务端契约：POST 空对象，结论一律在信封里（`{ ok, value }` / `{ ok: false, error }`）。 */
const TOAST_PATH = '/api/session-cleanup/reminder'

/** 设置卡：挂到插件**详情页**（bundle 子页），不占插件列表。 */
const SETTINGS_SLOT = 'plugins.bundle.config'
/** keyed slot：`plugins.bundle.config` 的 key 是 bundle 的 npm 包名，不是 entry id。 */
const SETTINGS_KEY = '@dreanzy/dsh-session-cleanup'
/** configForms 的命名空间仍是 entry id。 */
const SETTINGS_ENTRY = 'session-cleanup'
const SETTINGS_ORDER = 60

/**
 * 服务端给的值 → 卡片要显示的东西；不该提醒时返回 null。
 *
 * `show` 由服务端算（两面都到期时取天数更大的那条），客户端只按它显示。文案缺失时
 * 也当不提醒——画一张没有字的卡片比不画更糟。
 */
function reminderOf(value) {
  if (value === null || typeof value !== 'object') return null
  const show = value.show
  if (show !== 'attachment' && show !== 'blank') return null
  const face = value[show]
  if (face === null || typeof face !== 'object' || face.prompt !== true) return null
  const text = typeof face.text === 'string' ? face.text.trim() : ''
  return text === '' ? null : { text, show }
}

/**
 * 卡片本身：只画「要提醒」这一个分支，不碰网络、不带状态。
 *
 * `CHIP_CSS` 与 `PANEL_CSS` 在这里各注入一次（红线 13）：关闭按钮是共享层的 `Button`、
 * 角上的 × 是 chip 形状的按钮，两套类名都定义在共享层样式表里。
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
      h('span', { key: 'hint', style: S.toastHint }, '在终端里运行 /sc 处理'),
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
        className: 'dsh-session-cleanup-chip',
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
 * `show` 为空、请求失败、`ok: false`、组件卸载后响应才到——提醒是附加信息，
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

/** 四个字段的显示名、类型与一句说明；顺序就是卡片里的顺序。 */
const FIELDS = [
  {
    path: 'candidateDays',
    label: '图片保留天数',
    hint: '超过这么多天没用过的图片，才会出现在可删列表里。',
    kind: 'number',
  },
  {
    path: 'blankDays',
    label: '空会话保留天数',
    hint: '打开后一直没聊过的会话，超过这么多天才算可删。',
    kind: 'number',
  },
  {
    path: 'attachmentRemind',
    label: '提醒我清理图片',
    hint: '到达保留天数时，在底栏和网页各提示一次。',
    kind: 'boolean',
  },
  {
    path: 'blankRemind',
    label: '提醒我清理空会话',
    hint: '有超过保留天数的空会话时，在底栏和网页各提示一次。',
    kind: 'boolean',
  },
]

/**
 * 一行：左边标题 + 说明，右边控件。
 *
 * 样式全部取共享层的 `S`（`scripts/client-shared/panel-base.js`）——那套取值是照官方设置页
 * 对齐过的（间距、圆角、开关尺寸）；上一版自写内联样式，所以看起来不像官方。
 * 控件仍自绘：第三方 bundle 不 import primitives（没有版本承诺，抛错会让整个 slot 空白）。
 */
function SettingsRow(props) {
  const { field, draft, onDraft } = props
  const value = draft[field.path]
  const control = field.kind === 'number'
    ? h('input', {
      type: 'number',
      min: 0,
      max: 3650,
      step: 1,
      style: { ...S.input, flex: '0 0 108px', minWidth: '108px', textAlign: 'right' },
      value: value === undefined ? '' : String(value),
      onChange: (event) => onDraft(field.path, Number(event.target.value)),
    })
    // 开关照官方：36×20 的胶囊 + 16px 圆钮，取 `S.sw` / `S.knob`，不自造。
    : h(
      'button',
      {
        type: 'button',
        style: S.sw(value === true, false),
        role: 'switch',
        'aria-checked': value === true ? 'true' : 'false',
        title: field.label,
        onClick: () => onDraft(field.path, value !== true),
      },
      h('span', { key: 'knob', style: S.knob(value === true) }),
    )
  return h(
    'div',
    { style: S.row },
    h(
      'div',
      { style: S.rowMain },
      h('div', { style: { ...S.title, fontSize: '13px', fontWeight: 500 } }, field.label),
      h('div', { style: { ...S.rowDesc, whiteSpace: 'normal', overflow: 'visible' } }, field.hint),
    ),
    control,
  )
}

/** 插件页传下来的是 `{ state, mutate }`，`configForms` 给的是 `ConfigForm`；两种都适配。 */
function adaptForm(form) {
  if (form && typeof form.getSnapshot === 'function' && typeof form.subscribe === 'function') {
    return {
      snapshot: () => form.getSnapshot(),
      subscribe: (callback) => form.subscribe(callback),
      mutate: (ops) => form.mutate(ops),
    }
  }
  if (form && typeof form.mutate === 'function') {
    const state = form.state || { status: 'ready', value: {}, writable: true }
    return {
      snapshot: () => state,
      subscribe: () => () => undefined,
      mutate: (ops) => form.mutate(ops),
    }
  }
  return null
}

/** apply 期拿到的 form；插件页没有把 form 传进来时用它兜底。 */
let servedForm = null

/**
 * 插件详情页的设置卡：读配置快照，暂存草稿，保存时一次 `mutate`。
 *
 * 三条降级：拿不到 form、`status !== 'ready'`、`writable === false`——都只读展示或说明，
 * 绝不抛错（这里的异常会让整个 slot entry 空白）。
 */
function SettingsCard(props) {
  const adapted = adaptForm((props && props.form) || servedForm)
  if (adapted === null) return null
  // 不用惰性初值：测试用的假 React 不会执行函数形式的 initialState，而真实 React 里
  // 这里每帧调用一次 snapshot() 也无副作用（useState 只取首次值）。
  const initial = adapted.snapshot()
  const [snapshot, setSnapshot] = useState(initial)
  const [draft, setDraft] = useState({ ...(initial.value || {}) })
  const [note, setNote] = useState('')

  useEffect(() => {
    let alive = true
    const off = adapted.subscribe(() => {
      if (!alive) return
      const next = adapted.snapshot()
      setSnapshot(next)
      setDraft({ ...(next.value || {}) })
    })
    return () => {
      alive = false
      if (typeof off === 'function') off()
    }
  }, [])

  const status = snapshot.status
  if (status !== 'ready') {
    return h('div', { style: S.empty, 'aria-busy': 'true' },
      status === 'unavailable' ? '设置不可用' : '正在读取设置…')
  }
  if (snapshot.writable === false) {
    return h('div', { style: S.empty }, '这份配置由上层覆盖，插件页里改不了')
  }

  /** 有改动才允许保存：官方的保存按钮在未改动时是灰的、点不动。 */
  const changed = FIELDS.filter((field) => draft[field.path] !== undefined
    && draft[field.path] !== (snapshot.value || {})[field.path])
  const dirty = changed.length > 0

  const save = () => {
    const ops = []
    for (const field of FIELDS) {
      const next = draft[field.path]
      if (next === undefined) continue
      const current = (snapshot.value || {})[field.path]
      if (next === current) continue
      ops.push({ op: 'set', path: [field.path], value: next })
    }
    if (ops.length === 0) {
      setNote('没有改动')
      return
    }
    // revision 不传：由 ConfigForm 用当前快照的 revision 兜住，不会踩到别人的写。
    Promise.resolve(adapted.mutate(ops)).then(
      (ok) => setNote(ok === false ? '保存失败' : '已保存'),
      () => setNote('保存失败'),
    )
  }

  const onDraft = (path, value) => {
    setDraft((previous) => ({ ...previous, [path]: value }))
    setNote('')
  }

  // 外壳用共享层的分组样式（圆角 8、1px 边框），与官方详情页里的配置块同形。
  // 按钮颜色全在 `PANEL_CSS` 的类里，所以这张卡必须自己注入一次样式表——
  // 上一版只在提醒卡片里注入，没有提醒时这里就退化成「浅底 + 深边框」的裸按钮。
  return h(
    'div',
    { style: S.group },
    h('style', { key: 'sheets' }, CHIP_CSS + PANEL_CSS),
    h(
      'div',
      { style: { ...S.groupHead, cursor: 'default' } },
      h('span', { key: 'name', style: S.groupName }, '设置'),
      h('span', { key: 'note', style: S.hint }, '终端 /settings 里改的是同一份值'),
    ),
    ...FIELDS.map((field) => h(SettingsRow, { key: field.path, field, draft, onDraft })),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', padding: '8px 10px', borderTop: '1px solid ' + T.border } },
      h('span', { key: 'note', style: S.hint }, dirty ? '' : (note === '' ? '没有改动' : note)),
      // 未改动：灰底、不可点（官方 `button-primary-fill` 的禁用态观感）。改动后切回实心主按钮。
      h(Button, {
        key: 'save',
        variant: 'primary',
        disabled: !dirty,
        onClick: save,
        title: dirty ? '保存' : '没有改动',
        style: dirty
          ? undefined
          : {
            background: 'var(--dsw-alias-label-tertiary, #b9b9b9)',
            color: 'var(--dsw-alias-label-primary-foreground, #fff)',
            cursor: 'not-allowed',
          },
      }, '保存'),
    ),
  )
}
/** 只 `console.error`，绝不外抛：这里的失败不该把整个桌面端拖下去。 */
function reportFailure(what, error) {
  try {
    console.error('[session-cleanup] ' + what + '：', error)
  } catch {
    // console 也不可用时无计可施。
  }
}

return {
  // 测试出口：只供 test/ 断言结构与纯逻辑用，运行期不要读它。
  __internals: {
    reminderOf,
    ReminderCard,
    ReminderToast,
    SettingsCard,
    SettingsRow,
    TOAST_SLOT,
    TOAST_ID,
    TOAST_ORDER,
    TOAST_PATH,
    SETTINGS_SLOT,
    SETTINGS_KEY,
    SETTINGS_ENTRY,
  },
  // `slots` 来自 dsh-client-ui-layout，`configForms` 来自 dsh-client-ui-settings；两者都写在
  // package.json 的 dsh.client.inject 里。缺 configForms 时设置卡不注册，提醒卡片照常。
  inject: ['slots', 'configForms'],
  apply(ctx) {
    // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
    // 任何意外都只降级成「不出现」，绝不连坐宿主（AGENTS.md 客户端红线 1）。
    try {
      const slots = ctx && ctx.slots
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

      // 设置卡：挂到插件详情页（bundle 子页）。页面不传 form，自己从 configForms 取。
      const configForms = ctx && ctx.configForms
      if (!configForms || typeof configForms.get !== 'function' || typeof configForms.whileServed !== 'function') return
      const form = configForms.get(SETTINGS_ENTRY)
      if (!form) return
      servedForm = form
      const stop = configForms.whileServed([SETTINGS_ENTRY], () => slots.inject(SETTINGS_SLOT, () => {
        try {
          return slots.register({
            name: SETTINGS_SLOT,
            key: SETTINGS_KEY,
            order: SETTINGS_ORDER,
            label: '设置',
            // `view: 'page'` 让页面按「自带保存控件的表单」渲染（见 ui-plugin-manager README）。
            view: 'page',
            inject: () => ['configForms'],
          }, SettingsCard)
        } catch (error) {
          reportFailure('设置卡注册失败', error)
          return () => undefined
        }
      }))
      if (typeof ctx.effect === 'function') ctx.effect(() => stop)
    } catch (error) {
      reportFailure('挂载失败', error)
    }
  },
}
