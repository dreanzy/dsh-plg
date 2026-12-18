/**
 * 本包给共享层的取值（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → panel-base.js → client/protocol.js → panel.js。
 */

/** 残留键里「能力项」这一类的名字：mcp 关的是一行服务器配置。 */
const STALE_ITEM_LABEL = '服务器'

/**
 * 残留键的清理命令。
 *
 * mcp 的行已迁到官方服务器行：`packRow` 只认 `rowKey` + `patch.enabled`，
 * 归属也只认 `rowKey`；不能沿用 `packItem` / `name` 的老形状。
 */
const STALE_CLEAR_COMMANDS = (entry) => {
  if (entry.kind === 'assignment') return [{ op: 'assign', rowKey: entry.key, groupId: null }]
  if (entry.kind === 'group') {
    return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
  }
  return (entry.packs || []).map((packId) => ({
    op: 'packRow',
    packId: packId,
    rowKey: entry.key,
    patch: { enabled: null },
  }))
}

/** `ui` 段里「显示官方项」的字段名。mcp 没有这个开关，但协议层拼默认 UI 时要这个键名。 */
const SHOW_OFFICIAL_FIELD = 'showOfficialServers'

/** `ui` 段缺席时的缺省值。 */
const UI_DEFAULTS = { showChip: true, defaultTab: 'groups' }

/** 本包在共享样式表 `S` 上追加的键。 */
const S_EXTRA = () => ({
      settingRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '10px 0',
        borderTop: '1px solid ' + T.border,
      },
      /** 分包页的一行：行头常驻；服务器详情在「MCP」页只读展开。 */
      mono: { fontFamily: 'ui-monospace, monospace' },
      stat: {
        fontSize: '12px',
        color: T.text,
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid ' + T.border,
        whiteSpace: 'nowrap',
      },
      lineHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 4px',
        borderTop: '1px solid ' + T.border,
        cursor: 'pointer',
      },
      rowMeta: { color: T.dim, fontSize: '11px', marginTop: '2px' },
      lineBody: { display: 'grid', gap: '8px', padding: '2px 4px 10px 22px' },
      field: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      fieldLabel: { flex: '0 0 84px', color: T.dim, fontSize: '12px' },
})
