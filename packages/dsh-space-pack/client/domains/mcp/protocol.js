    /**

     * mcp 的协议层：五条路径、行模型（RowPolicy 只有 enabled）、以及它们的求值。

     *
     * 覆盖共享的 `scripts/client-shared/panel-protocol.js`——mcp 的行是官方
     * mcp-manager 的服务器（`server:<name>`）；加载方式 toolLoading 是官方每台
     * 服务器的配置，不再存 pack。组件与展示逻辑仍来自 `panel-base.js`。
     */


    /**
     * 写盘成功后通知外壳重读四域摘要的钩子；由本域 `apply(ctx)` 注入。
     * dryRun 不改盘，也不通知。
     */
    let onWriteCommitted = null

    const PATHS = {
      global: '/api/mcp-pack/global',
      workspace: '/api/mcp-pack/workspace',
      apply: '/api/mcp-pack/apply',
      diag: '/api/mcp-pack/diag',
      servers: '/api/mcp-pack/servers',
    }

    /**
     * 五条路由共用一套信封：{ ok: true, value } 或 { ok: false, error }。
     * HTTP 状态恒为 200，所以判定只能看 ok 字段，不能看 response.ok。
     */
    async function post(path, body) {
      let response
      try {
        response = await fetch(path, {
          method: 'POST',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
        })
      } catch (error) {
        throw new Error('网络请求失败：' + String(error))
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error('响应不是合法 JSON（HTTP ' + response.status + '）')
      }
      if (payload && payload.ok === true) return payload.value
      const message = payload && payload.error && payload.error.message ? payload.error.message : '请求失败'
      throw new Error(message)
    }

    const api = {
      // 带上当前会话：服务端优先用它的 scope 读清单，否则会退回到「恰好排第一的那个会话」。
      global: (sessionId) => post(PATHS.global, sessionId ? { sessionId: sessionId } : {}),
      workspace: (sessionId) => post(PATHS.workspace, { sessionId: sessionId }),
      /**
       * `dryRun` 只把命令应用在内存里、返回同一份视图，不写盘——待保存改动靠它渲染。
       */
      apply: (commands, sessionId, dryRun) => {
        const body = { commands: commands }
        if (sessionId) body.sessionId = sessionId
        if (dryRun === true) body.dryRun = true
        return post(PATHS.apply, body).then((value) => {
          if (dryRun !== true) onWriteCommitted?.()
          return value
        })
      },
      diag: () => post(PATHS.diag, {}),
      // save / patch / remove / restart：body 原样透传给官方服务器路由，由 op 分派。
      servers: (payload) => post(PATHS.servers, payload),
    }


    function pendingKey(command) {
      switch (command.op) {
        case 'packRow':
          return 'packRow:' + command.packId + ':' + command.rowKey
        case 'packGroup':
          return 'packGroup:' + command.packId + ':' + command.groupId
        case 'bind':
          // 与渲染处的查询键同源：服务端按归一化后的 cwd 落盘，渲染也按归一化后的
          // cwd 查。两边各写一遍时 Windows 上必然不等，待保存标记永不出现。
          return bindKeyOf(command.cwd)
        case 'assign':
          return 'assign:' + command.rowKey
        case 'renamePack':
          return 'renamePack:' + command.packId
        case 'renameGroup':
          return 'renameGroup:' + command.groupId
        default:
          // 新建、复制与删除没有可覆盖的目标：每条都是独立一次决定。
          return null
      }
    }

    function orderPacks(packs, basePacks, frozen) {
      if (!frozen) return packs
      const rank = new Map()
      for (const pack of basePacks || []) rank.set(pack.id, rank.size)
      if (rank.size === 0) return packs
      const out = packs.slice()
      out.sort((a, b) => {
        const left = rank.has(a.id) ? rank.get(a.id) : rank.size
        const right = rank.has(b.id) ? rank.get(b.id) : rank.size
        return left - right
      })
      return out
    }

    /** 视图字段的宽容读：服务端还没投影时退回空表，不让整页渲染崩掉。 */
    function rowsOf(data) {
      return data && Array.isArray(data.rows) ? data.rows : []
    }

    function groupsOf(data) {
      const groups = data && data.groups ? data.groups : null
      if (groups === null || !Array.isArray(groups.groups)) return { groups: [], assignments: {} }
      return {
        groups: groups.groups,
        assignments: groups.assignments && typeof groups.assignments === 'object' ? groups.assignments : {},
      }
    }

    /** `bindings` 段兼容读：只有绑定表，旧文件里残留的 `extra` 不再消费。 */
    function bindingsOf(data) {
      const bindings = data && data.bindings ? data.bindings : null
      if (bindings === null || typeof bindings !== 'object') return { bindings: {} }
      return {
        bindings: bindings.bindings && typeof bindings.bindings === 'object' ? bindings.bindings : {},
      }
    }

    /** `ui` 段兼容读：新服务端给 `ui`，缺字段时按内置缺省。 */
    function uiOf(view) {
      const ui = view && view.ui ? view.ui : null
      return {
        showChip: !ui || ui.showChip !== false,
        defaultTab: ui && typeof ui.defaultTab === 'string' ? ui.defaultTab : 'groups',
      }
    }

    /**
     * 行的稳定键：`server:<name>`。
     *
     * pack 的 rows 以它为键，所以这个字符串本身就是发出去的命令的一部分——不做任何
     * 归一化（大小写、前后缀都不动）。缺字段的快照由 serverName 补回同一种键。
     */
    function rowKeyOf(row) {
      if (row && typeof row.rowKey === 'string' && row.rowKey !== '') return row.rowKey
      if (row && typeof row.serverName === 'string' && row.serverName !== '') return 'server:' + row.serverName
      return ''
    }

    function rowNameOf(row) {
      if (row && typeof row.serverName === 'string' && row.serverName !== '') return row.serverName
      const key = rowKeyOf(row)
      if (key.indexOf('server:') === 0) return key.slice('server:'.length)
      if (row && typeof row.name === 'string' && row.name !== '') return row.name
      return key
    }

    /** 官方传输名原样展示：stdio / streamable-http / unknown。 */
    function rowTransportOf(row) {
      const transport = row && row.transport
      if (transport === 'stdio' || transport === 'streamable-http') return transport
      return 'unknown'
    }

    /** 官方来源：只有 settings 条目经官方 Settings 的 servers 字典可编辑。 */
    function isOwned(row) {
      return Boolean(row) && row.editable === true
    }

    function rowSourceOf(row) {
      const source = row && row.source
      if (source === 'settings') return '官方设置'
      if (source === 'registered') return '已注册'
      if (source === 'retained') return '保留'
      return typeof source === 'string' ? source : ''
    }

    /** 官方每台服务器的加载方式标签：eager=常驻，on-demand=按需，null/未知=未知。 */
    function toolLoadingLabel(value) {
      if (value === 'eager') return '常驻'
      if (value === 'on-demand') return '按需'
      return '未知'
    }

    /** pack 里某行的原始条目；没有条目返回 null（整行跟随）。 */
    function policyOf(pack, rowKey) {
      const rows = pack && pack.rows && typeof pack.rows === 'object' ? pack.rows : null
      const entry = rows === null ? null : rows[rowKey]
      return entry && typeof entry === 'object' ? entry : null
    }

    /**
     * 一条行条目里某字段的显式值；没有键返回 null（跟随）。
     *
     * RowPolicy 只剩 enabled；mode/tools/description 已随旧加载方式一起废弃。
     * 取值规则只写一处：pack 条目与 `defaultEntry` 都走它。
     */
    function entryField(entry, field) {
      if (entry === null || entry === undefined) return null
      if (field !== 'enabled') return null
      return typeof entry.enabled === 'boolean' ? entry.enabled : null
    }

    /**
     * MCP 页的编辑目标：default pack 里这一行的原始条目。
     *
     * 服务端把每行的 `defaultEntry` 一起投影下来；没带这个字段的老快照退回 default
     * pack 自己的 rows——两者语义相同，后者只是少一次序列化。
     */
    function defaultEntryOf(row, defaultPack) {
      const entry = row && row.defaultEntry
      if (entry !== null && typeof entry === 'object') return entry
      return policyOf(defaultPack, rowKeyOf(row))
    }


    /**
     * 这一行属于哪个组。
     *
     * 宿主求值时已校验注册表：悬空引用在那里按未分组处理，这里直接信 `groupId`，
     * 不再读 `assignments` 复核——两套规则必然分叉。
     */
    function groupIdOf(row) {
      const gid = row && row.groupId
      return typeof gid === 'string' && gid !== '' ? gid : null
    }

    function groupNameOf(registry, gid) {
      for (const group of registry || []) {
        if (group.id === gid) return group.name
      }
      return '未分组'
    }

    /**
     * 分包页读的是**选中那张 pack 的原始记录**，不是工作区求值链。
     *
     * 服务端行上的 `itemWorkspace` / `rank` 按**工作区绑定的** pack 算，而分包页让
     * 用户逐张编辑 pack——选中哪张由本地状态决定，服务端不知道。拿绑定 pack 的结论
     * 渲染分包页，结果是每张 pack 都显示成同一份值：默认 pack 里显式关掉的行显示成
     * 「开」，其余 pack 全部显示成「跟随」，排序也退化成按名字。
     *
     * 这里只做「读原始记录 + 算档位」，不碰求值链：链仍由服务端算，行上的 `open` 就是它。
     */
    function packEnabledOf(pack, rowKey) {
      return entryField(policyOf(pack, rowKey), 'enabled')
    }

    /** 选中 pack 里这一组的显式值；没有键返回 null（跟随）。 */
    function packGroupOf(pack, gid) {
      if (pack === null || pack === undefined || !pack.groups || gid === null || gid === undefined) return null
      if (!Object.hasOwn(pack.groups, gid)) return null
      const value = pack.groups[gid]
      return typeof value === 'boolean' ? value : null
    }

    /**
     * 这一行在选中 pack 里「跟随」时会落到哪。
     *
     * 与 `resolveRow` 的 `landing` 同一条规则，只是把「工作区绑定的 pack」换成
     * 「选中的 pack」：先看这张 pack 的组记录，再走 default 层的行、组，最后内置缺省开。
     * 链里只有 enabled：pack.rows.enabled ?? pack.groups[gid] ?? default.rows.enabled ??
     * default.groups[gid] ?? true。
     *
     * 第五参只为共享层签名兼容保留（旧宿主声明的禁用位已不在行形状里），不再参与求值。
     */
    function landingOf(pack, defaultPack, rowKey, gid, _legacyIgnored) {
      const ownRow = packEnabledOf(pack, rowKey)
      if (ownRow !== null) return ownRow
      const byGroup = packGroupOf(pack, gid)
      if (byGroup !== null) return byGroup
      const defaultRow = packEnabledOf(defaultPack, rowKey)
      if (defaultRow !== null) return defaultRow
      const defaultGroup = packGroupOf(defaultPack, gid)
      if (defaultGroup !== null) return defaultGroup
      return true
    }

    /**
     * 把 KEY=VALUE 的多行文本解析成字符串对象（env / headers 共用）。
     *
     * 空行跳过；每行必须有非空键与等号，否则抛出带行号的可读错误。值里可以再有等号。
     * 用 defineProperty 赋值，`__proto__` 这类键不会改写原型。
     */
    function parseKeyValueText(text, label) {
      const name = typeof label === 'string' && label !== '' ? label : '条目'
      const out = {}
      const lines = String(text === null || text === undefined ? '' : text).split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index].trim()
        if (line === '') continue
        const at = line.indexOf('=')
        if (at < 0) throw new Error(name + '第 ' + (index + 1) + ' 行缺少「=」，格式应为 KEY=VALUE')
        const key = line.slice(0, at).trim()
        if (key === '') throw new Error(name + '第 ' + (index + 1) + ' 行缺少键名，格式应为 KEY=VALUE')
        const value = line.slice(at + 1).trim()
        Object.defineProperty(out, key, { value: value, enumerable: true, writable: true, configurable: true })
      }
      return out
    }

    /** 把对象格式化成每行一项的 KEY=VALUE 文本，供表单回显。 */
    function formatKeyValueText(value) {
      if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return ''
      return Object.keys(value)
        .map((key) => {
          const item = value[key]
          const text = typeof item === 'string' ? item : item === null || item === undefined ? '' : String(item)
          return key + '=' + text
        })
        .join('\n')
    }

    /** 把视图的 revision 附到写请求上：只有拿到数字修订号才带 expectedRevision。 */
    function withRevision(body, revision) {
      return typeof revision === 'number' && Number.isFinite(revision)
        ? { ...body, expectedRevision: revision }
        : body
    }
