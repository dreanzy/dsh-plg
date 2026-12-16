    const PANEL_ID = 'mcp-pack'
    const CHIP_ID = 'mcp-pack-chip'
    const MODAL_ID = 'mcp-pack-chip-modal'
    const TITLE = 'MCP Pack'
    /** 外壳注册设置页分区时读它；组件本身留在本域闭包里。 */
    let __settingsView = null
    /** 外壳渲染合并弹层时把本域的 host 交出去（只有 model 的弹层用它）。 */
    let __chipHost = null

    /** 官方每台服务器的加载方式：eager=常驻，on-demand=按需。 */
    const TOOL_LOADING_OPTIONS = [
      { value: 'eager', label: '常驻' },
      { value: 'on-demand', label: '按需' },
    ]
    /** 新增服务器默认走官方按需加载。 */
    const DEFAULT_TOOL_LOADING = 'on-demand'

    /** 保存成功后说明哪些凭据被自动写入/更新/复用（只含引用名，不含值）。 */
    function credentialNotice(credentials) {
      if (!Array.isArray(credentials) || credentials.length === 0) return ''
      const pick = (action) => credentials.filter((item) => item && item.action === action && typeof item.ref === 'string').map((item) => item.ref)
      const added = pick('added')
      const updated = pick('updated')
      const reused = pick('reused')
      const parts = []
      if (added.length > 0) parts.push('已写入官方凭据存储（.credentials.yaml 的 refs）：' + added.join('、'))
      if (updated.length > 0) parts.push('已更新凭据：' + updated.join('、'))
      if (reused.length > 0) parts.push('复用已有同值凭据：' + reused.join('、'))
      if (parts.length === 0) return ''
      return parts.join('；') + '。表单里的明文已自动改写成 ${credential:引用名}，不用手工编辑凭据文件。'
    }

    /**
     * chip 文字隐藏的断点。
     *
     * 宿主输入框底栏 `.row` 声明了 `container-type: inline-size`，并用
     * `@container (width <= 560px)` 控制这一带按钮的间距。跟随同一个断点，
     * chip 就和官方那几个按钮同步折叠，而不是各自算一套阈值。
     *
     * 用 CSS 容器查询而不是 JS 量宽：插槽把 chip 包在一个与它等宽的容器里，
     * 量父级永远偏小；往上找祖先又依赖具体层级，两种做法都会误判。
     */

    function McpChevron(props) {
      const open = props && props.open === true
      return h(
        'svg',
        {
          width: 10,
          height: 10,
          viewBox: '0 0 10 10',
          'aria-hidden': true,
          style: {
            flex: '0 0 auto',
            opacity: 0.65,
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 120ms ease',
          },
        },
        h('path', {
          d: 'M2.5 4L5 6.5L7.5 4',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          fill: 'none',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * 下拉选择器。
     *
     * `options` 是 `[{ value, label, disabled? }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */
    function McpPicker(props) {
      const [open, setOpen] = useState(false)
      const [hover, setHover] = useState(null)
      const boxRef = useRef(null)
      const options = Array.isArray(props.options) ? props.options : []
      let current = null
      for (const option of options) {
        if (option.value === props.value) current = option
      }
      const label = current === null ? props.placeholder || '' : current.label

      useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          const node = boxRef.current
          if (node && node.contains(event.target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open])

      return h(
        'div',
        { ref: boxRef, style: { position: 'relative', minWidth: props.minWidth || '120px' } },
        h(
          'button',
          {
            type: 'button',
            style: { ...S.pickerTrigger, ...(props.triggerStyle || {}) },
            title: props.title || label,
            'aria-haspopup': 'listbox',
            'aria-expanded': open,
            onClick: (event) => {
              event.stopPropagation()
              setOpen(!open)
            },
          },
          h('span', { style: S.pickerLabel }, label),
          h(McpChevron, { open: open }),
        ),
        open
          ? h(
              'div',
              { style: S.pickerMenu, role: 'listbox' },
              options.map((option) =>
                h(
                  'div',
                  {
                    key: option.value,
                    role: 'option',
                    'aria-selected': option.value === props.value,
                    'aria-disabled': option.disabled === true,
                    style:
                      option.disabled === true
                        ? { ...S.pickerItem(option.value === props.value, hover === option.value), opacity: 0.45, cursor: 'not-allowed' }
                        : S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
                      // 禁用项只是「还没选」的提示：点了不关闭浮层，也不回传值。
                      if (option.disabled === true) return
                      setOpen(false)
                      props.onChange(option.value)
                    },
                  },
                  h('span', { style: S.pickerLabel }, option.label),
                  option.value === props.value ? h('span', { style: { opacity: 0.9 } }, '✓') : null,
                ),
              ),
            )
          : null,
      )
    }

    function TextField(props) {
      const [text, setText] = useState(props.value)
      const focused = useRef(false)
      // Esc 是「放弃这一格」：blur 会紧跟着触发，得先立一个标记让那次 blur 不提交。
      const skip = useRef(false)
      useEffect(() => {
        if (!focused.current) setText(props.value)
      }, [props.value])
      const commit = () => {
        if (text === props.value) return
        // 提交被拒时把输入框退回外部值：否则被拒的文本留在框里，看着像已保存。
        const settled = props.onCommit(text)
        if (settled && typeof settled.then === 'function') {
          void settled.then((ok) => {
            if (ok === false) setText(props.value)
          })
        }
      }
      return h('input', {
        style: props.style || S.input,
        value: text,
        placeholder: props.placeholder,
        'aria-label': props.label,
        onChange: (event) => setText(event.target.value),
        onFocus: () => {
          focused.current = true
        },
        onBlur: () => {
          focused.current = false
          if (skip.current) {
            skip.current = false
            return
          }
          commit()
        },
        onKeyDown: (event) => {
          if (event.key === 'Enter') event.target.blur()
          if (event.key === 'Escape') {
            skip.current = true
            setText(props.value)
            event.target.blur()
          }
        },
      })
    }

    /**
     * MCP 用的图标：两条横排 + 左侧圆点，与 skill / plugin 的图标区分开。
     *
     * 输入的右侧一排 chip 只靠图标辨认，用同一组宫格会把「找 MCP 设置」变成逐个读文字。
     */
    function McpiIcon(props) {
      const size = props && props.size ? props.size : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('rect', { x: 2, y: 2.5, width: 12, height: 4, rx: 1, stroke: 'currentColor', strokeWidth: 1.4, fill: 'none' }),
        h('rect', { x: 2, y: 9.5, width: 12, height: 4, rx: 1, stroke: 'currentColor', strokeWidth: 1.4, fill: 'none' }),
        h('circle', { cx: 4.6, cy: 4.5, r: 1, fill: 'currentColor' }),
        h('circle', { cx: 4.6, cy: 11.5, r: 1, fill: 'currentColor' }),
      )
    }


    let requestSeq = 0
    const nextRequestId = () => {
      requestSeq += 1
      return requestSeq
    }

    /** 一次全量读取 + 一次写命令的落回。所有页面共用同一份视图。 */
    function useGlobalView() {
      const [state, setState] = useState({ loading: true, data: null })
      // 错误不跟 data 走：重读成功会把 data 里的错误一起清掉，提示就再也看不见了。
      const [errorState, setErrorState] = useState(null)

      const load = useCallback(async () => {
        const id = nextRequestId()
        try {
          const data = await api.global(env.sessionId)
          if (id !== requestSeq) return null
          setState({ loading: false, data: data })
          return data
        } catch (error) {
          if (id !== requestSeq) return null
          setErrorState(String(error.message || error))
          setState({ loading: false, data: null })
          return null
        }
      }, [])

      useEffect(() => {
        let alive = true
        const id = nextRequestId()
        setState((prev) => ({ loading: prev.data === null, data: prev.data }))
        // 面板可能被渲染在任意路由下，但这是一次显式的全量读取，不需要防抖。
        api.global(env.sessionId).then(
          (data) => {
            if (alive && id === requestSeq) setState({ loading: false, data: data })
          },
          (error) => {
            if (alive && id === requestSeq) {
              setErrorState(String(error.message || error))
              setState({ loading: false, data: null })
            }
          },
        )
        return () => {
          alive = false
        }
      }, [load])

      const run = useCallback(
        async (commands) => {
          const id = nextRequestId()
          try {
            const data = await api.apply(commands)
            // 写入成功是唯一该让旧错误消失的时刻。
            setErrorState(null)
            if (id === requestSeq) setState({ loading: false, data: data })
            // 绑定改了要把 chip 上的 pack 名一起更新：chip 直接读当前会话的工作区视图，
            // 与设置页之间没有通道，只能在这里主动重读一次。
            if (commands.some((command) => command.op === 'bind')) refreshChipName(env.sessionId)
            return true
          } catch (error) {
            if (id === requestSeq) setErrorState(String(error.message || error))
            await load()
            return false
          }
        },
        [load],
      )

      // 错误拆在外面，出口仍是 state.error：两处调用点一行都不用改。
      return {
        state: { loading: state.loading, data: state.data, error: errorState },
        run: run,
        reload: load,
        /** 把一次写盘返回的视图直接装进去：保存与试算返回的是同一种视图，不必再读一遍。 */
        accept: useCallback((data) => {
          nextRequestId()
          setErrorState(null)
          setState({ loading: false, data: data })
          refreshChipName(env.sessionId)
        }, []),
      }
    }

    /** 新建分组。组定义跨工作区共享，建一次处处可用。 */
    function GroupCreator(props) {
      const [name, setName] = useState('')
      const existing = Array.isArray(props.existing) ? props.existing : []
      const submit = () => {
        const trimmed = name.trim()
        if (trimmed === '') return
        /*
         * 重名在这里就拦住，而不是交给服务端拒绝。
         * 服务端也会拒（`applyToGroups` 里有校验），但那一步失败意味着整份 groups.json
         * 这次不应用——界面上表现为「点了新建，什么都没出现」，比当场说一句难懂得多。
         */
        if (existing.indexOf(trimmed) >= 0) {
          if (props.onReject) props.onReject('已存在同名分组：' + trimmed)
          return
        }
        props.onCreate(trimmed)
        setName('')
      }
      return h(
        'div',
        { style: { marginTop: '0', marginBottom: '8px' } },
        h(
          'div',
          { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('input', {
            style: { ...S.input, flex: '0 0 200px' },
            placeholder: '新分组名',
            value: name,
            onChange: (event) => setName(event.target.value),
            onKeyDown: (event) => {
              stopEscape(event)
              if (event.key === 'Enter') submit()
            },
          }),
          h(Button, { onClick: submit }, '新建分组'),
        ),
        // 说明单独占一行：与输入框、按钮挤在同一行时，它会被压成两行贴在按钮右边。
        h('div', { style: { ...S.hint, marginTop: '4px' } }, '分组对全部 pack 共享；这里改的是成员归属，不是开关。'),
      )
    }

    // ---------- 弹层 ----------


    /**
     * 策略文件的告警。
     *
     * 写入失败不再是错误信封：它和既有的读告警一样，跟着视图的 `warnings` 回来，
     * 所以面板得有一处能看见。默认折起只显示条数——正常情况一条都没有，出现时才
     * 占位置；展开才列出全文。
     */

    function ChipModal(props) {
      const open = props.open === true
      const sessionId = props.sessionId
      const [state, setState] = useState({ loading: false, error: null, data: null })
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        if (!open) return undefined
        // 居中模态只靠点遮罩退出会让人以为卡住了；Esc 是这类弹层的默认手势。
        const onKey = (event) => {
          if (event.key === 'Escape') props.onClose()
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [open, props.onClose])

      useEffect(() => {
        if (!open) return undefined
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        let alive = true
        setState((prev) => ({ loading: prev.data === null, error: null, data: prev.data }))
        api.workspace(sessionId).then(
          (data) => {
            if (alive) setState({ loading: false, error: null, data: data })
          },
          (error) => {
            if (alive) setState({ loading: false, error: String(error.message || error), data: null })
          },
        )
        return () => {
          alive = false
        }
      }, [open, sessionId])

      const preview = useCallback((commands) => api.apply(commands, sessionId, true), [sessionId])
      const applyCommands = useCallback((commands) => api.apply(commands, sessionId), [sessionId])
      const accept = useCallback((view) => {
        setState({ loading: false, error: null, data: view })
        chipName.set(view && view.packId !== DEFAULT_PACK_ID ? view.packName : null)
      }, [])
      const pending = usePending({ preview: preview, apply: applyCommands, onApplied: accept })

      /*
       * 弹层关掉就丢弃待保存改动——它与设置面板一样，只活在「这一次打开」里。
       * 用 ref 记上一次的开合：否则 open 为 false 的每次渲染都会 setEntries([])，
       * 而那个新数组引用会触发下一轮渲染，自己把自己点着。
       */
      const wasOpen = useRef(false)
      useEffect(() => {
        if (wasOpen.current && !open) pending.discard()
        wasOpen.current = open
      }, [open])

      if (!open) return null

      const base = state.data
      // 点一行只是入队：面板按试算视图显示「换过去之后长什么样」，点「保存」才真绑。
      const data = pending.preview.data !== null ? pending.preview.data : base

      // 生效的 pack 就是 default 时没有差异可言：整块只留一句说明。
      const usingDefault = data !== null && (data.binding === null || data.packId === DEFAULT_PACK_ID)
      // 差异由服务端算好：浏览器不再自己走一遍求值链。
      const rows = data !== null && !usingDefault && Array.isArray(data.diff) ? data.diff : []
      /** 试算后的绑定：点一行就会变成它，但还没保存。 */
      const bound =
        data !== null && data.binding !== null && hasPack(data.packs, data.binding) ? data.binding : DEFAULT_PACK_ID
      /*
       * 真实绑定另算一份。
       *
       * 「当前」必须标在真正生效的那一张上：如果跟着试算视图走，点一下就会把新选的那张
       * 标成「当前」，而 chip 上的名字还没变——两处说法打架。
       */
      const committed =
        base !== null && base.binding !== null && hasPack(base.packs, base.binding) ? base.binding : DEFAULT_PACK_ID

      const bindTo = (packId) => {
        const cwd = base !== null ? base.cwd : null
        if (typeof cwd !== 'string' || cwd === '') return
        pending.push([{ op: 'bind', cwd: cwd, packId: packId === DEFAULT_PACK_ID ? null : packId }])
      }

      const commit = () => {
        if (busy) return
        setBusy(true)
        pending.commit().then(
          () => setBusy(false),
          () => setBusy(false),
        )
      }

      return h(
        'div',
        { style: S.modalBack, onClick: props.onClose },
        h(
          'div',
          { style: S.modal, onClick: (event) => event.stopPropagation() },
          // 弹层与设置页是两个挂载点：PANEL_CSS 必须在这里再注入一次，
          // 否则按钮只剩内联尺寸，边框与底色落回浏览器默认（看起来就是一条黑框）。
          h('style', { key: 'panel-css' }, PANEL_CSS),
          // 外壳把四域 tab 塞进来：弹层仍是本域那一份，只是顶上多一排切换。
          props.header === undefined ? null : props.header,
          // 插件名常驻在标题上方：这一排 chip 只靠图标区分，弹层里不写明是哪个插件，
          // 从图标点进来的人会先愣一下。
          props.header === undefined ? h('div', { style: { ...S.hint, fontSize: '11px' } }, TITLE) : null,
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: '10px', marginTop: '2px' } },
            props.header === undefined ? h('div', { style: S.title }, data === null ? '读取中' : usingDefault ? '默认' : data.packName) : null,
            h('span', { style: { ...S.hint, marginLeft: 'auto' } }, '当前工作区'),
          ),
          state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,
          h(Warnings, { warnings: data === null ? null : data.warnings }),
          data === null
            ? h('div', { style: S.empty }, state.loading ? '加载中…' : '读不到当前工作区')
            : h(
                'div',
                { style: { marginTop: '10px' } },
                usingDefault
                  ? h('div', { style: S.hint }, '这个目录没有指定 pack，按默认运行。')
                  : h(
                      'div',
                      null,
                      h('div', { style: { ...S.hint, marginBottom: '4px' } }, '与默认相比'),
                      rows.length === 0
                        ? h('div', { style: S.hint }, '没有任何改动。')
                        : rows.map((row) =>
                            h(
                              'div',
                              {
                                key: row.key,
                                style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px' },
                              },
                              h(
                                'span',
                                {
                                  style: row.isGroup
                                    ? { ...S.rowMain, fontWeight: 600, color: T.text }
                                    : { ...S.rowMain, ...S.rowName },
                                },
                                row.name,
                              ),
                              h(
                                'span',
                                { style: row.on ? S.badge : { ...S.badge, color: T.text } },
                                row.on ? '开' : '关',
                              ),
                            ),
                          ),
                    ),
                h(
                  'div',
                  { style: { ...S.hint, marginTop: '14px', marginBottom: '6px' } },
                  '换一张 pack：点一行就预览它对这个目录的影响，保存后才生效',
                ),
                // 平铺全部 pack 而不是「当前值 + 下拉」：下拉要先展开才看得全，
                // 而这里的选择本来就是「挨个看看别人是什么样」。
                data.packs.map((entry) =>
                  h(
                    'div',
                    {
                      key: entry.id,
                      className: '__PREFIX__-row dsh-mcp-pack-row',
                      'data-state':
                        entry.id === committed ? 'current' : entry.id === bound ? 'pending' : undefined,
                      style: {
                        ...S.packRow,
                        borderColor: entry.id === bound || entry.id === committed ? T.borderStrong : T.border,
                      },
                      onClick: () => bindTo(entry.id),
                    },
                    h('span', { style: S.groupName }, entry.id === DEFAULT_PACK_ID ? '默认' : entry.name),
                    // 「当前」标在真正生效的那张上；点了一张还没保存的，标「待保存」。
                    entry.id === committed
                      ? h('span', { style: { ...S.hint, marginLeft: 'auto' } }, '当前')
                      : entry.id === bound
                        ? h('span', { style: { ...S.hint, marginLeft: 'auto' } }, '待保存')
                        : null,
                  ),
                ),
                h(
                  'div',
                  { style: { ...S.hint, marginTop: '6px' } },
                  '保存后，这个目录里已开着的会话也会在下一个回合边界重新求值。',
                ),
              ),
          /*
           * 底栏：左「关闭」固定不动，右侧才是待保存信息与「撤销 / 保存」。
           * 关闭按钮的位置不能随待保存状态左右横跳——那等于每次都要重新找它。
           */
          h(
            'div',
            { style: S.bottomBar },
            h(Button, { variant: 'quiet', onClick: props.onClose }, '关闭'),
            h(PendingBar, {
              inline: true,
              count: pending.count,
              error: pending.preview.error,
              busy: busy || pending.preview.loading,
              onUndo: pending.undo,
              onDiscard: pending.discard,
              onCommit: commit,
            }),
          ),
        ),
      )
    }

    // ---------- 设置页 ----------

    function SettingRow(props) {
      return h(
        'div',
        { style: S.settingRow },
        h(
          'div',
          { style: { flex: '1 1 auto', minWidth: 0 } },
          h('div', { style: { color: T.text, fontSize: '13px' } }, props.label),
          props.hint ? h('div', { style: { color: T.dim, fontSize: '11px', marginTop: '2px' } }, props.hint) : null,
        ),
        h(Switch, { on: props.on, onChange: props.onChange }),
      )
    }

    /** 设置页的四页，顺序固定：MCP → 分组 → 分包 → 工作区。 */
    const TABS = [
      { value: 'servers', label: 'MCP' },
      { value: 'groups', label: '分组' },
      { value: 'packs', label: '分包' },
      { value: 'workspace', label: '工作区' },
    ]

    /**
     * 设置 → MCP Pack。
     *
     * 四页：MCP 管官方 mcp-manager 的服务器（定义、全局开关、toolLoading），分组管
     * 结构（行与分组），分包管 pack 名册与包内工作区开关，工作区管目录到 pack 的绑定。
     * 「当前页」与「默认页」是两件事：切页只改当前页，打开设置时落在哪一页由顶部那组
     * 选项写盘（`ui.defaultTab`）——两者混成一个状态时，「临时看一眼分包」会顺手改掉
     * 用户的默认页。
     *
     * 开关、绑定、归属、改名一律先入队（`usePending`），点「保存」才整批写盘；
     * 删除是当场写盘的例外。
     */
    function SettingsPanel(props) {
      const host = props.host
      const view = useGlobalView()
      const { state, run, accept } = view
      // 当前页只由分页按钮切；初值取 `ui.defaultTab`，之后不再跟随任何外部请求。
      const [tab, setTab] = useState(null)
      const [diag, setDiag] = useState(null)
      const [busy, setBusy] = useState(false)

      /** 自检快照在服务器增删或重启之后要重读，否则只能重开面板才看到变化。 */
      const reloadDiag = useCallback(() => {
        api.diag().then(
          (value) => setDiag(value),
          () => setDiag(null),
        )
      }, [])

      useEffect(() => {
        let alive = true
        api.diag().then(
          (value) => {
            if (alive) setDiag(value)
          },
          () => {
            if (alive) setDiag(null)
          },
        )
        return () => {
          alive = false
        }
      }, [])

      // 自检快照含工具清单，序列化不便宜；它只随 diag 变化，不该每次渲染重做一遍。
      const diagText = useMemo(() => (diag === null ? '' : JSON.stringify(diag, null, 2)), [diag])
      const diagLabel = diag === null ? '运行期自检' : '运行期自检（已采集）'

      const preview = useCallback((commands) => api.apply(commands, undefined, true), [])
      const apply = useCallback((commands) => api.apply(commands), [])
      const pending = usePending({ preview: preview, apply: apply, onApplied: accept })
      const [notice, setNotice] = useState(null)

      /**
       * 入队并清掉上一条提示。
       *
       * 提示不自动消失：它是「删除把你没保存的改动带走了」这句唯一交代，
       * 用户可能正切页、正滚列表，4 秒后就看不见等于没说。
       * 下一次真的改动时它自然让位。
       */
      const enqueue = (commands) => {
        setNotice(null)
        pending.push(commands)
      }

      /** 当场说一句：用于重名这类「点了但没生效」的情况。 */
      const notify = (text) => setNotice(text)

      /**
       * 删除是当场写盘的：队列里引用被删对象的命令先剔掉，再写。
       * 丢掉条数要说出来——无声丢改动比丢改动本身更糟。
       */
      const deleteWith = (what, predicate, commands) => {
        const removed = pending.drop(predicate)
        run(commands).then(() => {
          // 写盘换了 base，手里那份试算必然过时：先丢掉，面板立刻回落到新的真实视图，
          // 再按新 base 重算。否则被删的对象会多留一次往返的时间，看起来就是「点了没反应」。
          pending.resetPreview()
          pending.refresh()
        })
        setNotice(removed > 0 ? '已删除「' + what + '」，并丢弃对它的 ' + removed + ' 项未保存改动' : null)
      }

      /** 引用某个分组的待保存命令：改它的名、给它设组级开关、把行归到它。 */
      const groupDeps = (groupId) => (command) => {
        if (command.op === 'packGroup' || command.op === 'renameGroup') return command.groupId === groupId
        if (command.op === 'assign') return command.groupId === groupId
        return false
      }

      /**
       * 引用某张 pack 的待保存命令：改名、行级/组级开关、绑定到它。
       *
       * `duplicatePack` 的 packId 是**源**，不是目标：副本一旦生成就与原 pack 无关，
       * 删掉源不该顺手取消「复制它」这条命令。
       */
      const packDeps = (packId) => (command) => command.op !== 'duplicatePack' && command.packId === packId

      /** 引用某一行的待保存命令：行级开关、归属。托管定义删掉后这些命令落不了地。 */
      const rowDeps = (rowKey) => (command) => {
        if (command.op === 'packRow') return command.rowKey === rowKey
        if (command.op === 'assign') return command.rowKey === rowKey
        return false
      }

      const base = state.data
      // 有待保存改动时，面板按「试算视图」渲染；否则就是真实视图。
      const data = pending.preview.data !== null ? pending.preview.data : base
      const ui = uiOf(data)
      const current = tab !== null ? tab : ui.defaultTab

      if (state.loading) return h('div', { style: S.hint }, '加载中…')
      if (!data) return h('div', { style: S.error }, state.error || '读取失败')
      const availability = data.availability && typeof data.availability === 'object' ? data.availability : null
      // 官方 mcp-manager 不可用时不渲染任何服务器/开关编辑，只给原因。
      if (availability !== null && availability.ok === false) {
        const reason =
          typeof availability.reason === 'string' && availability.reason !== '' ? availability.reason : '未知原因'
        return h(
          'div',
          { style: { fontSize: '13px', color: T.text } },
          h('style', { key: 'panel-css' }, PANEL_CSS),
          props?.embedded === true ? null : h('div', { style: S.title }, TITLE),
          h(
            'div',
            { style: { ...S.probeWarn, marginTop: '10px' } },
            'MCP 域不可用：需要官方 MCP manager。',
            h('div', { style: { marginTop: '4px', wordBreak: 'break-word' } }, '原因：' + reason),
          ),
        )
      }

      const commit = () => {
        if (busy) return
        setBusy(true)
        pending.commit().then(
          () => setBusy(false),
          () => setBusy(false),
        )
      }

      return h(
        'div',
        { style: { fontSize: '13px', color: T.text } },
        h('style', { key: 'panel-css' }, PANEL_CSS),
        props?.embedded === true ? null : h('div', { style: S.title }, TITLE),

        h(
          'div',
          { style: { ...S.hint, marginTop: '8px' } },
          '一张 pack 只是一套具名的工作区开关策略：工作区绑到哪个 pack，就按哪套开关生效；未绑定按默认。加载方式（常驻/按需）是官方每台服务器配置里的 toolLoading，在「MCP」页查看和修改；分包只决定工作区开关。改动先攒着，点「保存」才写盘。',
        ),
        data.complete === false
          ? h(
              'div',
              { style: S.probeWarn },
              '官方 MCP manager 清单不完整或不可用：列表可能缺少服务器。这里的开关只对已经列出的服务器生效，不会抹掉未列出的决定。',
            )
          : null,
        h(Warnings, { warnings: data.warnings }),
        h(StaleKeys, {
          entries: Array.isArray(data.stale) ? data.stale : [],
          onClear: (commands) => enqueue(commands),
        }),

        h(
          'div',
          { style: { ...S.bar, marginTop: '10px', marginBottom: '0' } },
          h('span', { style: S.hint }, '打开设置时默认显示'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '120px' } },
            h(McpPicker, {
              value: ui.defaultTab,
              options: TABS.map((entry) => ({ value: entry.value, label: entry.label })),
              onChange: (next) => run([{ op: 'defaultTab', value: next }]),
            }),
          ),
        ),
        // 与「默认显示」同属「打开设置就能看到」的全局项，不挂在某一页下面：
        // 挂在分包页时用户找不到它，而它管的是输入框右侧那个入口。
        h(
          'div',
          { style: { marginTop: '2px' } },
          h(SettingRow, {
            label: '在输入框右侧显示入口',
            hint: '关掉后合并 chip 里不再出现 MCP 那一段；三个域全关掉才隐藏入口。立刻生效。',
            on: ui.showChip,
            onChange: (value) =>
              run([{ op: 'showChip', value: value }]).then((ok) => {
                if (!ok) return
                // 合并 chip 由外壳管：它重新读三个开关，决定文案里出现哪几段。
                // `ctx` 是四域共用的那一个，外壳在上面挂了 `__spacePack`。
                ctx.__spacePack?.refreshChip?.()
              }),
          }),
        ),
        h('div', { style: { marginTop: '10px' } }, h(Segmented, { value: current, onChange: setTab, options: TABS })),
        state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,
        current === 'groups'
          ? h(
              'div',
              null,
              h(GroupsPage, {
                data: data,
                base: base,
                queue: enqueue,
                pending: pending,
                notify: notify,
                onDeleteGroup: (groupId, name) =>
                  deleteWith(name, groupDeps(groupId), [{ op: 'deleteGroup', groupId: groupId }]),
              }),
            )
          : null,
        current === 'servers'
          ? h(
              'div',
              null,
              h(ServersBlock, {
                data: data,
                reload: view.reload,
                pending: pending,
                reloadDiag: reloadDiag,
              }),
              h(RowsBoard, {
                data: data,
                base: base,
                queue: enqueue,
                pending: pending,
                notify: notify,
                rowDeps: rowDeps,
                reload: view.reload,
                reloadDiag: reloadDiag,
              }),
            )
          : null,
        current === 'packs'
          ? h(PackSettings, {
              data: data,
              base: base,
              queue: enqueue,
              pending: pending,
              notify: notify,
              onDeletePack: (packId, name) =>
                deleteWith(name, packDeps(packId), [{ op: 'deletePack', packId: packId }]),
            })
          : null,
        current === 'workspace'
          ? h(WorkspacePage, {
              data: data,
              base: base,
              queue: enqueue,
              pending: pending,
              host: host,
            })
          : null,

        // 运行期自检放页面最末：只在排查时看，顶在标题下面会把正文挤下去。
        h(
          'details',
          { style: { margin: '20px 0 0', borderTop: '1px solid ' + T.border, paddingTop: '10px' } },
          h('summary', { style: { ...S.hint, cursor: 'pointer' } }, diagLabel),
          h(
            'pre',
            {
              style: {
                fontSize: '11px',
                color: T.dim,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                marginTop: '6px',
                maxHeight: '220px',
                overflow: 'auto',
              },
            },
            diagText || '读取中…',
          ),
        ),
        /*
         * 底部停靠区：提示在上、待保存条在下，两行一起贴住底边。
         *
         * 提示原先放在标题下面，滚到分包页中段就看不见了——而它讲的正是「删除把你
         * 没保存的改动带走了」这种当场必须知道的事。停靠区两行都常驻，谁在谁在。
         */
        notice !== null || pending.count > 0
          ? h(
              'div',
              { style: S.dock },
              notice !== null
                ? h(NoticeBar, { text: notice, onClose: () => setNotice(null) })
                : null,
              h(PendingBar, {
                count: pending.count,
                error: pending.preview.error,
                busy: busy || pending.preview.loading,
                onUndo: pending.undo,
                onDiscard: pending.discard,
                onCommit: commit,
              }),
            )
          : null,
      )
    }

    /** 批量归组下拉里的「还没选」哨兵：得是一个既不是分组 id、也不是 `''` 的值。 */
    const BULK_NONE = '__bulk_none'

    /**
     * 「分组」页：只做结构，不做策略。
     *
     * 按分组折叠展示成员，展开后在行内直接改归属；工作区开关不在这里——它们属于 pack，
     * 由「分包」页按 pack 设置；加载方式在「MCP」页每台服务器配置里改。一页只做一件事，
     * 否则同一个开关会有两个入口。
     *
     * 顺序是「新建 → 搜索 → 列表」：新建入口在列表底下时，用户要滚到最底才看得见。
     * 搜索同时匹配分组名——搜「数据库」多半是想找那一组，而不是名字里恰好含这三个
     * 字的行，所以组名命中时整组保留。
     */
    function GroupsPage(props) {
      const data = props.data
      const base = props.base || props.data
      const queue = props.queue
      const pending = props.pending || { count: 0, keys: new Set() }
      const frozen = pending.count > 0
      const [query, setQuery] = useState('')
      const [collapsed, setCollapsed] = useState({})
      const [editing, setEditing] = useState(null)
      /** 批量归组的目标分组；`null` 表示还没选，`''` 表示未分组。 */
      const [bulkGroup, setBulkGroup] = useState(null)

      const rows = rowsOf(data)
      const groups = groupsOf(data)
      const registry = groups.groups
      const needle = query.trim().toLowerCase()
      /*
       * 磁盘上真实存在的分组 id。
       *
       * 刚新建、还没保存的分组只在试算视图里，磁盘上没有实体：给它删除按钮只会得到
       * 一条「不存在，已忽略」的告警，而那条「新建」命令还留在队列里。这类行改成
       * 禁用删除并说明「用撤销撤回新建」。
       */
      const realGroupIds = new Set((base.groups ? base.groups.groups : []).map((group) => group.id))

      const buckets = useMemo(() => {
        const matchRow = (row) =>
          needle === ''
            ? true
            : (rowNameOf(row) + ' ' + rowKeyOf(row)).toLowerCase().indexOf(needle) >= 0
        const byId = new Map()
        const loose = []
        for (const row of rows) {
          // 悬空引用由宿主归一成 null，这里拿到的 gid 一定在注册表里。
          const gid = groupIdOf(row)
          if (gid === null) {
            if (matchRow(row)) loose.push(row)
            continue
          }
          if (!byId.has(gid)) byId.set(gid, [])
          byId.get(gid).push(row)
        }
        const byName = (a, b) => rowNameOf(a).localeCompare(rowNameOf(b), 'zh') || rowKeyOf(a).localeCompare(rowKeyOf(b))
        /*
         * 待保存期间冻结排序：分组按**改动前**的名字排。
         *
         * 不能直接按新名字排：改完名的那一组会立刻跳到新位置，下一次点击就落在别的组上。
         * 也不能按 `base` 数组的原始位置排——列表平时是按名字排的，两者顺序本来就不同，
         * 那样一进入待保存状态反而会重排一次（第一版就是这么错的）。
         * 正确的冻结是「沿用改动前的排序键」：组 id 与行键都不变，只有分组名要回溯。
         */
        const baseGroupName = frozenGroupNames(base, frozen)
        const sortGroups = (list) =>
          list.slice().sort((a, b) => {
            const left = frozen && baseGroupName.has(a.id) ? baseGroupName.get(a.id) : a.name
            const right = frozen && baseGroupName.has(b.id) ? baseGroupName.get(b.id) : b.name
            return String(left).localeCompare(String(right), 'zh')
          })
        // 未分组恒在最上：新发现的行先落这里，用户第一眼要看到的就是它。
        const out = [{ id: null, name: '未分组', rows: loose.sort(byName) }]
        for (const group of sortGroups(registry)) {
          const members = byId.get(group.id) || []
          const groupHit = needle !== '' && group.name.toLowerCase().indexOf(needle) >= 0
          out.push({
            id: group.id,
            name: group.name,
            rows: (groupHit ? members : members.filter(matchRow)).sort(byName),
          })
        }
        return out
      }, [rows, registry, needle, base, frozen])

      const searching = needle !== ''
      const total = buckets.reduce((sum, bucket) => sum + bucket.rows.length, 0)
      /** 当前筛选命中的行（跨分组拍平），批量归组的对象。 */
      const matched = buckets.reduce((list, bucket) => list.concat(bucket.rows), [])
      const assignTo = (row, groupId) =>
        queue([{ op: 'assign', rowKey: rowKeyOf(row), groupId: groupId === '' ? null : groupId }])
      // 一批 assign 走同一次请求：逐个发在几十行时会被乱序返回的响应来回覆盖。
      const assignAll = () => {
        if (matched.length === 0) return
        queue(
          matched.map((row) => ({
            op: 'assign',
            rowKey: rowKeyOf(row),
            groupId: bulkGroup === '' ? null : bulkGroup,
          })),
        )
      }
      const bulkReady = bulkGroup !== null && matched.length > 0

      /** 改名：重名在这里先拦，别留给服务端拒掉整份 groups.json。 */
      const renameGroup = (groupId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        const clash = registry.some((group) => group.id !== groupId && group.name === trimmed)
        if (clash) {
          // 「点了但没生效」必须当场说一句，否则界面上就是什么都没发生。
          if (props.notify) props.notify('已存在同名分组：' + trimmed)
          return
        }
        queue([{ op: 'renameGroup', groupId: groupId, name: trimmed }])
      }

      return h(
        'div',
        { style: { marginTop: '12px' } },
        h(
          'div',
          { style: { ...S.hint, marginBottom: '6px' } },
          '点分组展开成员，在行内直接改归属。工作区开关去「分包」页按 pack 设置；加载方式在「MCP」页每台服务器配置里改。',
        ),
        h(GroupCreator, {
          onCreate: (name) => queue([{ op: 'createGroup', name: name }]),
          existing: registry.map((group) => group.name),
          onReject: props.notify,
        }),
        h(
          'div',
          { style: S.bar },
          h('input', {
            style: S.input,
            placeholder: '搜索 server 名或分组名',
            value: query,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: stopEscape,
          }),
          h('span', { style: S.hint }, total + ' 行'),
        ),
        h(
          'div',
          { style: { ...S.bar, marginTop: '0' } },
          h('span', { style: S.hint }, '把当前 ' + matched.length + ' 行归到'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '130px' } },
            h(McpPicker, {
              value: bulkGroup === null ? BULK_NONE : bulkGroup,
              options: [
                { value: BULK_NONE, label: '选择分组…', disabled: true },
                { value: '', label: '未分组' },
                ...registry.map((group) => ({ value: group.id, label: group.name })),
              ],
              onChange: (next) => setBulkGroup(next),
            }),
          ),
          h(
            Button,
            {
              onClick: assignAll,
              disabled: !bulkReady,
            },
            '应用',
          ),
        ),
        buckets.map((bucket) => {
          const key = bucket.id === null ? '__loose' : bucket.id
          // 组一多，全展开会把列表拉成长条：未分组默认展开，其余默认折叠。
          // 搜索时按「这一组有没有命中」决定展开，否则要么摊出一片「（空）」，
          // 要么把命中藏起来。
          const isCollapsed = searching
            ? bucket.rows.length === 0
            : collapsed[key] === undefined
              ? bucket.id !== null
              : collapsed[key] === true
          return h(
            'div',
            { key: key, style: S.group },
            h(
              'div',
              {
                style: S.groupHead,
                className: '__PREFIX__-row dsh-mcp-pack-row',
                'data-state':
                  bucket.id !== null && pending.keys.has('renameGroup:' + bucket.id) ? 'pending' : undefined,
                onClick: () => setCollapsed({ ...collapsed, [key]: !isCollapsed }),
              },
              h('span', { style: { opacity: 0.5, width: '12px' } }, isCollapsed ? '▸' : '▾'),
              // 未分组的 id 就是 null，与「没有在改名」共享同一个值，所以这里必须
              // 先判 bucket.id !== null，否则未分组一进来就被渲染成输入框。
              bucket.id !== null && editing === bucket.id
                ? h('input', {
                    autoFocus: true,
                    defaultValue: bucket.name,
                    style: S.groupInput,
                    onClick: (event) => event.stopPropagation(),
                    onBlur: (event) => {
                      const next = event.target.value
                      setEditing(null)
                      renameGroup(bucket.id, bucket.name, next)
                    },
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') event.target.blur()
                      if (event.key === 'Escape') {
                        // 不拦住冒泡，宿主的设置弹层会把这次 Esc 当成「关闭面板」。
                        event.stopPropagation()
                        event.target.value = bucket.name
                        event.target.blur()
                      }
                    },
                  })
                : h(
                    'span',
                    {
                      style: S.groupName,
                      title: bucket.id !== null ? '双击改名' : '',
                      // 双击即改名：改名的常见入口就是「看见名字想改」，不必先去点按钮。
                      onDoubleClick:
                        bucket.id !== null
                          ? (event) => {
                              event.stopPropagation()
                              setEditing(bucket.id)
                            }
                          : undefined,
                    },
                    bucket.name,
                  ),
              h('span', { style: S.badge }, bucket.rows.length + ' 行'),
              bucket.id !== null && editing !== bucket.id
                ? h(
                    Button,
                    {
                      title: '重命名分组',
                      onClick: (event) => {
                        event.stopPropagation()
                        setEditing(bucket.id)
                      },
                    },
                    '编辑',
                  )
                : null,
              bucket.id !== null
                ? realGroupIds.has(bucket.id)
                  ? h(ConfirmButton, {
                      title: '删除分组（成员回到未分组，不可撤销）',
                      onConfirm: () => props.onDeleteGroup(bucket.id, bucket.name),
                    })
                  : h(Button, { disabled: true, title: '这张分组还没保存，用「撤销」撤回新建' }, '删除')
                : null,
            ),
            isCollapsed
              ? null
              : bucket.rows.length === 0
                ? h('div', { style: { ...S.empty, paddingLeft: '22px' } }, '（空）')
                : bucket.rows.map((row) =>
                    h(
                      'div',
                      { key: rowKeyOf(row), style: S.row },
                      h(
                        'div',
                        { style: S.rowMain },
                        h(
                          'div',
                          { style: S.rowName },
                          rowNameOf(row),
                          h('span', { style: S.badge }, rowTransportOf(row)),
                          rowSourceOf(row) !== '' ? h('span', { style: S.badge }, rowSourceOf(row)) : null,
                        ),
                        h('div', { style: { ...S.rowDesc, ...S.mono }, title: rowKeyOf(row) }, rowKeyOf(row)),
                      ),
                      h(
                        'div',
                        { style: { flex: '0 0 auto', minWidth: '128px' } },
                        h(McpPicker, {
                          value: bucket.id === null ? '' : bucket.id,
                          options: [
                            { value: '', label: '未分组' },
                            ...registry.map((group) => ({ value: group.id, label: group.name })),
                          ],
                          onChange: (next) => assignTo(row, next),
                        }),
                      ),
                    ),
                  ),
          )
        }),
      )
    }

    /** 官方状态对象里的 state；没有或形状不认识时显示「未知」。 */
    function statusStateOf(status) {
      if (status && typeof status === 'object' && typeof status.state === 'string' && status.state !== '') {
        return status.state
      }
      if (typeof status === 'string' && status !== '') return status
      return '未知'
    }

    /**
     * 「MCP」页的上块：官方 mcp-manager 服务器清单。
     *
     * 服务器定义、官方全局开关与 toolLoading 都来自官方 Settings；分包只决定工作区
     * 开关。可编辑条目整表单走 save，官方全局开关即时 patch，删除只在 removable 时
     * 出现；registered / retained 只读展示。
     */
    function RowsBoard(props) {
      const data = props.data || {}
      const rows = rowsOf(data)
      const revision = data.revision === undefined ? null : data.revision
      return h(
        'div',
        { style: S.block },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          h('div', { style: S.blockTitle }, '官方 MCP 服务器'),
          h('span', { style: S.stat }, rows.length + ' 台'),
        ),
        h(
          'div',
          { style: { ...S.hint, marginBottom: '8px' } },
          '服务器定义、加载方式（toolLoading）与官方全局开关来自官方 mcp-manager；分包只决定各工作区里的开关。',
        ),
        rows.length === 0
          ? h('div', { style: S.empty }, '官方 mcp-manager 里还没有服务器。')
          : rows.map((row) =>
              h(RowEditor, {
                key: rowKeyOf(row),
                row: row,
                revision: revision,
                pending: props.pending,
                notify: props.notify,
                rowDeps: props.rowDeps,
                reload: props.reload,
                reloadDiag: props.reloadDiag,
              }),
            ),
      )
    }

    /**
     * 可编辑服务器的整表单：保存走官方 `save`，成功后由 RowEditor 重读视图并刷新试算。
     *
     * stdio 与 http 共用组件但各自持有字段状态；Hook 顺序不随传输分支变化。
     */
    function ServerForm(props) {
      const row = props.row || {}
      const config = row.config && typeof row.config === 'object' ? row.config : {}
      const stdio = row.transport === 'stdio'
      const [command, setCommand] = useState(typeof config.command === 'string' ? config.command : '')
      const [args, setArgs] = useState(Array.isArray(config.args) ? config.args.join(' ') : '')
      const [env, setEnv] = useState(formatKeyValueText(config.env))
      const [cwd, setCwd] = useState(typeof config.cwd === 'string' ? config.cwd : '')
      const [url, setUrl] = useState(typeof config.url === 'string' ? config.url : '')
      const [headers, setHeaders] = useState(formatKeyValueText(config.headers))
      const [toolLoading, setToolLoading] = useState(row.toolLoading === 'eager' ? 'eager' : 'on-demand')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)

      const submit = () => {
        if (busy) return
        let def
        try {
          if (stdio) {
            const commandText = command.trim()
            if (commandText === '') throw new Error('stdio 需要填写 command')
            def = {
              transport: 'stdio',
              command: commandText,
              args: args
                .split(/\s+/)
                .map((item) => item.trim())
                .filter((item) => item !== ''),
              env: parseKeyValueText(env, '环境变量'),
              // 总是显式发送 cwd：空串表示清掉旧的工作目录。
              cwd: cwd.trim(),
            }
          } else {
            const urlText = url.trim()
            if (urlText === '') throw new Error('streamable-http 需要填写 url')
            def = { transport: 'streamable-http', url: urlText, headers: parseKeyValueText(headers, '请求头') }
          }
        } catch (cause) {
          setError(String(cause.message || cause))
          return
        }
        setBusy(true)
        setError(null)
        setNotice(null)
        api.servers(
          withRevision({ op: 'save', name: rowNameOf(row), def: def, toolLoading: toolLoading }, props.revision),
        ).then(
          (result) => {
            setBusy(false)
            const savedFields = result && result.fields
            if (savedFields && typeof savedFields === 'object') {
              // 立即用保存后的模板回填输入框，不把刚才粘贴的明文留在组件状态里。
              if (savedFields.transport === 'stdio') {
                if (typeof savedFields.command === 'string') setCommand(savedFields.command)
                if (Array.isArray(savedFields.args)) setArgs(savedFields.args.join(' '))
                if (savedFields.env && typeof savedFields.env === 'object') setEnv(formatKeyValueText(savedFields.env))
                if (typeof savedFields.cwd === 'string') setCwd(savedFields.cwd)
              } else if (savedFields.transport === 'streamable-http') {
                if (typeof savedFields.url === 'string') setUrl(savedFields.url)
                if (savedFields.headers && typeof savedFields.headers === 'object') setHeaders(formatKeyValueText(savedFields.headers))
              }
            }
            const text = credentialNotice(result && result.credentials)
            if (text !== '') setNotice(text)
            if (props.onSaved) props.onSaved(result)
          },
          (cause) => {
            setBusy(false)
            setError(String(cause.message || cause))
          },
        )
      }

      const field = (label, control) =>
        h('div', { style: S.field }, h('span', { style: S.fieldLabel }, label), control)

      return h(
        'div',
        { style: { display: 'grid', gap: '8px' } },
        stdio
          ? h(
              'div',
              { style: { display: 'grid', gap: '8px' } },
              field(
                'command',
                h('input', {
                  style: S.toolInput,
                  placeholder: 'command，例如 npx',
                  'aria-label': 'command',
                  value: command,
                  onChange: (event) => setCommand(event.target.value),
                }),
              ),
              field(
                '参数',
                h('input', {
                  style: S.toolInput,
                  placeholder: '参数，空格分隔',
                  'aria-label': 'args',
                  value: args,
                  onChange: (event) => setArgs(event.target.value),
                }),
              ),
              field(
                '环境变量',
                h('textarea', {
                  style: S.multiInput,
                  placeholder: '环境变量，每行一项 KEY=VALUE（可选）；如 API_KEY=sk-你的key（保存时自动转存为凭据）',
                  'aria-label': 'env',
                  value: env,
                  onChange: (event) => setEnv(event.target.value),
                }),
              ),
              field(
                '工作目录',
                h('input', {
                  style: S.toolInput,
                  placeholder: 'cwd（可选）',
                  'aria-label': 'cwd',
                  value: cwd,
                  onChange: (event) => setCwd(event.target.value),
                }),
              ),
            )
          : h(
              'div',
              { style: { display: 'grid', gap: '8px' } },
              field(
                'URL',
                h('input', {
                  style: S.toolInput,
                  placeholder: 'url，例如 http://127.0.0.1:8080/mcp?token=你的token（保存时自动转存为凭据）',
                  'aria-label': 'url',
                  value: url,
                  onChange: (event) => setUrl(event.target.value),
                }),
              ),
              field(
                '请求头',
                h('textarea', {
                  style: S.multiInput,
                  placeholder: '请求头，每行一项 KEY=VALUE（可选）；如 Authorization=Bearer 你的token（保存时自动转存为凭据）',
                  'aria-label': 'headers',
                  value: headers,
                  onChange: (event) => setHeaders(event.target.value),
                }),
              ),
            ),
        h(
          'div',
          { style: { ...S.hint, lineHeight: 1.6 } },
          stdio
            ? 'key/token 直接填在环境变量或参数里即可（如 API_KEY=sk-xxx、--token sk-xxx）：保存时自动把敏感名称（如 API_KEY、--token）或看起来像密钥的值写入官方凭据存储 .credentials.yaml 的 refs，并把这里改写成 ${credential:自动生成的引用名}；MODE=fast 这类普通值保持明文，不用手工编辑凭据文件。'
            : 'key/token 直接填在 URL（query 或路径段）或请求头里即可（如 ?token=abc123、Authorization=Bearer sk-xxx）：保存时自动把敏感参数、敏感请求头或看起来像密钥的值写入官方凭据存储 .credentials.yaml 的 refs，并把这里改写成 ${credential:自动生成的引用名}；普通请求头（如 X-Trace）保持明文，不用手工编辑凭据文件。',
        ),
        h(
          'div',
          { style: S.field },
          h('span', { style: S.fieldLabel }, '加载方式'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '150px' } },
            h(McpPicker, {
              value: toolLoading,
              options: TOOL_LOADING_OPTIONS,
              onChange: (next) => setToolLoading(next),
            }),
          ),
          h('span', { style: S.hint }, '常驻 = eager；按需 = on-demand。保存后写入官方服务器配置。'),
        ),
        notice ? h('div', { style: { ...S.hint, color: T.ok || T.accent || T.text } }, notice) : null,
        error ? h('div', { style: S.error }, error) : null,
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' } },
          h(Button, { variant: 'primary', disabled: busy, onClick: submit }, busy ? '保存中…' : '保存'),
        ),
      )
    }

    /** MCP 页的一行：行头常驻，展开后是官方服务器状态、全局开关与可编辑表单。 */
    function RowEditor(props) {
      const row = props.row || {}
      const revision = props.revision === undefined ? null : props.revision
      const [open, setOpen] = useState(false)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [removing, setRemoving] = useState(false)
      const rowKey = rowKeyOf(row)
      const name = rowNameOf(row)
      const source = rowSourceOf(row)
      const editable = isOwned(row)
      const removable = row.removable === true
      const config = row.config && typeof row.config === 'object' ? row.config : null
      const loadingText = toolLoadingLabel(row.toolLoading)
      const stateText = statusStateOf(row.status)

      /** 重读视图后让试算跟着重算：定义的增删走独立路由，不经过待保存队列。 */
      const refresh = () => {
        const reloaded = props.reload ? props.reload() : undefined
        return Promise.resolve(reloaded).then(() => {
          if (props.pending) {
            props.pending.resetPreview()
            props.pending.refresh()
          }
          if (props.reloadDiag) props.reloadDiag()
        })
      }

      // 官方全局开关即时写：不进待保存队列；冲突等错误留在这一行上。
      const patchOfficialEnabled = (next) => {
        if (!editable) return
        setError(null)
        setBusy(true)
        api.servers(withRevision({ op: 'patch', name: name, patch: { officialEnabled: next } }, revision)).then(
          () => {
            setBusy(false)
            refresh()
          },
          (cause) => {
            setBusy(false)
            setError(String(cause.message || cause))
          },
        )
      }

      const restart = () => {
        setError(null)
        setBusy(true)
        api.servers({ op: 'restart', name: name }).then(
          () => {
            setBusy(false)
            refresh()
          },
          (cause) => {
            setBusy(false)
            setError(String(cause.message || cause))
          },
        )
      }

      // 只有 removable 的行才给删除，并且只删官方 Settings 用户层的覆盖。
      const removeServer = () => {
        if (!removable || busy) return
        const removed = props.pending && props.rowDeps ? props.pending.drop(props.rowDeps(rowKey)) : 0
        if (removed > 0 && props.notify) props.notify('已删除「' + name + '」，并丢弃对它的 ' + removed + ' 项未保存改动')
        setError(null)
        setBusy(true)
        setRemoving(true)
        api.servers(withRevision({ op: 'remove', name: name }, revision)).then(
          () => {
            // 保持「删除中…」直到重读完成，不让按钮在列表刷新前闪回「删除」。
            Promise.resolve(refresh()).then(
              () => {
                setBusy(false)
                setRemoving(false)
              },
              (cause) => {
                setBusy(false)
                setRemoving(false)
                setError(String(cause.message || cause))
              },
            )
          },
          (cause) => {
            setBusy(false)
            setRemoving(false)
            setError(String(cause.message || cause))
          },
        )
      }

      return h(
        'div',
        null,
        h(
          'div',
          { style: S.lineHead, onClick: () => setOpen(!open) },
          h(McpChevron, { open: open }),
          h(
            'div',
            { style: S.rowMain },
            h(
              'div',
              { style: S.rowName },
              name,
              h('span', { style: S.badge }, rowTransportOf(row)),
              source !== '' ? h('span', { style: S.badge }, source) : null,
            ),
            h('div', { style: { ...S.rowMeta, ...S.mono } }, rowKey),
          ),
          h(
            'span',
            {
              style: {
                ...S.hint,
                flex: '0 1 auto',
                minWidth: '80px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                textAlign: 'right',
              },
            },
            '状态：' + stateText + ' · 加载：' + loadingText,
          ),
          removable
            ? h(ConfirmButton, {
                // 文案走「删除 → 确认」两段：红色只在确认态出现。
                title: removing ? '正在删除服务器定义…' : '删除这台服务器在官方 Settings 用户层的配置（不可撤销）',
                label: removing ? '删除中…' : '删除',
                disabled: busy,
                onConfirm: removeServer,
              })
            : null,
        ),
        // 失败必须留在这一行上：保存冲突、删除失败都在原位显示。
        error ? h('div', { style: { ...S.error, paddingLeft: '22px' } }, error) : null,
        open
          ? h(
              'div',
              { style: S.lineBody },
              h(
                'div',
                { style: S.field },
                h('span', { style: S.fieldLabel }, '官方状态'),
                h('span', { style: S.hint }, stateText),
              ),
              h(
                'div',
                { style: S.field },
                h('span', { style: S.fieldLabel }, '加载方式'),
                h(
                  'span',
                  { style: S.hint },
                  loadingText === '未知'
                    ? '未知'
                    : loadingText + '（' + (row.toolLoading === 'eager' ? 'eager' : 'on-demand') + '）',
                ),
              ),
              h(
                'div',
                { style: S.field },
                h('span', { style: S.fieldLabel }, '官方全局开关'),
                editable
                  ? h(Switch, {
                      on: row.officialEnabled === true,
                      onChange: patchOfficialEnabled,
                      disabled: busy,
                    })
                  : h('span', { style: S.hint }, row.officialEnabled === true ? '已开启（只读）' : '已关闭（只读）'),
                h(
                  'span',
                  { style: S.hint },
                  editable ? '即时写入官方 Settings，不进待保存队列。' : '只读：这台服务器来自官方 manager 的注册或保留条目。',
                ),
              ),
              h(
                'div',
                { style: S.field },
                h('span', { style: S.fieldLabel }, '连接'),
                h(Button, { variant: 'quiet', onClick: restart, disabled: busy }, '重启连接'),
                row.definition ? h('span', { style: { ...S.hint, ...S.mono, wordBreak: 'break-word' } }, row.definition) : null,
              ),
              editable && config !== null && (row.transport === 'stdio' || row.transport === 'streamable-http')
                ? h(ServerForm, { row: row, revision: revision, onSaved: refresh })
                : h(
                    'div',
                    { style: S.hint },
                    editable
                      ? '该服务器的传输或配置快照暂不支持在此编辑，可在官方配置里修改。'
                      : '只读：这台服务器不在官方 Settings 的可编辑服务器清单里。',
                  ),
            )
          : null,
      )
    }

    /**
     * 分包页的一行：只决定开合。
     *
     * 这里只剩 enabled 的三态：显式开/关压过组与 default，「跟随」表示这张 pack 不表态。
     * 加载方式是官方每台服务器的 toolLoading，在行头右侧只读展示，null 显示未知。
     */
    function RowLine(props) {
      const row = props.row || {}
      const pack = props.pack || { id: DEFAULT_PACK_ID, rows: {}, groups: {} }
      const packs = props.packs || []
      const groups = props.groups || { groups: [], assignments: {} }
      const isDefault = props.isDefault === true
      const queue = props.queue || (() => undefined)
      const pending = props.pending || { count: 0, keys: new Set() }
      const rowKey = rowKeyOf(row)
      const gid = groupIdOf(row)
      // 读选中那张 pack 的原始记录：`row.itemWorkspace` 是工作区绑定的那张。
      const enabled = packEnabledOf(pack, rowKey)
      const source = rowSourceOf(row)
      // 「跟随」不是一种状态值，而是一个待求值的位置：落点按选中那张 pack 的 enabled 链算。
      const landing = landingOf(pack, defaultPackOf(packs), rowKey, gid, false)
      const loadingText = toolLoadingLabel(row.toolLoading)

      return h(
        'div',
        {
          style: { ...S.lineHead, cursor: 'default' },
          className: '__PREFIX__-row dsh-mcp-pack-row',
          // 待保存优先于「当前」：这一行更重要的是「还没保存」。
          'data-state': pending.keys.has('packRow:' + pack.id + ':' + rowKey) ? 'pending' : undefined,
        },
        h(
          'div',
          { style: S.rowMain },
          h(
            'div',
            { style: S.rowName },
            rowNameOf(row),
            h('span', { style: S.badge }, rowTransportOf(row)),
            source !== '' ? h('span', { style: S.badge }, source) : null,
            h('span', { style: S.badge }, gid === null ? '未分组' : groupNameOf(groups.groups, gid)),
          ),
          h('div', { style: { ...S.rowMeta, ...S.mono } }, rowKey),
        ),
        h(
          'span',
          { style: { ...S.hint, flex: '0 0 auto', whiteSpace: 'nowrap' }, title: '官方服务器加载方式（toolLoading）' },
          '加载：' + loadingText,
        ),
        // 三态按钮在行头里：拦下冒泡，避免误触行头。
        h(
          'span',
          { style: { display: 'flex', flex: '0 0 auto', alignItems: 'center', gap: '6px' }, onClick: (event) => event.stopPropagation() },
          enabled === null && !isDefault
            ? h('span', { style: { ...S.hint, whiteSpace: 'nowrap' } }, landing ? '跟随（开）' : '跟随（关）')
            : null,
          h(TriState, {
            value: enabled,
            allowInherit: !isDefault,
            onChange: (next) => queue([{ op: 'packRow', packId: pack.id, rowKey: rowKey, patch: { enabled: next } }]),
          }),
        ),
      )
    }

    /**
     * 新增官方服务器。
     *
     * 定义写入官方 Settings 的 `mcp-manager` 命名空间（新契约 `save`），默认按需加载；
     * 与分包的工作区开关无关。成功后重读视图、刷新试算与自检。
     */
    function ServersBlock(props) {
      const reload = props.reload
      const [adding, setAdding] = useState(false)
      const [name, setName] = useState('')
      const [transport, setTransport] = useState('stdio')
      const [command, setCommand] = useState('')
      const [args, setArgs] = useState('')
      const [env, setEnv] = useState('')
      const [cwd, setCwd] = useState('')
      const [url, setUrl] = useState('')
      const [headers, setHeaders] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')

      /**
       * 表单里的单行输入：独占一行、撑满宽度。
       *
       * `S.input` 是给横排工具条用的（`flex: 1 1 200px`）；放进普通 block 容器里它退回
       * `display: inline-block`，宽度按默认字符数算——url 与 env 会挤在同一行，两者都只有
       * 二十来个字符宽。
       */
      const WIDE_INPUT = {
        ...S.input,
        display: 'block',
        boxSizing: 'border-box',
        width: '100%',
        minWidth: '0',
        marginTop: '8px',
      }
      const WIDE_MULTI = {
        ...WIDE_INPUT,
        ...S.multiInput,
        display: 'block',
        boxSizing: 'border-box',
        width: '100%',
        minWidth: '0',
        marginTop: '8px',
      }

      const close = () => {
        setAdding(false)
        setName('')
        setCommand('')
        setArgs('')
        setEnv('')
        setCwd('')
        setUrl('')
        setHeaders('')
      }

      const submit = () => {
        const trimmed = name.trim()
        if (trimmed === '') {
          setError('先给 server 起个名字')
          return
        }
        let def
        try {
          if (transport === 'stdio') {
            const commandText = command.trim()
            if (commandText === '') throw new Error('stdio 需要填写 command')
            def = {
              transport: 'stdio',
              command: commandText,
              args: args
                .split(/\s+/)
                .map((item) => item.trim())
                .filter((item) => item !== ''),
              env: parseKeyValueText(env, '环境变量'),
              cwd: cwd.trim(),
            }
          } else {
            const urlText = url.trim()
            if (urlText === '') throw new Error('streamable-http 需要填写 url')
            def = { transport: 'streamable-http', url: urlText, headers: parseKeyValueText(headers, '请求头') }
          }
        } catch (cause) {
          setError(String(cause.message || cause))
          return
        }
        setBusy(true)
        setError('')
        setNotice('')
        /** 收尾：重载 → 重算试算视图 → 重读运行期自检。 */
        const done = () => {
          setBusy(false)
          close()
          const reloaded = reload ? reload() : undefined
          Promise.resolve(reloaded).then(() => {
            if (props.pending) {
              props.pending.resetPreview()
              props.pending.refresh()
            }
            if (props.reloadDiag) props.reloadDiag()
          })
        }
        const revision = props.data ? props.data.revision : null
        api
          .servers(
            withRevision(
              { op: 'save', name: trimmed, def: def, toolLoading: DEFAULT_TOOL_LOADING },
              revision,
            ),
          )
          .then((result) => {
            const text = credentialNotice(result && result.credentials)
            if (text !== '') setNotice(text)
            done()
          }, (cause) => {
            setBusy(false)
            setError(String(cause.message || cause))
          })
      }

      return h(
        'div',
        { style: S.block },
        h('div', { style: S.blockTitle }, '新增服务器'),
        h(
          'div',
          { style: { ...S.hint, marginBottom: '8px' } },
          '服务器定义写入官方 mcp-manager 的 Settings，默认按需加载（on-demand）；与分包里的工作区开关无关。删除入口在上面的服务器清单里。',
        ),
        adding
          ? h(
              'div',
              { style: { marginTop: '8px' } },
              h(
                'div',
                { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                h('input', {
                  style: { ...S.input, flex: '1 1 140px' },
                  placeholder: 'serverName，字母数字_-，最多 32 字符',
                  value: name,
                  onChange: (event) => setName(event.target.value),
                }),
                h(
                  'div',
                  { style: { flex: '0 0 auto', minWidth: '120px' } },
                  h(McpPicker, {
                    value: transport,
                    options: [
                      { value: 'stdio', label: 'stdio' },
                      { value: 'streamable-http', label: 'HTTP' },
                    ],
                    onChange: (next) => setTransport(next),
                  }),
                ),
              ),
              transport === 'stdio'
                ? h(
                    'div',
                    null,
                    h('input', {
                      style: WIDE_INPUT,
                      placeholder: 'command，例如 npx',
                      'aria-label': 'command',
                      value: command,
                      onChange: (event) => setCommand(event.target.value),
                    }),
                    h('input', {
                      style: WIDE_INPUT,
                      placeholder: '参数，空格分隔',
                      'aria-label': 'args',
                      value: args,
                      onChange: (event) => setArgs(event.target.value),
                    }),
                    h('textarea', {
                      style: WIDE_MULTI,
                      placeholder: '环境变量，每行一项 KEY=VALUE（可选）；如 API_KEY=sk-你的key（保存时自动转存为凭据）',
                      'aria-label': 'env',
                      value: env,
                      onChange: (event) => setEnv(event.target.value),
                    }),
                    h('input', {
                      style: WIDE_INPUT,
                      placeholder: 'cwd，工作目录（可选）',
                      'aria-label': 'cwd',
                      value: cwd,
                      onChange: (event) => setCwd(event.target.value),
                    }),
                  )
                : h(
                    'div',
                    null,
                    h('input', {
                      style: WIDE_INPUT,
                      placeholder: 'url，例如 http://127.0.0.1:8080/mcp?token=你的token（保存时自动转存为凭据）',
                      'aria-label': 'url',
                      value: url,
                      onChange: (event) => setUrl(event.target.value),
                    }),
                    h('textarea', {
                      style: WIDE_MULTI,
                      placeholder: '请求头，每行一项 KEY=VALUE（可选）；如 Authorization=Bearer 你的token（保存时自动转存为凭据）',
                      'aria-label': 'headers',
                      value: headers,
                      onChange: (event) => setHeaders(event.target.value),
                    }),
                  ),
              h(
                'div',
                { style: { ...S.hint, marginTop: '8px', lineHeight: 1.6 } },
                transport === 'stdio'
                  ? 'key/token 直接填在环境变量或参数里即可（如 API_KEY=sk-xxx、--token sk-xxx）：保存时自动把敏感名称（如 API_KEY、--token）或看起来像密钥的值写入官方凭据存储 .credentials.yaml 的 refs，并把这里改写成 ${credential:自动生成的引用名}；MODE=fast 这类普通值保持明文，不用手工编辑凭据文件。'
                  : 'key/token 直接填在 URL（query 或路径段）或请求头里即可（如 ?token=abc123、Authorization=Bearer sk-xxx）：保存时自动把敏感参数、敏感请求头或看起来像密钥的值写入官方凭据存储 .credentials.yaml 的 refs，并把这里改写成 ${credential:自动生成的引用名}；普通请求头（如 X-Trace）保持明文，不用手工编辑凭据文件。',
              ),
              h(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' } },
                h(Button, { variant: 'quiet', onClick: close }, '取消'),
                h(Button, { variant: 'primary', disabled: busy, onClick: submit }, busy ? '保存中…' : '保存'),
              ),
            )
          : h(
              'div',
              { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '8px' } },
              h(Button, { onClick: () => setAdding(true) }, '新增服务器'),
            ),
        notice !== '' ? h('div', { style: { ...S.hint, color: T.ok || T.accent || T.text } }, notice) : null,
        error ? h('div', { style: S.error }, error) : null,
      )
    }

    /** 「分包」页：包名册 → 包内开关，自上而下两块。工作区绑定与托管定义不在这一页。 */
    function PackSettings(props) {
      const data = props.data
      const base = props.base || props.data
      const queue = props.queue
      const pending = props.pending || { count: 0, keys: new Set() }
      const frozen = pending.count > 0
      const packs = orderPacks(Array.isArray(data.packs) ? data.packs : [], base.packs, frozen)
      /** 磁盘上真实存在的 pack id；刚新建还没保存的那些不在里面。 */
      const realPackIds = new Set((base.packs || []).map((entry) => entry.id))
      const groups = groupsOf(data)
      const rows = rowsOf(data)
      const defaultPack = defaultPackOf(packs)
      const [selected, setSelected] = useState(DEFAULT_PACK_ID)
      const [query, setQuery] = useState('')
      const [newName, setNewName] = useState('')
      const [editing, setEditing] = useState(null)
      /**
       * 刚复制、等着选中的那张 pack。
       *
       * 记的是「复制前那份视图的 id 集合」：试算视图里多出来的 id 就是它。按 id 差集
       * 而不是按名字反查——名字由服务端生成（还要按序号避让），客户端算一遍必然漂移。
       */
      const wanted = useRef(null)
      const pack = packById(packs, selected)
      /** 选中的 pack 已不在名册里：这时不能退回第一个包，否则开关会落到别的 pack 上。 */
      const packMissing = pack === null && packs.length > 0
      /** `default` 没有上一层，未记录直接显示成「开」，排序也按开算。 */
      const isDefault = pack === null || pack.id === DEFAULT_PACK_ID

      /*
       * 排序键的来源：待保存期间用改动前的 pack（`sortPack`），位置因此不会跟着
       * 未保存的值乱跳；保存之后才按新值重排。
       */
      const basePacks = Array.isArray(base.packs) ? base.packs : []
      const basePack = frozen ? packById(basePacks, selected) : pack
      const sortPack = basePack !== null ? basePack : pack
      const sortDefault = frozen ? defaultPackOf(basePacks) : defaultPack
      /** 分组在改动前的名字：冻结排序时用它当键，否则改名的组会立刻跳位。 */
      const baseGroupName = useMemo(() => {
        const map = new Map()
        for (const group of groupsOf(base).groups) map.set(group.id, group.name)
        return map
      }, [base])
      /** 这张 pack 有没有未保存的改动：改名、行级或组级开关任一命中即算。 */
      const dirtyOf = (packId) => {
        const rowPrefix = 'packRow:' + packId + ':'
        const groupPrefix = 'packGroup:' + packId + ':'
        for (const key of pending.keys) {
          if (key === 'renamePack:' + packId) return true
          if (key.indexOf(rowPrefix) === 0 || key.indexOf(groupPrefix) === 0) return true
        }
        return false
      }

      const items = useMemo(() => {
        const needle = query.trim().toLowerCase()
        // 命中组名等于命中整组：在分包页搜「数据库」应该把该组的所有行都筛出来，
        // 而不是因为 server 名里没有这三个字就报没结果。
        const hitGroups = new Set()
        if (needle !== '') {
          for (const group of groups.groups) {
            if (group.name.toLowerCase().indexOf(needle) >= 0) hitGroups.add(group.id)
          }
        }
        const visible =
          needle === ''
            ? [...rows]
            : rows.filter((row) => {
                if ((rowNameOf(row) + ' ' + rowKeyOf(row)).toLowerCase().indexOf(needle) >= 0) {
                  return true
                }
                const gid = groupIdOf(row)
                return gid !== null && hitGroups.has(gid)
              })
        // 顺序是「开 > 关 > 跟随(开) > 跟随(关)」：显式决定过的排在前面，
        // 跟随项再按它会落到开还是关区分。同档按 server 名排。
        //
        // 档位按**选中那张 pack** 算，不按工作区绑定的那张：分包页编辑的是前者。
        const rankOfRow = (row) => {
          const key = rowKeyOf(row)
          const gid = groupIdOf(row)
          return RANK_ORDER[
            packRankOf(packEnabledOf(sortPack, key), isDefault, landingOf(sortPack, sortDefault, key, gid, false))
          ]
        }
        return visible.sort((a, b) => {
          const left = rankOfRow(a)
          const right = rankOfRow(b)
          if (left !== right) return left - right
          return rowNameOf(a).localeCompare(rowNameOf(b), 'zh') || rowKeyOf(a).localeCompare(rowKeyOf(b))
        })
      }, [rows, groups, query, sortPack, sortDefault, isDefault])

      /** 分组同样「开 > 关 > 跟随(开) > 跟随(关)」，同样按选中那张 pack 算。 */
      const groupRanks = useMemo(() => {
        const out = {}
        for (const group of groups.groups) {
          const own = packGroupOf(sortPack, group.id)
          const landing = packGroupOf(sortDefault, group.id) ?? true
          out[group.id] = packRankOf(own, isDefault, landing)
        }
        return out
      }, [groups.groups, sortPack, sortDefault])
      const orderedGroups = useMemo(() => {
        return [...groups.groups].sort((a, b) => {
          // 组级档位与行的档位用同一条规则，同样按选中那张 pack 算。
          const left = RANK_ORDER[groupRanks[a.id]] ?? RANK_ORDER['follow-on']
          const right = RANK_ORDER[groupRanks[b.id]] ?? RANK_ORDER['follow-on']
          if (left !== right) return left - right
          // 兜底按「改动前」的名字：否则改个组名，这一组就跳到新位置。
          const leftName = frozen && baseGroupName.has(a.id) ? baseGroupName.get(a.id) : a.name
          const rightName = frozen && baseGroupName.has(b.id) ? baseGroupName.get(b.id) : b.name
          return String(leftName).localeCompare(String(rightName), 'zh')
        })
      }, [groups.groups, sortPack, isDefault, sortDefault, frozen, baseGroupName])

      const groupCounts = useMemo(() => {
        const counts = {}
        for (const row of rows) {
          const gid = groupIdOf(row)
          if (gid === null) continue
          counts[gid] = (counts[gid] || 0) + 1
        }
        return counts
      }, [rows])

      /**
       * 新建或复制后选中新出现的那一张。
       *
       * 两者都要选中：不选中的话，用户接着改开关时改的是**上一张** pack，新包保存
       * 下来是空的——看起来就是「新建的包丢了」。
       *
       * 必须放在下面那个 `pack === null` 的提前返回**之前**：hook 的调用顺序不能随
       * 渲染分支变化，放在条件返回之后会让整个面板崩成空白。
       */
      useEffect(() => {
        const before = wanted.current
        if (before === null) return
        const found = packs.find((entry) => before.has(entry.id) === false)
        if (found === undefined) return
        wanted.current = null
        setSelected(found.id)
      }, [packs])

      if (pack === null) {
        return h('div', { style: S.hint }, packMissing ? '该 pack 已不存在' : '没有可用的 pack')
      }

      const createPack = () => {
        const trimmed = newName.trim()
        if (trimmed === '') return
        // 与分组同理：重名在这里就说清楚，别留给服务端拒掉整份文件。
        if (packs.some((entry) => entry.name === trimmed)) {
          if (props.notify) props.notify('已存在同名 pack：' + trimmed)
          return
        }
        // 新建后立刻选中它：不选中的话，用户接着改开关时改的是**上一张** pack，
        // 新包保存下来是空的——看起来就是「新建的包丢了」。
        // 与复制同一条规则：记下改动前的 id 集合，试算视图里多出来的那张就是它。
        wanted.current = new Set(packs.map((entry) => entry.id))
        queue([{ op: 'createPack', name: trimmed }])
        setNewName('')
      }

      /**
       * 复制：进队列，与新建同类。
       *
       * 名字由服务端按「原名 + 序号」生成，客户端不传也不猜——命名规则只有一份。
       * 副本不带任何工作区绑定：绑定是目录到 pack 的一对一映射，副本没有目录。
       */
      const duplicatePack = (packId) => {
        wanted.current = new Set(packs.map((entry) => entry.id))
        queue([{ op: 'duplicatePack', packId: packId }])
      }

      /** 改名：重名先拦住，与新建同一条口径。 */
      const renamePack = (packId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        if (packs.some((entry) => entry.id !== packId && entry.name === trimmed)) {
          if (props.notify) props.notify('已存在同名 pack：' + trimmed)
          return
        }
        queue([{ op: 'renamePack', packId: packId, name: trimmed }])
      }
      const overrides = (entry) =>
        Object.keys(entry.rows || {}).length + Object.keys(entry.groups || {}).length

      return h(
        'div',
        { style: { marginTop: '12px' } },

        // 1. pack 列表
        h(
          'div',
          { style: S.block },
          h('div', { style: S.blockTitle }, 'pack'),
          packs.map((entry) =>
            h(
              'div',
              {
                key: entry.id,
                className: '__PREFIX__-row dsh-mcp-pack-row',
                // 待保存优先于「当前选中」：这一行更重要的是「还没保存」。
                'data-state': dirtyOf(entry.id) ? 'pending' : entry.id === pack.id ? 'current' : undefined,
                style: {
                  ...S.packRow,
                  borderColor: entry.id === pack.id ? T.borderStrong : T.border,
                },
                onClick: () => setSelected(entry.id),
              },
              editing === entry.id
                ? h('input', {
                    autoFocus: true,
                    defaultValue: entry.name,
                    style: S.groupInput,
                    onClick: (event) => event.stopPropagation(),
                    onBlur: (event) => {
                      const next = event.target.value
                      setEditing(null)
                      renamePack(entry.id, entry.name, next)
                    },
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') event.target.blur()
                      if (event.key === 'Escape') {
                        // 不拦住冒泡，宿主的设置弹层会把这次 Esc 当成「关闭面板」。
                        event.stopPropagation()
                        event.target.value = entry.name
                        event.target.blur()
                      }
                    },
                  })
                : h(
                  'span',
                  {
                    style: S.groupName,
                    title: entry.builtin ? '未绑定的工作区按它运行' : '双击改名',
                    onDoubleClick: entry.builtin
                      ? undefined
                      : (event) => {
                          event.stopPropagation()
                          setEditing(entry.id)
                        },
                  },
                  entry.name,
                ),
              h('span', { style: S.badge }, overrides(entry) + ' 条覆盖'),
              // 复制对 default 也开放：以默认为底改一套正是这个功能最典型的用法。
              // 还没保存的 pack 不给入口——磁盘上没有实体，复制出来的是试算视图里的幻影。
              realPackIds.has(entry.id)
                ? h(
                    Button,
                    {
                      title: '以这张 pack 为底复制一份（副本与原 pack 之后各改各的）',
                      onClick: (event) => {
                        event.stopPropagation()
                        duplicatePack(entry.id)
                      },
                    },
                    '复制',
                  )
                : null,
              // `default` 没有改名与删除入口：它是求值链终点，删掉或改个名都会让
              // 「未绑定即默认」失去指代。
              entry.builtin
                ? null
                : h(
                    Button,
                    {
                      title: '重命名 pack',
                      onClick: (event) => {
                        event.stopPropagation()
                        setEditing(entry.id)
                      },
                    },
                    '编辑',
                  ),
              entry.builtin
                ? null
                : realPackIds.has(entry.id)
                  ? h(ConfirmButton, {
                      title: '删除 pack（指向它的绑定会变成悬空引用，按默认 求值；不可撤销）',
                      onConfirm: () => {
                        props.onDeletePack(entry.id, entry.name)
                        if (entry.id === selected) setSelected(DEFAULT_PACK_ID)
                      },
                    })
                  : h(Button, { disabled: true, title: '这张 pack 还没保存，用「撤销」撤回新建' }, '删除'),
            ),
          ),
          h(
            'div',
            { style: { display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('input', {
              style: { ...S.input, flex: '0 0 200px' },
              placeholder: '新 pack 名',
              value: newName,
              onChange: (event) => setNewName(event.target.value),
              onKeyDown: (event) => {
                stopEscape(event)
                if (event.key === 'Enter') createPack()
              },
            }),
            h(Button, { onClick: createPack }, '新建 pack'),
          ),
        ),

        // 2. 包内开关：组与行都只决定开合
        h(
          'div',
          { style: S.block },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('div', { style: S.blockTitleSticky }, '包内开关：' + pack.name),
            h('span', { style: S.stat }, rows.length + ' 行'),
          ),
          h(
            'div',
            { style: { ...S.hint, marginBottom: '8px' } },
            '组与行都只决定工作区开关：显式打开/关闭压过上一层，「跟随」表示这张 pack 不表态。加载方式（常驻/按需）是官方每台服务器的配置，在「MCP」页查看和修改。',
          ),
          groups.groups.length === 0
            ? h('div', { style: S.hint }, '还没有分组。到「分组」页新建，或直接在下面逐行设置。')
            : orderedGroups.map((group) => {
                // 显示值读**试算后**的 pack（`pack`），不读冻结的 `sortPack`：
                // 后者只用来定排序位置，拿它渲染会让未保存的改动看不见。
                const value = packGroupOf(pack, group.id)
                const inherited = packGroupOf(defaultPack, group.id) ?? true
                return h(
                  'div',
                  {
                    key: group.id,
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '4px 0',
                      borderTop: '1px solid ' + T.border,
                      background: pending.keys.has('packGroup:' + pack.id + ':' + group.id)
                        ? T.pendingBg
                        : undefined,
                    },
                  },
                  h('span', { style: { ...S.groupName, flex: '1 1 auto' } }, group.name),
                  h('span', { style: S.badge }, (groupCounts[group.id] || 0) + ' 行'),
                  value === null && !isDefault
                    ? h('span', { style: { ...S.hint, whiteSpace: 'nowrap' } }, inherited ? '跟随（开）' : '跟随（关）')
                    : null,
                  h(TriState, {
                    value: value,
                    allowInherit: !isDefault,
                    onChange: (next) => queue([{ op: 'packGroup', packId: pack.id, groupId: group.id, value: next }]),
                  }),
                )
              }),
          h(
            'div',
            { style: { ...S.bar, marginTop: '10px' } },
            h('input', {
              style: S.input,
              placeholder: '搜索 server 名或分组名',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              onKeyDown: stopEscape,
            }),
            h('span', { style: S.hint }, items.length + ' 行'),
          ),
          items.length === 0
            ? h('div', { style: S.empty }, rows.length === 0 ? '官方 mcp-manager 里还没有服务器。' : '没有匹配的行')
            : items.map((row) =>
                h(RowLine, {
                  key: rowKeyOf(row),
                  row: row,
                  pack: pack,
                  packs: packs,
                  groups: groups,
                  isDefault: isDefault,
                  queue: queue,
                  pending: pending,
                }),
              ),
        ),
      )
    }

    /**
     * 「工作区」页：只把「目录 → pack」这一层暴露出去。
     *
     * 目录从哪来不归本插件管：会话里出现过的目录由宿主提供，手动添加/移除整套已砍掉。
     * 那一层原本多出一条独立数据通路（`extra`），路径形态与去重规则都跟会话来的不一致
     * （一条是 `D:\...`，一条是原样输入的 `d:/...`）——为一个本可以由宿主负责的动作
     * 引入两套规则不值得。
     *
     * 绑定保存时就会对所有 live 会话重新求值，不是只影响新会话：每个 Agent 按自己的
     * cwd 重新读绑定，改动落在下一个回合边界。
     */
    function WorkspacePage(props) {
      const data = props.data
      const queue = props.queue
      const pending = props.pending || { count: 0, keys: new Set() }
      const host = props.host
      const [cwds, setCwds] = useState([])
      const [settled, setSettled] = useState(false)

      useEffect(() => {
        let alive = true
        setSettled(false)
        listWorkspaceCwds(host).then(
          (list) => {
            if (!alive) return
            setCwds(list)
            setSettled(true)
          },
          () => {
            if (!alive) return
            setCwds([])
            setSettled(true)
          },
        )
        return () => {
          alive = false
        }
      }, [host])

      const packs = Array.isArray(data.packs) ? data.packs : []
      const bindings = bindingsOf(data)
      // 目录只来自宿主（开过会话的目录）。早期版本手动添加的路径不再出现：
      // 那个能力整个移除了，旧数据在下次写盘时由服务端清掉。
      const paths = []
      const seen = {}
      for (const cwd of cwds) {
        if (typeof cwd !== 'string' || cwd === '') continue
        const key = normalizeCwd(cwd)
        if (key === null || seen[key] === true) continue
        seen[key] = true
        paths.push(cwd)
      }

      return h(
        'div',
        { style: { marginTop: '12px' } },
        h(
          'div',
          { style: { ...S.hint, marginBottom: '8px' } },
          '保存后立即生效：该目录下已开着的会话也在下一个回合边界重新求值。未绑定即默认。',
        ),
        h(
          'div',
          { style: S.hint },
          '目录由宿主提供（开过会话的目录）。本页只决定它绑哪张 pack，不新增或移除目录。',
        ),
        h(
          'div',
          { style: S.hint },
          '切换会话或重新启用插件后，输入框的 / 候选可能还是旧的：宿主按会话缓存 MCP 清单。刷新页面即可。',
        ),
        !settled
          ? h('div', { style: S.hint }, '读取会话列表…')
          : paths.length === 0
            ? h('div', { style: S.empty }, '还没有开过会话的目录。开一个会话后这里就会出现。')
            : paths.map((cwd) => {
                const bound = bindingOf(bindings, cwd)
                // 内置 default 与「未绑定」等价（服务端把 bind default 当解绑），悬空引用也
                // 走这里：两者都显示成「默认」，否则下拉里会出现两个同名的默认项。
                const value = bound === null || bound === DEFAULT_PACK_ID || !hasPack(packs, bound) ? '' : bound
                const changed = pending.keys.has(bindKeyOf(cwd))
                return h(
                  'div',
                  {
                    key: cwd,
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '6px 0',
                      borderTop: '1px solid ' + T.border,
                      background: changed ? T.pendingBg : undefined,
                    },
                  },
                  h(
                    'div',
                    { style: { flex: '1 1 auto', minWidth: 0 } },
                    h('div', { style: S.path, title: cwd }, cwd),
                  ),
                  h(
                    'div',
                    { style: { flex: '0 0 auto', minWidth: '150px' } },
                    h(McpPicker, {
                      value: value,
                      options: [
                        { value: '', label: '默认' },
                        // 内置 default 与「默认」等价（服务端把 bind default 当解绑），
                        // 列出来只会让人以为有两个不同的选择。
                        ...packs
                          .filter((pack) => pack.id !== DEFAULT_PACK_ID)
                          .map((pack) => ({ value: pack.id, label: pack.name })),
                      ],
                      onChange: (next) => queue([{ op: 'bind', cwd: cwd, packId: next === '' ? null : next }]),
                    }),
                  ),
                )
              }),
      )
    }


    // ---------- 注册 ----------

    /**
     * chip 上的 pack 名：绑到哪个 pack 就显示哪个，未绑定是 null（未绑定时由外壳显示默认字）。
     *
     * 判据用 `packId` 而不是 `binding`：`binding` 是原始记录，用户显式绑 `default`
     * 时它是 `'default'` 而非 null，拿它判断会把「显式绑默认」误认成「绑了别的 pack」。
     */
    /** chip 自己的请求序号：与设置页的 requestSeq 互不干扰。 */
    let chipSeq = 0

    function refreshChipName(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        chipName.set(null)
        return
      }
      // 用自己的序号，不碰设置页的 requestSeq：共用时任一方发请求都会作废
      // 另一方在途的响应，表现为设置页偶发卡在 loading、chip 偶发显示不出 pack 名。
      const id = ++chipSeq
      api.workspace(sessionId).then(
        (view) => {
          if (id !== chipSeq) return
          chipName.set(view && view.packId !== DEFAULT_PACK_ID ? view.packName : null)
        },
        () => {
          if (id !== chipSeq) return
          // 读不到就退回 Default：chip 本身不能因此消失。
          chipName.set(null)
        },
      )
    }

    return {
      // 测试出口：只供 test/ 断言结构与纯逻辑用，运行期不要读它。
      settingsView: () => __settingsView,
      /** 合并后的 chip 弹层：外壳按 tab 渲染它，本域不再自己注册 overlay。 */
      chipModal: ChipModal,
      chipHost: () => __chipHost,
      __internals: {
        pendingKey,
        createQueue,
        frozenGroupNames,
        usePending,
        orderPacks,
        listWorkspaceCwds,
        credentialNotice,
        TABS,
        GroupsPage,
        PackSettings,
        WorkspacePage,
        SettingsPanel,
        ServersBlock,
        RowsBoard,
        RowEditor,
        RowLine,
        PendingBar,
        landingOf,
        rowKeyOf,
        rowNameOf,
        rowTransportOf,
        rowSourceOf,
        isOwned,
        entryField,
        defaultEntryOf,
        parseKeyValueText,
        formatKeyValueText,
        toolLoadingLabel,
        withRevision,
      },
      // `remote` 与 `remote.session` 都是独立服务名：只声明 `remote` 拿不到 session。
      // 声明是「服务在不在 ctx 上」的唯一开关；取用仍要 try/catch（ctx.get 对取不到的
      // 已声明服务会抛错）。缺了这两个，工作区页会空着。
      // `locale` 只用来判断 chip 的缺省文案该写「默认」还是 Default。
      inject: ['slots', 'remote', 'remote.session'],
      apply(ctx) {
        // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
        // 任何意外都只降级成「面板不出来」，绝不连坐宿主。
        try {
          const host = createHost(ctx)

          // 组件必须是稳定标识符：内联箭头每次渲染都是新类型，React 会整棵卸载重挂
          // （AGENTS.md 客户端红线 4）。apply 只跑一次，闭包里拿 host 是安全的。
    
    /**
     * 面板的错误边界。
     *
     * React 在渲染期抛错会卸载整棵子树，用户看到的就是「点进去一片空白」——没有
     * 任何线索，只能去翻 DevTools。这里把异常转成一行可读文本，把「现象」变成
     * 「原因」。apply 的 try 只兜注册期，兜不住渲染期。
     */
    /** 静态检查用的替身 React 没有 Component：没有它就退化成透传，不能在这里抛。 */
    const BoundaryBase = typeof React.Component === 'function' ? React.Component : null

    const PanelBoundary =
      BoundaryBase === null
        ? function PanelBoundaryPassThrough(props) {
            return props.children
          }
        : class extends BoundaryBase {
            constructor(props) {
              super(props)
              this.state = { error: null }
            }

            static getDerivedStateFromError(error) {
              return { error: error }
            }

            render() {
              if (this.state.error) {
                const message =
                  this.state.error && this.state.error.message ? this.state.error.message : String(this.state.error)
                return h(
                  'div',
                  { style: S.error },
                  '面板渲染失败：' + message,
                  h('div', { style: { ...S.hint, marginTop: '6px' } }, '这是插件自身的错误，不影响会话与其他插件。'),
                )
              }
              return this.props.children
            }
          }

      const SettingsSection = (sectionProps) => h(PanelBoundary, null, h(SettingsPanel, { host: host, embedded: sectionProps?.embedded === true }))
          __settingsView = { section: SettingsSection, title: TITLE, order: 62 }
          __chipHost = host
          // 设置页侧栏的图标：宿主给 `settings.section.icon` 留了槽位，按 section 的 id
          // 匹配。不注册就落到 `navIcon(id)` 的通用齿轮上，那一排分不清谁是谁。
          const SettingsIcon = (props) => h(McpiIcon, { size: props && props.size ? props.size : 16 })

          // chip 与弹层已由外壳统一注册（见 shell.js 的 `space-pack-chip`）：本域只交出
          // `chipModal` / `chipHost` 两个出口，不再自己挂槽位、不再维护一份开关状态。
          // 2026-12-12 删掉的是 `McpChip`、`ChipOverlay`、`notifyChip` 那套订阅，以及
          // 只为算 `ui.showChip` 而多发的一次 `api.global()`——它已经没有消费者。
        } catch (error) {
          console.error('dsh-mcp-pack: 客户端初始化失败', error)
        }
      },
    }
