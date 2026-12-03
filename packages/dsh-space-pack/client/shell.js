    // ---------- Space Pack 外壳 ----------
    //
    // 四份业务面各自是一个 IIFE，返回 panel.js 末尾那个 `{ __internals, inject, apply }`。
    // 外壳做三件事：合并 inject、按序调用四个 apply、统一注册设置页分区（ADR-0023）。
    //
    // 设置页的四个域现在是一个 section 里的四个 tab：各域把自己的 SettingsSection 通过
    // `settingsView()` 交出来，外壳负责 tab 行、选中态与「启用优先」的排序。
    // chip 与弹层仍由各域自己注册，合并它们属于下一步。

    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useSyncExternalStore } = React

    const SPACE_SECTION_ID = 'space-pack'
    const SPACE_TITLE = 'Space Pack'

    /** 与协议层同一个形状：HTTP 恒 200，结论在信封里。 */
    async function spacePost(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      return response.json()
    }

    /** tab 顺序：启用优先，同组内 模型 > 技能 > MCP > 插件。 */
    const SPACE_RANK = { model: 0, skill: 1, mcp: 2, plugin: 3 }

    const SPACE_TAB_ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      padding: '10px 10px 0',
      flexWrap: 'wrap',
      borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.3))',
    }
    // 选中态抄官方设置页：浅底 + 主文字色，不用品牌色实心块（ui-baseline 红线 3）。
    const SPACE_TAB_IDLE = {
      height: '28px',
      padding: '0 10px',
      border: 'none',
      borderRadius: 'var(--dsw-radius-sm, 8px)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary, GrayText)',
      fontSize: '13px',
      cursor: 'pointer',
    }
    const SPACE_SWITCH_ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: '2px',
      marginLeft: 'auto',
      paddingLeft: '8px',
    }
    const SPACE_TAB_ACTIVE = {
      ...SPACE_TAB_IDLE,
      background: 'var(--dsw-alias-state-business-tertiary)',
      color: 'var(--dsw-alias-state-business-primary)',
      fontWeight: 500,
    }

    function SpaceSettings() {
      const [tabs, setTabs] = useState(null)
      const [active, setActive] = useState(null)
      const [domains, setDomains] = useState({})
      const [busy, setBusy] = useState('')

      /** 用一份 settings 重建 tab 列表：启用优先，组内 模型 > 技能 > MCP > 插件。 */
      const rebuild = (payload) => {
        const enabled = payload?.value?.settings?.domains ?? {}
        setDomains(enabled)
        const list = []
        for (const [id, panel] of __DOMAINS) {
          const view = typeof panel?.settingsView === 'function' ? panel.settingsView() : null
          if (!view) continue
          list.push({ id, section: view.section, title: view.title, enabled: enabled[id] !== false })
        }
        list.sort((left, right) => {
          if (left.enabled !== right.enabled) return left.enabled ? -1 : 1
          return (SPACE_RANK[left.id] ?? 9) - (SPACE_RANK[right.id] ?? 9)
        })
        setTabs(list)
        // 切开关按「会重新排序」，所以选中项要按 id 保留，不能按位置。
        setActive((previous) => (previous !== null && list.some((tab) => tab.id === previous) ? previous : (list[0]?.id ?? null)))
      }

      useEffect(() => {
        let alive = true
        spacePost('/api/space-pack/settings', {})
          .then((payload) => {
            if (alive) rebuild(payload)
          })
          .catch(() => {
            if (alive) setTabs([])
          })
        return () => {
          alive = false
        }
      }, [])

      /** 域开关：写盘成功后重读一次，tab 顺序与 dim 一起更新。 */
      const toggle = (id) => {
        if (busy !== '') return
        setBusy(id)
        const next = domains[id] === false
        spacePost('/api/space-pack/apply', { domains: { [id]: next } })
          .then(() => spacePost('/api/space-pack/settings', {}))
          .then((payload) => rebuild(payload))
          .catch(() => undefined)
          .then(() => setBusy(''))
      }

      if (tabs === null) return h('div', { style: { padding: '12px', fontSize: '13px' } }, '加载中…')
      if (tabs.length === 0) return h('div', { style: { padding: '12px', fontSize: '13px' } }, '没有可用的域')
      const current = tabs.find((tab) => tab.id === active) ?? tabs[0]

      return h(
        'div',
        null,
        h(
          'div',
          { key: 'tabs', style: SPACE_TAB_ROW },
          tabs.map((tab) =>
            h(
              'button',
              {
                key: tab.id,
                type: 'button',
                onClick: () => setActive(tab.id),
                style: tab.id === current.id ? SPACE_TAB_ACTIVE : SPACE_TAB_IDLE,
                'data-enabled': tab.enabled ? 'true' : 'false',
                'data-tab': tab.id,
                title: tab.enabled ? tab.title : tab.title + '（已关闭，仍可配置）',
                ...(tab.enabled ? {} : { opacity: 0.55 }),
              },
              tab.title,
            ),
          ),
          // 四个域开关排在 tab 行右端：开启/关闭是「这台机器装不装这个域」，
          // 与 tab 选的是哪一页正交，所以不占 tab 行本身。
          h(
            'div',
            { key: 'switches', style: SPACE_SWITCH_ROW },
            __DOMAINS.map(([id]) => {
              const on = domains[id] !== false
              return h(
                'button',
                {
                  key: 'switch-' + id,
                  type: 'button',
                  onClick: () => toggle(id),
                  disabled: busy === id,
                  style: { ...SPACE_TAB_IDLE, fontSize: '12px' },
                  'data-domain': id,
                  'data-on': on ? 'true' : 'false',
                  title: on ? '关闭' + (SPACE_NAME[id] || id) + '域' : '打开' + (SPACE_NAME[id] || id) + '域',
                },
                (SPACE_EMOJI[id] || '') + ' ' + (SPACE_NAME[id] || id) + (on ? ' 开' : ' 关'),
              )
            }),
          ),
        ),
        h(current.section, { key: 'body', embedded: true }),
      )
    }

    // ---------- 合并后的 chip 与弹层 ----------

    const SPACE_EMOJI = { model: '🅼', skill: '🅢', mcp: '🅲', plugin: '🅿' }
    const SPACE_NAME = { model: '模型', skill: '技能', mcp: 'mcp', plugin: '插件' }

    const SPACE_CSS =
      '.space-pack-chip { height:28px; box-sizing:border-box; font-size:13px; border-radius:var(--dsw-radius-sm,8px); gap:4px; display:inline-flex; align-items:center; padding:0 8px; border:1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background:transparent; color:var(--dsw-alias-label-secondary, GrayText); cursor:pointer }' +
      '.space-pack-chip[data-bound="true"] { border-color:transparent; background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); font-weight:500 }' +
      '.space-pack-chip:hover { background:var(--dsw-alias-interactive-bg-hover) }' +
      '@container (max-width: 640px) { .space-pack-chip-text { display:none } }'

    /** chip 的展开状态：chip 与弹层是两个挂载点，靠一个可订阅的值同步。 */
    let spaceChipOpen = false
    const spaceChipListeners = new Set()
    function subscribeSpaceChip(listener) {
      spaceChipListeners.add(listener)
      return () => spaceChipListeners.delete(listener)
    }
    function readSpaceChip() {
      return spaceChipOpen
    }
    function setSpaceChip(value) {
      spaceChipOpen = value
      for (const listener of spaceChipListeners) listener()
    }

    /** chip 渲染时把会话 id 记下来：弹层挂在另一棵 DOM 上，拿不到 chip 的 props。 */
    let spaceSessionId = ''

    /** 拼 chip 文本：关闭的域省略，default 的域省略，全省略时退化回产品名。 */
    /**
     * chip 文本：标记 + 该域**此刻生效的 pack 名**，不是固定文案。
     *
     * 例：`🅢 标准 | 🅿 前端`。default pack 的域整段省略、被关掉的域整段省略；
     * 全部省略时显示产品名——用户看到「Space Pack」就知道四个域都在默认上。
     */
    function spaceLabelOf(domains) {
      const parts = []
      for (const domain of domains) {
        if (!domain.enabled) continue
        if (domain.packId === 'default') continue
        parts.push((SPACE_EMOJI[domain.id] || '') + ' ' + domain.packName)
      }
      return parts.length === 0 ? SPACE_TITLE : parts.join(' | ')
    }

    const SPACE_OVERLAY = {
      position: 'fixed',
      inset: 0,
      zIndex: 60,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(0,0,0,0.28)',
    }
    const SPACE_DIALOG = {
      minWidth: '320px',
      maxWidth: '440px',
      borderRadius: '10px',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.3))',
      boxShadow: '0 12px 32px rgba(0,0,0,0.24)',
      padding: '12px',
      fontSize: '13px',
      color: 'var(--dsw-alias-label-primary)',
    }
    const SPACE_ROW = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '8px 4px',
      borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.22))',
    }

    function SpaceChip(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const open = useSyncExternalStore(subscribeSpaceChip, readSpaceChip, readSpaceChip)
      const [domains, setDomains] = useState(null)

      useEffect(() => {
        spaceSessionId = sessionId
        if (sessionId === '') {
          setDomains([])
          return undefined
        }
        let alive = true
        spacePost('/api/space-pack/state', { sessionId }).then(
          (payload) => {
            if (alive) setDomains(Array.isArray(payload?.value?.domains) ? payload.value.domains : [])
          },
          () => {
            if (alive) setDomains([])
          },
        )
        return () => {
          alive = false
        }
      }, [sessionId])

      const label = domains === null ? SPACE_TITLE : spaceLabelOf(domains)
      const bound = label !== SPACE_TITLE
      return h(
        'button',
        {
          type: 'button',
          className: 'space-pack-chip',
          'data-bound': bound ? 'true' : 'false',
          title: 'Space Pack：' + label,
          onClick: () => setSpaceChip(!open),
        },
        h('style', { key: 'css' }, SPACE_CSS),
        h('span', { key: 'text', className: 'space-pack-chip-text' }, label),
      )
    }

    /**
     * 合并弹层：四域 tab + 当前域那一份完整的 ChipModal。
     *
     * 不再自己画只读清单——之前四包各有一枚 chip，点开能直接换 pack；合并后如果只剩
     * 一行状态，等于把「点一下就能改」退化成「去设置页改」。这里把各域原来的弹层
     * 原样嵌进来，只加一排 tab。
     */
    function SpaceChipOverlay() {
      const open = useSyncExternalStore(subscribeSpaceChip, readSpaceChip, readSpaceChip)
      const [domains, setDomains] = useState([])
      const [active, setActive] = useState(null)

      /**
       * 每次打开都定位到「第一个不是默认 pack 的域」——那是用户最可能想动的那一个。
       * 全在默认上时才退到第一个启用的域；手动切过的页签不跨次保留（关掉再开即重算）。
       */
      const initialTabOf = (list) => {
        const away = list.find((entry) => entry.enabled !== false && entry.packId !== 'default')
        const fallback = list.find((entry) => entry.enabled !== false) ?? list[0] ?? null
        return (away ?? fallback)?.id ?? null
      }

      useEffect(() => {
        if (!open || spaceSessionId === '') return undefined
        let alive = true
        spacePost('/api/space-pack/state', { sessionId: spaceSessionId }).then(
          (payload) => {
            if (!alive) return
            const list = Array.isArray(payload?.value?.domains) ? payload.value.domains : []
            setDomains(list)
            setActive(initialTabOf(list))
          },
          () => {
            if (alive) setDomains([])
          },
        )
        return () => {
          alive = false
        }
      }, [open])

      if (!open) return null
      const panels = __DOMAINS.filter(([, panel]) => typeof panel.chipModal === 'function')
      if (panels.length === 0) return null
      const current = panels.find(([id]) => id === active) ?? panels[0]
      const currentId = current[0]
      const currentPanel = current[1]

      const header = h(
        'div',
        {
          key: 'space-tabs',
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            flexWrap: 'wrap',
            paddingBottom: '6px',
            marginBottom: '2px',
            borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.22))',
          },
        },
        panels.map(([id]) => {
          const domain = domains.find((entry) => entry.id === id)
          const enabled = domain === undefined ? true : domain.enabled !== false
          const label =
            (SPACE_EMOJI[id] || '') + ' ' + (SPACE_NAME[id] || id) + (domain === undefined ? '' : ' · ' + domain.packName)
          return h(
            'button',
            {
              key: 'tab-' + id,
              type: 'button',
              onClick: () => setActive(id),
              style: { ...(id === currentId ? SPACE_TAB_ACTIVE : SPACE_TAB_IDLE), height: '26px', fontSize: '12px' },
              'data-domain-tab': id,
              ...(enabled ? {} : { opacity: 0.55 }),
            },
            label,
          )
        }),
      )

      // 四个弹层**同时挂载**，只显示当前那个。
      //
      // 切换 tab 时换组件类型会让 React 卸载旧的、挂载新的：中间一帧没有遮罩，
      // 新组件又先渲染 loading 再把高度撑开——两次闪。保持挂载之后切换只是改
      // `display`，各域自己的待保存队列也跟着活下来。
      return h(
        'div',
        { key: 'space-overlay' },
        panels.map(([id, panel]) =>
          h(
            'div',
            { key: id, style: { display: id === currentId ? 'contents' : 'none' } },
            h(panel.chipModal, {
              open: true,
              header: id === currentId ? header : undefined,
              host: typeof panel.chipHost === 'function' ? panel.chipHost() : undefined,
              sessionId: spaceSessionId,
              onClose: () => setSpaceChip(false),
            }),
          ),
        ),
      )
    }

    const __DOMAINS = [
      ['model', __D_model],
      ['skill', __D_skill],
      ['mcp', __D_mcp],
      ['plugin', __D_plugin],
    ]

    /** 四域 inject 的并集。宿主按它决定何时调用 apply。 */
    const __INJECT = [...new Set(__DOMAINS.flatMap(([, panel]) => (Array.isArray(panel?.inject) ? panel.inject : [])))]

    return {
      inject: __INJECT,
      /** 测试出口：按域暴露各面板的 __internals（见各包 test/client.test.js）。 */
      __internals: {
        model: __D_model.__internals,
        skill: __D_skill.__internals,
        mcp: __D_mcp.__internals,
        plugin: __D_plugin.__internals,
      },
      apply(ctx) {
        for (const [id, panel] of __DOMAINS) {
          try {
            if (typeof panel?.apply === 'function') panel.apply(ctx)
          } catch (error) {
            try {
              console.error('[space-pack] ' + id + ' 面板挂载失败：', error)
            } catch {
              // console 也不可用时无计可施。
            }
          }
        }

        // chip 与弹层：四域各自的那一份已摘掉，这里只注册一个入口。
        try {
          ctx.slots.inject('conversation.input.right', () =>
            ctx.slots.register({ name: 'conversation.input.right', id: 'space-pack-chip', order: 40 }, SpaceChip),
          )
          ctx.slots.inject('shell.overlay', () =>
            ctx.slots.register({ name: 'shell.overlay', id: 'space-pack-chip-modal', order: 40 }, SpaceChipOverlay),
          )
        } catch (error) {
          try {
            console.error('[space-pack] chip 注册失败：', error)
          } catch {
            // 同上。
          }
        }

        // 设置页分区由外壳统一注册：四域各自的那一份已在 B2b 里摘掉。
        try {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register({ name: 'settings.section', id: SPACE_SECTION_ID, order: 60, label: () => SPACE_TITLE }, SpaceSettings),
          )
        } catch (error) {
          try {
            console.error('[space-pack] 设置页分区注册失败：', error)
          } catch {
            // 同上。
          }
        }
      },
    }
