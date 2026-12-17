/**
 * 由 scripts/build-client.mjs 生成，不要手改。
 * 源码：packages/dsh-space-pack/client/shell.js + client/domains/<domain>/
 *      （每域：prelude + scripts/client-shared/panel-base + 协议层 + panel）
 */
window.__ModuleLoader__.load({
  id: '@dreanzy/dsh-space-pack',
  factory(require) {
    const __D_mcp = (() => {
/**
 * 本包给共享层的取值（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → panel-base.js → client/protocol.js → panel.js。
 */

/** 残留键里「能力项」这一类的名字：mcp 关的是一行服务器配置。 */
const STALE_ITEM_LABEL = '服务器'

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
      /** 分包页的一行：行头常驻；服务器详情与编辑在「MCP」页展开。 */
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
      toolInput: {
        flex: '1 1 320px',
        minWidth: '180px',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
      },
      /** 环境变量 / 请求头：每行 KEY=VALUE 的多行输入。 */
      multiInput: {
        flex: '1 1 320px',
        minWidth: '180px',
        minHeight: '64px',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        fontFamily: 'ui-monospace, monospace',
        resize: 'vertical',
      },
})


/**
 * 面板的基础层：React、样式、基础组件、以及不依赖条目形状的工具。
 *
 * 这些在四个域里真的相同（`Switch` 不会因为管的是 MCP 行而变形）。协议相关的部分
 * （路径、传输、待保存键、求值对象）在 `panel-protocol.js` 或各包的 `client/protocol.js`。
 *
 * 拼接顺序：`client/prelude.js` → 本文件 → 协议层 → `client/panel.js`。
 */
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    /** 内置 pack 的 id。未绑定的工作区按它求值。 */
    const DEFAULT_PACK_ID = 'default'

/**
 * 排序档位的序。与 core 的 `RANK_ORDER` 逐字一致——浏览器半边走不了服务端模块，
 * 只能复制；`test/client.test.js` 逐档比对两边，漂移立刻红。
 */
const RANK_ORDER = {
  'explicit-on': 0,
  'explicit-off': 1,
  'follow-on': 2,
  'follow-off': 3,
}
    /**
     * 等 `workspaces` 快照到达的上限。
     *
     * 面板打开时宿主的 follow 流可能还没吐 baseline（`phase: 'pending'`）。等不到就
     * 按旧行为列全部目录：多列一个已删工作区是可撤销的观感问题，把整页绑定的目录
     * 清空会让用户以为配置丢了。
     */
    const WORKSPACE_SNAPSHOT_WAIT_MS = 1500
    /**
     * chip 的容器查询断点与两态交互样式。
     *
     * 宿主输入框底栏 `.row` 声明了 `container-type: inline-size`，并用
     * `@container (width <= 560px)` 控制这一带按钮的间距。chip 的字号与图标
     * 对齐官方控件后整体变宽，断点相应上调到 640px，仍与官方同步折叠。
     *
     * 用 CSS 容器查询而不是 JS 量宽：插槽把 chip 包在一个与它等宽的容器里，
     * 量父级永远偏小；往上找祖先又依赖具体层级，两种做法都会误判。
     *
     * hover 与 focus 只能写在 CSS 里：内联 style 表达不了伪类。两态各抄官方
     * 对应控件——默认态用 ModelSelect trigger 的 hover，绑定态用 PlanChip 的。
     *
     * **space-pack 的四域不再用它**（合并 chip 归外壳，用 `shell.js` 的 `SPACE_CSS`）；
     * 仍然在用它的包（`dsh-attachment-cleanup` 的浮层关闭按钮）走同一条共享层。
     * 删之前先看清楚谁在消费——这份 CSS 跨越了「四域」的边界。
     */
    const CHIP_CSS =
      '.dsh-space-pack-mcp-chip { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background: transparent; color: var(--dsw-alias-label-secondary, GrayText); font-weight: 400 }' +
      '.dsh-space-pack-mcp-chip[data-bound="true"] { border-color: transparent; background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); font-weight: 500 }' +
      '.dsh-space-pack-mcp-chip:hover { background: var(--dsw-alias-interactive-bg-hover) }' +
      '.dsh-space-pack-mcp-chip[data-bound="true"]:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.dsh-space-pack-mcp-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      '@container (max-width: 640px) { .dsh-space-pack-mcp-chip-text { display: none } }'

    /**
     * 面板按钮与待保存标记的样式。
     *
     * 尺寸抄官方设置页的行内操作按钮（`ModelsSection.module.css` 的
     * `.rowActions .secondaryButton`）：高 28px、左右 10px、12px 字、`--dsw-radius-sm`。
     * 颜色一律留在类里：内联写 `background` / `color` 会压掉 `:hover`（ui-baseline 红线 7）。
     *
     * 删除确认态抄官方的危险按钮：浅红底 + 红字，hover 用
     * `--dsw-alias-interactive-bg-hover-danger`。官方二次确认是弹窗，这里压成行内两段，
     * 所以只换底色与字重、不加描边；加重靠底色，靠描边会像被框住的一块错误。
     */
    /**
     * 待保存行的底色。
     *
     * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
     * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
     * 做法（pack 行就是浅底），也不会和任何文字抢位置。
     */
    const PENDING_BG =
      'color-mix(in srgb, var(--dsw-alias-state-business-tertiary, rgba(65,118,230,0.16)) 55%, transparent)'

    const PANEL_CSS =
      '.dsh-space-pack-mcp-btn { transition: background 120ms ease, border-color 120ms ease, color 120ms ease }' +
      '.dsh-space-pack-mcp-btn-secondary { border-color: var(--dsw-alias-border-l1, rgba(127,127,127,0.3)); background: transparent; color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-mcp-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }' +
      // 确认条上的次要按钮：无边框、浅灰底。照官方弹窗的「取消」——透明底 + 描边在浅色面板上
      // 会读成一条黑框，有底色才显得是按钮而不是一个框。
      '.dsh-space-pack-mcp-btn-quiet { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12)); color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-mcp-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-interactive-bg-hover)) }' +
      // 主操作：实心。官方弹窗的「保存」就是这个范式（`button-primary-fill` + `label-primary-foreground`）。
      '.dsh-space-pack-mcp-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff) }' +
      '.dsh-space-pack-mcp-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #33383f) }' +
      '.dsh-space-pack-mcp-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #c0392b) }' +
      '.dsh-space-pack-mcp-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.12)) }' +
      // 确认态照官方的 dangerButton：无边框，只换底色与字重。
      // 官方没有任何"加红描边"的危险按钮，那是我自己发明的，观感上像被框住的一块错误。
      '.dsh-space-pack-mcp-btn-danger[data-armed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.14)); color: var(--dsw-alias-state-error-primary, #c0392b); font-weight: 500 }' +
      '.dsh-space-pack-mcp-btn-danger[data-armed="true"]:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.22)) }' +
      '.dsh-space-pack-mcp-btn:disabled { opacity: 0.4; cursor: default }' +
      '.dsh-space-pack-mcp-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      /*
       * 可点行的底色与 hover 全走类。
       *
       * 这几行的底色原本是内联写的（当前项灰底 / 待保存浅蓝），内联会压掉 `:hover`
       * ——红线 7 那条坑。改成 `data-state` 交给 CSS，两种状态与 hover 才能共存。
       */
      '.dsh-space-pack-mcp-row { transition: background 120ms ease; cursor: pointer }' +
      '.dsh-space-pack-mcp-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)) }' +
      // 「当前」用一块**实心浅填充**，不是加深边框：边框只差一档，用户看不出哪一行是当前
      // （官方设置页左栏的选中项也是整块底色）。
      //
      // 20% 中灰——与官方「跟随系统」那张卡片的选中底同一个量级。别往深里调：这条规则
      // 很长一段时间没命中（选择器 `.dsh-space-pack-mcp-row` 与三域硬编码的 `dsh-<域>-pack-row`
      // 对不上），于是「看着不够明显」被误判成颜色太浅，一度加到 40%，整行发黑。
      // 2026-12-12 给那些行补了 `dsh-space-pack-mcp-row` 类之后，浅色就够看了。
      '.dsh-space-pack-mcp-row[data-state="current"] { background: rgba(127,127,127,0.2) }' +
      '.dsh-space-pack-mcp-row[data-state="pending"] { background: ' + PENDING_BG + ' }'

    const T = {
      text: 'var(--dsw-alias-label-primary, CanvasText)',
      dim: 'var(--dsw-alias-label-secondary, GrayText)',
      faint: 'var(--dsw-alias-label-tertiary, GrayText)',
      surface:
        'var(--dsw-alias-bg-layer-1, Canvas)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.35))',
      borderStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      // 不用 --dsw-alias-state-idle-primary：暗色主题下它解析成接近白色，
      // 与白色圆点叠成一条纯白胶囊，开/关完全看不出来。这里用固定的半透明灰，
      // 再给轨道加一圈内描边，暗色与亮色下都有轮廓。
      idle: 'rgba(127, 127, 127, 0.38)',
      error: 'var(--dsw-alias-state-error-primary, #c0392b)',
      warn: 'var(--dsw-alias-state-warning-primary, #b7791f)',
      onAccent: '#ffffff',
      /*
       * 开关配色照官方「反色」风格：开态轨道取前景色（暗色主题下是亮白），圆点取底色
       * （近黑）；关态轨道是中灰、圆点是浅圆点。反色在亮暗两套主题里都成立，
       * 也不依赖品牌色——品牌色在主题里存在与否不确定，撞色时开关就废了。
       */
      track: 'var(--dsw-alias-label-primary, #e6e6e6)',
      trackOff: 'rgba(127, 127, 127, 0.30)',
      knob: 'var(--dsw-alias-bg-layer-1, #111111)',
      knobOff: 'rgba(255, 255, 255, 0.92)',
      /*
       * 待保存行的底色。
       *
       * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
       * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
       * 做法（pack 行就是浅底），也不会和任何文字抢位置。
       */
      pendingBg: PENDING_BG,
      // 各包追加的样式键（见 client/prelude.js 的 T_EXTRA）。多数域没有，可省略。
      ...(typeof T_EXTRA === 'function' ? T_EXTRA() : {}),
    }

    const S = {
      title: { fontSize: '15px', fontWeight: 600, color: T.text },
      hint: { color: T.dim, fontSize: '12px', lineHeight: 1.6 },
      bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '14px 0 10px' },
      input: {
        flex: '1 1 200px',
        minWidth: '160px',
        padding: '6px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '13px',
      },
      // 分段控件照官方：容器不画整条外框，每个选项是各自独立的小按钮；
      // 选中项用浅底 + 更亮的文字，而不是整块品牌色——官方设置页就是这个观感，
      // 品牌色实心块在暗色主题下会盖掉周围所有信息。
      segment: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      segItem: (active) => ({
        padding: '4px 10px',
        cursor: 'pointer',
        borderRadius: '6px',
        // 选中态照官方设置页的分段控件，与外壳的域 tab（`SPACE_TAB_ACTIVE`）**同一套取值**：
        // 浅品牌底 + 品牌色文字 + 加粗。不用品牌色实心块（ui-baseline 红线 3）。
        //
        // 原先选中只表现为「深一点的灰边 + 22% 灰底」，而顶部域 tab 是浅蓝底——同一屏上
        // 两种写法，用户看不出分页按钮哪个是当前页。边框留 `transparent` 而不是去掉，
        // 否则选中/未选中差 1px，切换时整行会抖。
        border: '1px solid ' + (active ? 'transparent' : T.border),
        background: active ? 'var(--dsw-alias-state-business-tertiary)' : 'transparent',
        color: active ? 'var(--dsw-alias-state-business-primary)' : T.dim,
        fontWeight: active ? 500 : 400,
        fontSize: '12px',
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        transition: 'background 120ms ease, color 120ms ease, border-color 120ms ease',
      }),
      group: { borderRadius: '8px', border: '1px solid ' + T.border, marginBottom: '8px' },
      groupHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', cursor: 'pointer' },
      groupName: { fontWeight: 600, flex: '1 1 auto', color: T.text },
      badge: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.border,
        color: T.dim,
        whiteSpace: 'nowrap',
      },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '6px 10px 6px 22px',
        borderTop: '1px solid ' + T.border,
      },
      rowMain: { flex: '1 1 auto', minWidth: 0 },
      rowName: { fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: T.text },
      origin: {
        marginLeft: '6px',
        padding: '0 4px',
        fontSize: '10px',
        fontFamily: 'inherit',
        color: T.dim,
        border: '1px solid ' + T.border,
        borderRadius: '3px',
        whiteSpace: 'nowrap',
      },
      groupInput: {
        flex: '1 1 auto',
        minWidth: '80px',
        fontWeight: 600,
        fontSize: '13px',
        color: T.text,
        background: 'transparent',
        border: '1px solid ' + T.border,
        borderRadius: '4px',
        padding: '2px 6px',
      },
      rowDesc: { color: T.dim, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sw: (on, disabled) => ({
        width: '36px',
        height: '20px',
        borderRadius: '999px',
        border: 0,
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        background: on ? T.track : T.trackOff,
        position: 'relative',
        flex: '0 0 auto',
        transition: 'background 140ms ease',
      }),
      knob: (on) => ({
        position: 'absolute',
        top: '2px',
        left: on ? '18px' : '2px',
        width: '16px',
        height: '16px',
        borderRadius: '999px',
        background: on ? T.knob : T.knobOff,
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.28)',
        transition: 'left 140ms ease, background 140ms ease',
      }),
      /**
       * 行内操作按钮的尺寸与排布。颜色、hover、危险态全部在 `PANEL_CSS` 里——
       * 内联写 `background` / `color` 会压掉 CSS 的 `:hover`（ui-baseline 红线 7）。
       * 尺寸对齐官方设置页行内按钮：高 28px、左右 10px、12px 字、radius-sm。
       */
      btn: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 10px',
        borderWidth: '.5px',
        borderStyle: 'solid',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      /**
       * 底部停靠区：提示行 + 待保存条。贴住面板底边，内容再长也一直看得见。
       * 分隔线只在停靠区顶沿画一条，内部两行之间不再加线。
       */
      dock: {
        position: 'sticky',
        bottom: 0,
        zIndex: 20,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /** 提示行：警告色浅底，右侧一个关闭。 */
      noticeBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-state-warn-tertiary, rgba(245,158,11,0.14))',
      },
      /** 待保存条：不贴边，位置由 `dock` 决定。 */
      pendingBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 12px',
      },
      /** 弹层里的同一条：不贴边、不画分隔线，交给外层的 `bottomBar`。 */
      pendingInline: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flex: '1 1 auto',
        minWidth: 0,
      },
      /**
       * 弹层的底栏：左「关闭」右「待保存 + 撤销/保存」。
       * 「关闭」位置固定在最左：它一会儿在左一会儿在右，只会让人重新找一次按钮。
       */
      bottomBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginTop: '14px',
        paddingTop: '10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /*
       * 自绘下拉。原生 <select> 的弹出层由系统绘制，不跟主题：暗色下一点开是一块
       * 蓝底浮层，与官方设置页的语言选择器完全不是一个观感。这里改成按钮 + 浮层。
       */
      pickerTrigger: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        width: '100%',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '8px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.5,
        cursor: 'pointer',
        textAlign: 'left',
      },
      pickerLabel: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      pickerMenu: {
        position: 'absolute',
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 30,
        padding: '4px',
        borderRadius: '10px',
        border: '1px solid ' + T.border,
        background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, Canvas))',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
        maxHeight: '260px',
        overflowY: 'auto',
      },
      pickerItem: (active, hover) => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '6px 8px',
        borderRadius: '6px',
        fontSize: '12px',
        color: T.text,
        cursor: 'pointer',
        background: active || hover ? 'rgba(127, 127, 127, 0.18)' : 'transparent',
      }),
      error: { color: T.error, fontSize: '12px', marginBottom: '8px' },
      empty: { color: T.faint, padding: '12px 4px', fontSize: '12px' },
      /**
       * 需要用户注意但不阻断的提示（残留键、宿主能力缺失）。
       *
       * 与另外两包同形：浅黄底 + 黄字 + 描边。用 `S.hint` 代替它会让这类提示
       * 与普通说明文字长得一样，用户扫过去不会停。
       */
      probeWarn: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.warn,
        background: 'rgba(183,121,31,0.10)',
        color: T.warn,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      modalBack: {
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
      },
      modal: {
        width: 'min(560px, 92vw)',
        maxHeight: '78vh',
        // 下拉浮层要溢出弹层边缘，裁切会把它切掉一半；内容本来就短，不需要滚动。
        overflow: 'visible',
        background: T.surface,
        color: T.text,
        border: '1px solid ' + T.borderStrong,
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
        fontSize: '13px',
      },
      /**
       * 吸顶的区块标题。
       *
       * 分包页第二块有几百行，滚到中段时「包内开关：哪张 pack」早就滚出视口了，
       * 而这一块每一行都在往这张 pack 里写决定。标题跟着滚走等于让人盲改。
       * `top: 0` 相对最近的滚动祖先（宿主的设置弹层内容区）；要是宿主自己也吸顶，
       * 这里会被压住——那就只能退回不吸顶，别硬加偏移量去猜。
       */
      blockTitleSticky: {
        position: 'sticky',
        top: 0,
        zIndex: 5,
        padding: '6px 0',
        marginBottom: '6px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        fontSize: '12px',
        fontWeight: 600,
        color: T.text,
      },
      block: { marginTop: '16px', paddingTop: '12px', borderTop: '1px solid ' + T.border },
      blockTitle: { fontSize: '12px', fontWeight: 600, color: T.text, marginBottom: '6px' },
      packRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid ' + T.border,
        marginBottom: '6px',
      },
      path: { fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: T.dim, wordBreak: 'break-all' },
      /**
       * chip 的尺寸与排布。颜色、字重、hover、focus 全部在 `CHIP_CSS` 里。
       *
       * 尺寸对齐官方输入框右侧控件（ModelSelect trigger / PlanChip）：高 28px、
       * 字号 13px、圆角 `--dsw-radius-sm`（8px）。两态尺寸必须一致，否则绑定与
       * 解绑时 chip 会横向跳动。
       *
       * **space-pack 的四域不再用它**；`dsh-attachment-cleanup` 的浮层关闭按钮仍在用。
       */
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 8px',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '13px',
        lineHeight: '20px',
        cursor: 'pointer',
        maxWidth: '140px',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      },
      /**
       * 文字要能缩：`text-overflow` 在内联的 button 上不生效，
       * 必须落在真正被裁的那个 flex item 上，且 `min-width: 0` 才肯缩。
       */
      chipText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      // 各包追加的样式键（见 client/prelude.js 的 S_EXTRA）。多数域没有，可省略。
      ...(typeof S_EXTRA === 'function' ? S_EXTRA() : {}),
    }

    /**
     * 极小的可观测量。
     *
     * 设置页改的是持久化配置，槽位注册却发生在 `apply` 里，两者在 React 上没有
     * 父子关系，改完不会自动重挂；chip 在会话页、设置页在设置弹层里，同理。
     * 一个 set/subscribe 就够了，不引任何状态库。
     */
    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      return {
        read: () => value,
        set: (next) => {
          if (value === next) return
          value = next
          for (const listener of listeners) listener()
        },
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    /**
     * 跨组件共享的界面状态。
     *
     * `showChip` 由 `apply` 订阅：设置页拨动后立刻挂上或摘下槽位。
     * `chipName` 是 chip 上显示的 pack 名。
     */
    const env = {
      onChipChange: null,
      sessionId: undefined,
    }
    const chipName = createSignal(null)

    // CHIP_LABEL 来自 `client/prelude.js`：chip 上的缩写是各包对外的口径。

    // ---------- 基础组件 ----------

    /**
     * 策略文件的告警。
     *
     * 写入失败不再是错误信封：它和既有的读告警一样，跟着视图的 `warnings` 回来，
     * 所以面板得有一处能看见。默认折起只显示条数——正常情况一条都没有，出现时才
     * 占位置；展开才列出全文。
     */
    function Warnings(props) {
      const [open, setOpen] = useState(false)
      const list = Array.isArray(props.warnings) ? props.warnings : []
      if (list.length === 0) return null
      return h(
        'div',
        { style: { marginTop: '8px' } },
        h(
          'button',
          {
            type: 'button',
            'aria-expanded': open,
            style: { ...S.badge, cursor: 'pointer' },
            onClick: () => setOpen(!open),
          },
          (open ? '▾ ' : '▸ ') + list.length + ' 条告警',
        ),
        open
          ? h(
              'div',
              { style: { ...S.hint, marginTop: '4px' } },
              list.map((warning, index) => h('div', { key: index }, warning)),
            )
          : null,
      )
    }

    /** 残留键的种类标签。键空间不同，混着显示用户分不清是能力项还是组。 */
    // 残留键的种类名由各域给；没有残留键概念的域（model）可以不定义。
  const STALE_KIND_LABEL = {
    item: typeof STALE_ITEM_LABEL === 'string' ? STALE_ITEM_LABEL : '条目',
    group: '分组',
    assignment: '归属',
  }

    /**
     * 残留键的提示与清理入口。
     *
     * 与 plugin-pack 同形：默认折叠，展开后每个键一行，带种类与「出现在哪些 pack 里」，
     * 并给清理按钮。清理走待保存改动，用户能先试算看到要删多少条再决定落盘。
     */
    function StaleKeys(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (entries.length === 0) return null

      /** 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。 */
      const commandsFor = (entry) => {
        if (entry.kind === 'assignment') return [{ op: 'assign', name: entry.key, groupId: null }]
        if (entry.kind === 'group') {
          return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
        }
        return (entry.packs || []).map((packId) => ({ op: 'packItem', packId: packId, name: entry.key, value: null }))
      }

      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)

      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          entries.length + ' 个键在策略里、当前名册里没有。已保留不删（重新装回来时决定还在），也可以现在清掉：',
        ),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry) =>
            h(
              'div',
              {
                key: entry.kind + ':' + entry.key,
                style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, STALE_KIND_LABEL[entry.kind] || entry.kind),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.key,
              ),
              h(
                'span',
                { style: { ...S.hint, flex: '0 0 auto' } },
                Array.isArray(entry.packs) && entry.packs.length > 0 ? entry.packs.join('、') : '全局',
              ),
              h(Button, { variant: 'secondary', onClick: () => props.onClear(commandsFor(entry)) }, '清理'),
            ),
          ),
        ),
        h(
          'div',
          { style: { marginTop: '6px', display: 'flex', gap: '8px' } },
          collapsed
            ? h(Button, { variant: 'quiet', onClick: () => setOpen(!open) }, open ? '收起' : '展开全部 ' + entries.length + ' 个')
            : null,
          h(Button, { variant: 'quiet', onClick: () => props.onClear(entries.flatMap(commandsFor)) }, '清理全部 ' + entries.length + ' 个'),
        ),
      )
    }

    function Switch(props) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': props.on,
          title: props.title || (props.on ? '已开启' : '已关闭'),
          disabled: props.disabled,
          style: S.sw(props.on, props.disabled),
          onClick: props.disabled ? undefined : () => props.onChange(!props.on),
        },
        h('span', { style: S.knob(props.on) }),
      )
    }

    function Segmented(props) {
      return h(
        'div',
        { style: S.segment },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              style: S.segItem(props.value === option.value),
              onClick: () => props.onChange(option.value),
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 三态开关：开 / 关 / 跟随。
     *
     * 「跟随」必须是独立可点的第三个选项：显式关掉与「不表态」是两件事，
     * 用「点两次循环」或和「开」共用一个按钮都表达不出来。选中态沿用分段控件的
     * 浅底样式，不引新样式。
     */
    const TRI_STATE = [
      { value: 'on', label: '开', title: '显式打开（压过组）' },
      { value: 'off', label: '关', title: '显式关闭（压过组）' },
      { value: 'follow', label: '跟随', title: '不记录，按组与默认求值' },
    ]

    function triStateOf(value, allowInherit) {
      if (value === true) return 'on'
      if (value === false) return 'off'
      // default pack 没有上一层：未记录就是取内置缺省（开），显示成「开」而不是「跟随」。
      return allowInherit === false ? 'on' : 'follow'
    }

    function TriState(props) {
      // `default` 是求值链的终点，没有「跟随」可言；两态就够，多一个按钮反而让人
      // 以为还能往上找。
      const allowInherit = props.allowInherit !== false
      const active = triStateOf(props.value, allowInherit)
      const options = allowInherit ? TRI_STATE : TRI_STATE.filter((option) => option.value !== 'follow')
      return h(
        'div',
        { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', flex: '0 0 auto' } },
        options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              title: option.title,
              'aria-pressed': active === option.value,
              disabled: props.disabled,
              style: {
                ...S.segItem(active === option.value),
                /*
                 * 三态是这个面板里点得最多的控件。原来是 11px 字 + 2px 7px 内距，
                 * 热区只有 19px 高——比被抱怨"太小"的删除按钮还小一截。
                 * 高度按官方控件档位取 24px（一排三个，28 会显得笨重）。
                 */
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                height: '24px',
                padding: '0 10px',
                fontSize: '12px',
                lineHeight: '18px',
                opacity: props.disabled ? 0.45 : 1,
                cursor: props.disabled ? 'not-allowed' : 'pointer',
              },
              onClick: () => {
                if (props.disabled) return
                props.onChange(option.value === 'on' ? true : option.value === 'off' ? false : null)
              },
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 面板按钮。颜色全部在 `PANEL_CSS` 里，这里只给尺寸与语义。
     *
     * 尺寸抄官方设置页的行内操作按钮（28px 高、左右 10px、12px 字、radius-sm），
     * 比原来的裸文字热区大一倍以上——裸文字只有字号那么高，指针要精确压住才点得中。
     */
    function Button(props) {
      const variant = props.variant || (props.danger === true ? 'danger' : 'secondary')
      const className = 'dsh-space-pack-mcp-btn dsh-space-pack-mcp-btn-' + variant
      return h(
        'button',
        {
          type: 'button',
          disabled: props.disabled === true,
          className: className,
          style: { ...S.btn, ...(props.style || {}) },
          title: props.title || '',
          ref: props.innerRef,
          'data-armed': variant === 'danger' && props.armed === true ? 'true' : undefined,
          onClick: props.onClick,
        },
        props.children,
      )
    }

    /**
     * 删除的二次确认：第一次点变成「确认」（浅红底 + 红字），再点一次才执行。
     *
     * 不用弹窗：这类删除都发生在列表行里，弹窗要额外一次「关闭」动作；
     * 行内二次确认把成本压到一次点击，误点的代价只是多看一眼。
     * 进入确认态后 4 秒自动撤销，点别处也撤销，避免一直停在危险状态。
     *
     * 删除是唯一「点了就没了」的动作（不进待保存队列，见 ADR 0006），
     * 所以确认态必须比常态明显：文案换成「确认」、红字、浅红底。
     */
    function ConfirmButton(props) {
      const [armed, setArmed] = useState(false)
      const boxRef = useRef(null)
      const disabled = props.disabled === true
      useEffect(() => {
        if (!armed) return undefined
        const timer = setTimeout(() => setArmed(false), 4000)
        return () => clearTimeout(timer)
      }, [armed])
      useEffect(() => {
        if (!armed) return undefined
        const onDown = (event) => {
          const node = boxRef.current
          if (node && node.contains(event.target)) return
          setArmed(false)
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [armed])
      return h(
        Button,
        {
          danger: true,
          armed: armed,
          disabled: disabled,
          innerRef: boxRef,
          style: props.style,
          title: armed ? '再点一次确认删除' : props.title || '',
          onClick: (event) => {
            event.stopPropagation()
            if (disabled) return
            if (!armed) {
              setArmed(true)
              return
            }
            setArmed(false)
            props.onConfirm()
          },
        },
        armed ? props.confirmLabel || '确认' : props.label || '删除',
      )
    }

    /**
     * 面板内输入框的 Esc 只作用于输入框自己，不冒泡。
     *
     * 宿主的设置弹层把 Esc 当「关闭面板」：改名途中按 Esc 想反悔，
     * 结果整个面板关掉，改了一半的名字也一起没了。
     */
    function stopEscape(event) {
      if (event.key === 'Escape') event.stopPropagation()
    }

    /** 每条命令命中哪一格状态。同键后写覆盖，队列里永远只有最后一次取值。 */
    /**
     * 待保存期间的组名回溯表：组 id → 改动前的名字。
     *
     * 冻结的是「排序键」，不是视图。组 id 与行键都不变，只有分组名要回溯——否则改完名
     * 的那一组会立刻跳到新位置，下一次点击就落在别的组上。也不能用 `base` 的数组位置
     * 当序：列表平时按名字排，两者顺序本来就不同，那样一进待保存状态反而会重排一次。
     *
     * `frozen` 为 false 时返回空表，调用方按当前名字排即可。
     */
    function frozenGroupNames(base, frozen) {
      const map = new Map()
      if (!frozen) return map
      const groups = base && base.groups && Array.isArray(base.groups.groups) ? base.groups.groups : []
      for (const group of groups) {
        if (group && typeof group.id === 'string') map.set(group.id, group.name)
      }
      return map
    }

    function createQueue(keyOf) {
      let entries = []
      let uid = 0

      const set = (next) => {
        entries = next
        return next
      }

      return {
        get entries() {
          return entries
        },
        get count() {
          return entries.length
        },
        /** 被改动命中的键，供行渲染标出「这一行还没保存」。 */
        keys() {
          const set = new Set()
          for (const entry of entries) if (entry.key !== null) set.add(entry.key)
          return set
        },
        commands() {
          return entries.map((entry) => entry.command)
        },
        push(commands) {
          const list = Array.isArray(commands) ? commands : [commands]
          const next = entries.slice()
          for (const command of list) {
            const key = keyOf(command)
            if (key !== null) {
              for (let index = next.length - 1; index >= 0; index -= 1) {
                if (next[index].key === key) next.splice(index, 1)
              }
            }
            uid += 1
            next.push({ id: uid, key: key, command: command })
          }
          return set(next)
        },
        undo() {
          return set(entries.slice(0, -1))
        },
        discard() {
          return set([])
        },
        /** 换一个新引用但内容不变：删除是另一条写盘路径，队列没变也要重算一次试算。 */
        touch() {
          return set(entries.slice())
        },
        /** 丢掉命中 predicate 的命令，返回丢掉的条数。 */
        drop(predicate) {
          const victims = entries.filter((entry) => predicate(entry.command))
          if (victims.length === 0) return 0
          set(entries.filter((entry) => !predicate(entry.command)))
          return victims.length
        },
      }
    }

    /**
     * 待保存改动。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     *
     * 这里只剩两件需要 React 的事：试算的世代号与提交。队列规则全在 `createQueue`，
     * 因此可以脱离渲染直接测。
     */
    function usePending(options) {
      const queueRef = useRef(null)
      if (queueRef.current === null) queueRef.current = createQueue(pendingKey)
      const queue = queueRef.current
      const [entries, setEntries] = useState(queue.entries)
      const [preview, setPreview] = useState({ data: null, loading: false, error: null })
      const seq = useRef(0)
      const latest = useRef(options)
      latest.current = options

      useEffect(() => {
        if (entries.length === 0) {
          // 队列空了就让上一次在途的试算作废，避免它的响应把视图改回「有改动」。
          seq.current += 1
          setPreview({ data: null, loading: false, error: null })
          return
        }
        const mine = (seq.current += 1)
        setPreview((prev) => ({ data: prev.data, loading: true, error: null }))
        latest.current.preview(queue.commands()).then(
          (data) => {
            if (mine === seq.current) setPreview({ data: data, loading: false, error: null })
          },
          (error) => {
            if (mine === seq.current) {
              setPreview((prev) => ({ data: prev.data, loading: false, error: String(error.message || error) }))
            }
          },
        )
      }, [entries])

      /** 把队列的新数组交给 React：队列自己同步持有同一份，事件回调里读到的永远是最新。 */
      const apply = useCallback((next) => {
        setEntries(next)
        return next
      }, [])

      const push = useCallback((commands) => apply(queue.push(commands)), [apply, queue])
      const undo = useCallback(() => apply(queue.undo()), [apply, queue])
      const discard = useCallback(() => apply(queue.discard()), [apply, queue])
      const refresh = useCallback(() => apply(queue.touch()), [apply, queue])

      const resetPreview = useCallback(() => {
        seq.current += 1
        setPreview({ data: null, loading: false, error: null })
      }, [])

      const drop = useCallback(
        (predicate) => {
          const dropped = queue.drop(predicate)
          if (dropped > 0) apply(queue.entries)
          return dropped
        },
        [apply, queue],
      )

      const commit = useCallback(async () => {
        const commands = queue.commands()
        if (commands.length === 0) return true
        try {
          const data = await latest.current.apply(commands)
          apply(queue.discard())
          latest.current.onApplied(data)
          return true
        } catch (error) {
          setPreview((prev) => ({ ...prev, error: String(error.message || error) }))
          return false
        }
      }, [apply, queue])

      const keys = useMemo(() => queue.keys(), [entries, queue])

      return {
        entries: entries,
        keys: keys,
        preview: preview,
        push: push,
        undo: undo,
        discard: discard,
        drop: drop,
        refresh: refresh,
        resetPreview: resetPreview,
        commit: commit,
        count: entries.length,
      }
    }

    /** 停靠区上方那一行提示：说清楚发生了什么，给一个关掉它的入口。 */
    function NoticeBar(props) {
      return h(
        'div',
        { style: S.noticeBar },
        h(
          'span',
          {
            style: {
              ...S.hint,
              flex: '1 1 auto',
              minWidth: 0,
              color: 'var(--dsw-alias-state-warn-label, #b7791f)',
            },
          },
          props.text,
        ),
        h(Button, { variant: 'quiet', onClick: props.onClose, title: '关闭提示' }, '关闭'),
      )
    }

    /** 底部待保存条：左计数与错误，右「撤销 / 放弃全部 / 保存」。 */
    function PendingBar(props) {
      if (props.count === 0) return null
      const busy = props.busy === true
      // 设置页里贴住底边（内容很长，要一直看得见）；弹层里不贴，由外层底栏排布。
      const inline = props.inline === true
      const style = inline ? S.pendingInline : S.pendingBar
      return h(
        'div',
        { style: style },
        // 弹层里「关闭」占住最左，这里先把空位弹开，让文字与按钮一起靠右。
        inline ? h('span', { key: 'spacer', style: { flex: '1 1 auto' } }) : null,
        h(
          'span',
          {
            style: { ...S.hint, flex: inline ? '0 0 auto' : '1 1 auto', color: props.error ? T.error : undefined },
          },
          props.error ? '未保存：' + props.error : '已改 ' + props.count + ' 项，尚未保存',
        ),
        h(Button, { variant: 'quiet', onClick: props.onUndo, disabled: busy }, '撤销'),
        // 只有一项时「撤销」与「放弃全部」做的是同一件事，多一个按钮只是多一次选择。
        props.count > 1
          ? h(Button, { variant: 'quiet', onClick: props.onDiscard, disabled: busy }, '放弃全部')
          : null,
        h(Button, { variant: 'primary', onClick: props.onCommit, disabled: busy }, busy ? '保存中…' : '保存'),
      )
    }

    function Chevron() {
      return h(
        'svg',
        {
          width: 10,
          height: 10,
          viewBox: '0 0 10 10',
          'aria-hidden': true,
          style: { flex: '0 0 auto', opacity: 0.65 },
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
     * `options` 是 `[{ value, label }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */
    function Picker(props) {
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
          h(Chevron),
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
                    style: S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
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

    // ---------- 宿主与求值 ----------

    /**
     * 取 `ctx.remote`。
     *
     * 服务是否在 `ctx` 上由 `inject` 决定：声明了才可能有值。但 `ctx.get` 对取不到
     * 的已声明服务是**抛错**而不是返回 undefined，所以探测必须包 try/catch——
     * 这一行漏了会让整个 client 模块加载失败，桌面端直接起不来。
     * 取不到就退化成 `remote: null`：工作区页会空着（目录清单就来自 `remote`），
     * 其它页照常工作。
     */
    function createHost(ctx) {
      let remote = null
      try {
        remote = (ctx && ctx.remote) || null
      } catch {
        remote = null
      }
      if (remote === null || !remote.session) {
        try {
          const session = typeof ctx.get === 'function' ? ctx.get('remote.session') : undefined
          if (session) remote = { session: session }
        } catch {
          // 取不到就保持 null。
        }
      }
      return { ctx: ctx, remote: remote, workspaces: workspacesServiceOf(ctx) }
    }

    /**
     * 取宿主的 `workspaces` 服务（`dsh-api-workspace-controller` 注册的那个）。
     *
     * 不进 `inject`：声明了它，没有这个服务的宿主就永远不调用 `apply`，整个面板跟着
     * 消失。Cordis 的 `ctx.get` 明说不要求 inject（「Read a service from the store
     * without the inject requirement」），取不到返回 undefined。因此这里是可选能力，
     * 降级方向是「按旧行为多列几个目录」，不是「清空整页」。
     */
    function workspacesServiceOf(ctx) {
      let service = null
      try {
        service = (ctx && ctx.workspaces) || null
      } catch {
        service = null
      }
      if (service === null || !service.list) {
        try {
          const found = typeof ctx.get === 'function' ? ctx.get('workspaces') : undefined
          if (found) service = found
        } catch {
          // 取不到就当宿主没有这个服务。
        }
      }
      return service && service.list ? service : null
    }

    /**
     * 工作区键归一，必须与服务端 `normalizeCwd` 逐字节一致：
     * 反斜杠转正斜杠、去尾斜杠、Windows 下转小写、盘符根保留尾斜杠（`c:/`）。
     * 这里只用它回读 `bindings`；发出去的 cwd 保持原样，由服务端自己归一。
     */
    function normalizeCwd(cwd) {
      if (typeof cwd !== 'string') return null
      const trimmed = cwd.trim()
      if (trimmed === '') return null
      let unified = trimmed.replace(/\\/gu, '/')
      if (isWindows()) unified = unified.toLowerCase()
      if (unified.length > 1) {
        const stripped = unified.replace(/\/+$/u, '')
        if (stripped === '') return '/'
        return /^[a-z]:$/iu.test(stripped) ? stripped + '/' : stripped
      }
      return unified
    }

    /**
     * 绑定命令的待保存键。
     *
     * 服务端按归一化后的 cwd 落盘，所以「这一行有没有未保存改动」也必须按归一化后的
     * cwd 查。两边各写一遍时 Windows 上必然不等（`C:\\x` vs `c:/x`），
     * 待保存标记永不出现。
     */
    function bindKeyOf(cwd) {
      const key = normalizeCwd(cwd)
      return 'bind:' + (key === null ? cwd : key)
    }

    function isWindows() {
      try {
        if (typeof process !== 'undefined' && process && typeof process.platform === 'string') {
          return process.platform === 'win32'
        }
      } catch {
        // 浏览器里没有 process。
      }
      try {
        return typeof navigator !== 'undefined' && /windows/i.test(String(navigator.userAgent || ''))
      } catch {
        return false
      }
    }

    /** 读绑定：先精确匹配；历史键大小写不同时再比一次小写。 */
    function bindingOf(bindings, cwd) {
      if (!bindings || !bindings.bindings) return null
      const key = normalizeCwd(cwd)
      if (key === null) return null
      const exact = bindings.bindings[key]
      if (typeof exact === 'string') return exact
      const lower = key.toLowerCase()
      for (const candidate of Object.keys(bindings.bindings)) {
        if (candidate.toLowerCase() === lower) return bindings.bindings[candidate]
      }
      return null
    }

    function hasPack(packs, id) {
      if (typeof id !== 'string') return false
      for (const pack of packs || []) {
        if (pack.id === id) return true
      }
      return false
    }

    function packById(packs, id) {
      if (!Array.isArray(packs)) return null
      for (const pack of packs) {
        if (pack.id === id) return pack
      }
      return packs.length > 0 ? packs[0] : null
    }

    function defaultPackOf(packs) {
      for (const pack of packs || []) {
        if (pack.id === DEFAULT_PACK_ID) return pack
      }
      return null
    }

    /**
     * 名册的显示序。
     *
     * 服务端已按名字排好（`default` 恒置顶），这里只在待保存期间覆盖成改动前的 id 序：
     * 改名会让那张 pack 立刻跳到新位置，下一次点击就落在别的 pack 上——与分组、行
     * 同一条规则。新建的 pack 不在改动前的序里，落到末尾，同档沿用服务端的名字序
     * （`Array.prototype.sort` 稳定）。
     */
    function packLabel(pack) {
      if (pack === null || pack === undefined) return ''
      return pack.builtin === true || pack.id === DEFAULT_PACK_ID ? '默认' : pack.name
    }

    /**
     * 分包页读的是**选中那张 pack 的原始记录**，不是工作区求值链。
     *
     * 两者不是一回事：服务端行上的 `itemWorkspace` / `rank` 按**工作区绑定的** pack
     * 算，而分包页让用户逐张编辑 pack——选中哪张由本地状态决定，服务端不知道。
     * 拿绑定 pack 的结论渲染分包页，结果是每张 pack 都显示成同一份值：默认 pack 里
     * 显式关掉的项显示成「开」，其余 pack 全部显示成「跟随」，排序也退化成按名字。
     *
     * 这里只做「读原始记录 + 算档位」，不碰求值链：链（`pack.items ?? pack.groups ??
     * default.items ?? default.groups ?? true`）仍由服务端算，行上的 `open` 就是它。
     */
    function packRankOf(explicit, isDefault, landing) {
      if (explicit === true) return 'explicit-on'
      if (explicit === false) return 'explicit-off'
      if (isDefault) return 'explicit-on'
      return landing ? 'follow-on' : 'follow-off'
    }

    function groupIdOf(row) {
      return row.groupId || null
    }

    function groupNameOf(groups, groupId) {
      for (const group of groups || []) {
        if (group.id === groupId) return group.name
      }
      return '未分组'
    }

    /**
     * `ui` 段。
     *
     * 服务端一定有 `ui`；旧面板靠 `policy` 投影兜底的那条分支随兼容层一起删掉了。
     */
    function compareCwd(left, right) {
      const order = left.localeCompare(right, 'zh', { numeric: true, sensitivity: 'base' })
      return order !== 0 ? order : left < right ? -1 : left > right ? 1 : 0
    }

    /**
     * 仍注册的工作区路径（归一化后）；`null` 表示拿不到权威来源。
     *
     * 权威来源是宿主的 `workspaces` 服务。删除工作区只删注册，目录与 Session 都留着
     * （上游 `dsh-api-workspace-controller` 的 `delete` 注释原文：Delete one
     * Workspace registration without deleting its directory or Sessions），所以会话列表
     * 里仍然带着它的 cwd。只看会话列表，工作区页就会把已删的工作区一直列着。
     *
     * 返回 `null` 表示拿不到权威来源，调用方据此退回「不过滤」：宿主没有这个服务、
     * 快照报错、或等不到首帧（见 WORKSPACE_SNAPSHOT_WAIT_MS）。报错不跟着等——
     * 那种情况不会再来一封「好了」，等满超时只会让面板白白卡住。
     */
    async function registeredWorkspacePaths(host) {
      const service = host && host.workspaces ? host.workspaces : workspacesServiceOf(host && host.ctx)
      const source = service && service.list ? service.list : null
      if (source === null) return null
      const immediate = workspaceSnapshotOf(source)
      if (!immediate.pending) return immediate.paths
      if (typeof source.subscribe !== 'function' || typeof setTimeout !== 'function') return null
      return await new Promise((resolve) => {
        let settled = false
        let unsubscribe = () => {}
        let timer = null
        const finish = (value) => {
          if (settled) return
          settled = true
          try {
            unsubscribe()
          } catch {
            // 退订失败不影响结论。
          }
          if (timer !== null) clearTimeout(timer)
          resolve(value)
        }
        timer = setTimeout(() => finish(null), WORKSPACE_SNAPSHOT_WAIT_MS)
        try {
          const off = source.subscribe(() => {
            const next = workspaceSnapshotOf(source)
            if (!next.pending) finish(next.paths)
          })
          if (typeof off === 'function') unsubscribe = off
        } catch {
          finish(null)
          return
        }
        // subscribe 可能同步把快照推到就绪；也可能在订阅前就已经到了。
        const after = workspaceSnapshotOf(source)
        if (!after.pending) finish(after.paths)
      })
    }

    /**
     * 一份快照的读法：`{ pending: true }` 表示还没到、值得等；
     * 否则 `{ pending: false, paths }`，`paths` 为 `null` 说明这个来源没法用。
     */
    function workspaceSnapshotOf(source) {
      let snapshot = null
      try {
        snapshot = typeof source.getSnapshot === 'function' ? source.getSnapshot() : null
      } catch {
        return { pending: false, paths: null }
      }
      if (!snapshot || snapshot.state === 'error') return { pending: false, paths: null }
      if (snapshot.state !== 'idle' || snapshot.phase !== 'ready') return { pending: true, paths: null }
      const paths = new Set()
      for (const item of Array.isArray(snapshot.items) ? snapshot.items : []) {
        const key = normalizeCwd(item && item.path)
        if (key !== null) paths.add(key)
      }
      return { pending: false, paths: paths }
    }

    /**
     * 已知工作区：从会话列表里取 cwd，排除子代理会话，只留仍注册的工作区，按路径去重排序。
     *
     * 不截断：工作区页要能管理全部绑定，第 31 个目录不能从管理页消失。同一目录的
     * 多种写法按 `updatedAt` 取最近更新的那条，展示序只由路径决定。取不到会话时
     * 返回空列表——面板仍能编辑 pack，只是工作区清单读不到，其它页照常。
     *
     * 「仍注册」这一步不能省：删掉一个工作区之后，它的 Session 仍在磁盘上，
     * 于是它的 cwd 每次都会作为一行冒出来（见 `registeredWorkspacePaths`）。
     * 绑定表里残留的键不进清单，见 ADR-0026。
     */
    async function listWorkspaceCwds(host) {
      const session = host && host.remote ? host.remote.session : null
      if (!session || typeof session.list !== 'function') return []
      let result
      try {
        result = await session.list({})
      } catch {
        return []
      }
      if (!result || result.ok !== true) return []
      const registered = await registeredWorkspacePaths(host)
      const items = result.value && Array.isArray(result.value.items) ? result.value.items : []
      const roots = items.filter(
        (item) => item && typeof item.cwd === 'string' && item.cwd !== '' && item.origin !== 'subagent',
      )
      roots.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      const cwds = []
      const seen = {}
      for (const item of roots) {
        const key = normalizeCwd(item.cwd)
        if (key === null || seen[key] === true) continue
        if (registered !== null && !registered.has(key)) continue
        seen[key] = true
        cwds.push(item.cwd)
      }
      return cwds.sort((a, b) => compareCwd(normalizeCwd(a), normalizeCwd(b)))
    }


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
                      className: 'dsh-space-pack-mcp-row dsh-mcp-pack-row',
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
            onChange: (value) => run([{ op: 'showChip', value: value }]),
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
                className: 'dsh-space-pack-mcp-row dsh-mcp-pack-row',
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
          className: 'dsh-space-pack-mcp-row dsh-mcp-pack-row',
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
                className: 'dsh-space-pack-mcp-row dsh-mcp-pack-row',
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
          onWriteCommitted = () => ctx.__spacePack?.refreshChip?.()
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

    })()

    const __D_model = (() => {
/**
 * 本包给共享层的取值（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → panel-base.js → client/protocol.js → panel.js。
 */

/** 残留键里「能力项」这一类的名字。model 没有残留键的概念，但协议层拼默认段时要这个键。 */
const STALE_ITEM_LABEL = '条目'

/** `ui` 段里「显示官方项」的字段名。model 没有这个开关，但协议层拼默认 UI 时要这个键名。 */
const SHOW_OFFICIAL_FIELD = 'showOfficialModels'

/** `ui` 段缺席时的缺省值。 */
const UI_DEFAULTS = { showChip: true, defaultTab: 'packs' }

/** 本包在共享样式表 `S` 上追加的键。 */
const S_EXTRA = () => ({
      badgeWarn: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.error,
        color: T.error,
        whiteSpace: 'nowrap',
      },
      reset: {
        border: 0,
        background: 'transparent',
        cursor: 'pointer',
        color: T.dim,
        fontSize: '12px',
        padding: '2px 4px',
        minHeight: '24px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      rowMeta: { color: T.dim, fontSize: '12px', marginTop: '3px', lineHeight: 1.5 },
      field: { padding: '6px 0 10px', borderTop: '1px solid ' + T.border },
      fieldHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 10px', marginTop: '8px' },
      fieldRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '4px 10px' },
      fieldLabel: { color: T.dim, fontSize: '11px', minWidth: '64px' },
      notice: { marginTop: '8px', padding: '6px 10px', borderRadius: '6px', border: '1px solid ' + T.border, color: T.dim, fontSize: '12px' },
      fallbackRow: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', padding: '4px 10px 4px 22px' },
      mono: { color: T.faint, fontSize: '11px', fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all', whiteSpace: 'pre-wrap' },
      probeFail: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.error,
        background: 'rgba(192,57,43,0.10)',
        color: T.error,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      disabledSection: { opacity: 0.5, pointerEvents: 'none', userSelect: 'none' },
      /**
       * 行内操作按钮的尺寸与排布。颜色、hover、危险态全部在 `PANEL_CSS` 里——
       * 内联写 `background` / `color` 会压掉 CSS 的 `:hover`（ui-baseline 红线 7）。
       * 尺寸对齐官方设置页行内按钮：高 28px、左右 10px、12px 字、radius-sm。
       */
      textarea: {
        width: '100%',
        boxSizing: 'border-box',
        minHeight: '88px',
        padding: '6px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.6,
        fontFamily: 'inherit',
        resize: 'vertical',
      },
      // 分段控件照官方：容器不画整条外框，每个选项是各自独立的小按钮；
      // 选中项用浅底 + 更亮的文字，而不是整块品牌色——官方设置页就是这个观感。
      section: { borderRadius: '8px', border: '1px solid ' + T.border, marginBottom: '8px' },
      rowFirst: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px',
        borderBottom: '1px solid ' + T.border,
      },
      root: { fontSize: '13px', color: T.text },
      hero: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },

      delta: { padding: '3px 0', fontSize: '12px', color: T.text, lineHeight: 1.6 },
})


/**
 * 面板的基础层：React、样式、基础组件、以及不依赖条目形状的工具。
 *
 * 这些在四个域里真的相同（`Switch` 不会因为管的是 MCP 行而变形）。协议相关的部分
 * （路径、传输、待保存键、求值对象）在 `panel-protocol.js` 或各包的 `client/protocol.js`。
 *
 * 拼接顺序：`client/prelude.js` → 本文件 → 协议层 → `client/panel.js`。
 */
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    /** 内置 pack 的 id。未绑定的工作区按它求值。 */
    const DEFAULT_PACK_ID = 'default'

/**
 * 排序档位的序。与 core 的 `RANK_ORDER` 逐字一致——浏览器半边走不了服务端模块，
 * 只能复制；`test/client.test.js` 逐档比对两边，漂移立刻红。
 */
const RANK_ORDER = {
  'explicit-on': 0,
  'explicit-off': 1,
  'follow-on': 2,
  'follow-off': 3,
}
    /**
     * 等 `workspaces` 快照到达的上限。
     *
     * 面板打开时宿主的 follow 流可能还没吐 baseline（`phase: 'pending'`）。等不到就
     * 按旧行为列全部目录：多列一个已删工作区是可撤销的观感问题，把整页绑定的目录
     * 清空会让用户以为配置丢了。
     */
    const WORKSPACE_SNAPSHOT_WAIT_MS = 1500
    /**
     * chip 的容器查询断点与两态交互样式。
     *
     * 宿主输入框底栏 `.row` 声明了 `container-type: inline-size`，并用
     * `@container (width <= 560px)` 控制这一带按钮的间距。chip 的字号与图标
     * 对齐官方控件后整体变宽，断点相应上调到 640px，仍与官方同步折叠。
     *
     * 用 CSS 容器查询而不是 JS 量宽：插槽把 chip 包在一个与它等宽的容器里，
     * 量父级永远偏小；往上找祖先又依赖具体层级，两种做法都会误判。
     *
     * hover 与 focus 只能写在 CSS 里：内联 style 表达不了伪类。两态各抄官方
     * 对应控件——默认态用 ModelSelect trigger 的 hover，绑定态用 PlanChip 的。
     *
     * **space-pack 的四域不再用它**（合并 chip 归外壳，用 `shell.js` 的 `SPACE_CSS`）；
     * 仍然在用它的包（`dsh-attachment-cleanup` 的浮层关闭按钮）走同一条共享层。
     * 删之前先看清楚谁在消费——这份 CSS 跨越了「四域」的边界。
     */
    const CHIP_CSS =
      '.dsh-space-pack-model-chip { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background: transparent; color: var(--dsw-alias-label-secondary, GrayText); font-weight: 400 }' +
      '.dsh-space-pack-model-chip[data-bound="true"] { border-color: transparent; background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); font-weight: 500 }' +
      '.dsh-space-pack-model-chip:hover { background: var(--dsw-alias-interactive-bg-hover) }' +
      '.dsh-space-pack-model-chip[data-bound="true"]:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.dsh-space-pack-model-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      '@container (max-width: 640px) { .dsh-space-pack-model-chip-text { display: none } }'

    /**
     * 面板按钮与待保存标记的样式。
     *
     * 尺寸抄官方设置页的行内操作按钮（`ModelsSection.module.css` 的
     * `.rowActions .secondaryButton`）：高 28px、左右 10px、12px 字、`--dsw-radius-sm`。
     * 颜色一律留在类里：内联写 `background` / `color` 会压掉 `:hover`（ui-baseline 红线 7）。
     *
     * 删除确认态抄官方的危险按钮：浅红底 + 红字，hover 用
     * `--dsw-alias-interactive-bg-hover-danger`。官方二次确认是弹窗，这里压成行内两段，
     * 所以只换底色与字重、不加描边；加重靠底色，靠描边会像被框住的一块错误。
     */
    /**
     * 待保存行的底色。
     *
     * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
     * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
     * 做法（pack 行就是浅底），也不会和任何文字抢位置。
     */
    const PENDING_BG =
      'color-mix(in srgb, var(--dsw-alias-state-business-tertiary, rgba(65,118,230,0.16)) 55%, transparent)'

    const PANEL_CSS =
      '.dsh-space-pack-model-btn { transition: background 120ms ease, border-color 120ms ease, color 120ms ease }' +
      '.dsh-space-pack-model-btn-secondary { border-color: var(--dsw-alias-border-l1, rgba(127,127,127,0.3)); background: transparent; color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-model-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }' +
      // 确认条上的次要按钮：无边框、浅灰底。照官方弹窗的「取消」——透明底 + 描边在浅色面板上
      // 会读成一条黑框，有底色才显得是按钮而不是一个框。
      '.dsh-space-pack-model-btn-quiet { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12)); color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-model-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-interactive-bg-hover)) }' +
      // 主操作：实心。官方弹窗的「保存」就是这个范式（`button-primary-fill` + `label-primary-foreground`）。
      '.dsh-space-pack-model-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff) }' +
      '.dsh-space-pack-model-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #33383f) }' +
      '.dsh-space-pack-model-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #c0392b) }' +
      '.dsh-space-pack-model-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.12)) }' +
      // 确认态照官方的 dangerButton：无边框，只换底色与字重。
      // 官方没有任何"加红描边"的危险按钮，那是我自己发明的，观感上像被框住的一块错误。
      '.dsh-space-pack-model-btn-danger[data-armed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.14)); color: var(--dsw-alias-state-error-primary, #c0392b); font-weight: 500 }' +
      '.dsh-space-pack-model-btn-danger[data-armed="true"]:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.22)) }' +
      '.dsh-space-pack-model-btn:disabled { opacity: 0.4; cursor: default }' +
      '.dsh-space-pack-model-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      /*
       * 可点行的底色与 hover 全走类。
       *
       * 这几行的底色原本是内联写的（当前项灰底 / 待保存浅蓝），内联会压掉 `:hover`
       * ——红线 7 那条坑。改成 `data-state` 交给 CSS，两种状态与 hover 才能共存。
       */
      '.dsh-space-pack-model-row { transition: background 120ms ease; cursor: pointer }' +
      '.dsh-space-pack-model-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)) }' +
      // 「当前」用一块**实心浅填充**，不是加深边框：边框只差一档，用户看不出哪一行是当前
      // （官方设置页左栏的选中项也是整块底色）。
      //
      // 20% 中灰——与官方「跟随系统」那张卡片的选中底同一个量级。别往深里调：这条规则
      // 很长一段时间没命中（选择器 `.dsh-space-pack-model-row` 与三域硬编码的 `dsh-<域>-pack-row`
      // 对不上），于是「看着不够明显」被误判成颜色太浅，一度加到 40%，整行发黑。
      // 2026-12-12 给那些行补了 `dsh-space-pack-model-row` 类之后，浅色就够看了。
      '.dsh-space-pack-model-row[data-state="current"] { background: rgba(127,127,127,0.2) }' +
      '.dsh-space-pack-model-row[data-state="pending"] { background: ' + PENDING_BG + ' }'

    const T = {
      text: 'var(--dsw-alias-label-primary, CanvasText)',
      dim: 'var(--dsw-alias-label-secondary, GrayText)',
      faint: 'var(--dsw-alias-label-tertiary, GrayText)',
      surface:
        'var(--dsw-alias-bg-layer-1, Canvas)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.35))',
      borderStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      // 不用 --dsw-alias-state-idle-primary：暗色主题下它解析成接近白色，
      // 与白色圆点叠成一条纯白胶囊，开/关完全看不出来。这里用固定的半透明灰，
      // 再给轨道加一圈内描边，暗色与亮色下都有轮廓。
      idle: 'rgba(127, 127, 127, 0.38)',
      error: 'var(--dsw-alias-state-error-primary, #c0392b)',
      warn: 'var(--dsw-alias-state-warning-primary, #b7791f)',
      onAccent: '#ffffff',
      /*
       * 开关配色照官方「反色」风格：开态轨道取前景色（暗色主题下是亮白），圆点取底色
       * （近黑）；关态轨道是中灰、圆点是浅圆点。反色在亮暗两套主题里都成立，
       * 也不依赖品牌色——品牌色在主题里存在与否不确定，撞色时开关就废了。
       */
      track: 'var(--dsw-alias-label-primary, #e6e6e6)',
      trackOff: 'rgba(127, 127, 127, 0.30)',
      knob: 'var(--dsw-alias-bg-layer-1, #111111)',
      knobOff: 'rgba(255, 255, 255, 0.92)',
      /*
       * 待保存行的底色。
       *
       * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
       * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
       * 做法（pack 行就是浅底），也不会和任何文字抢位置。
       */
      pendingBg: PENDING_BG,
      // 各包追加的样式键（见 client/prelude.js 的 T_EXTRA）。多数域没有，可省略。
      ...(typeof T_EXTRA === 'function' ? T_EXTRA() : {}),
    }

    const S = {
      title: { fontSize: '15px', fontWeight: 600, color: T.text },
      hint: { color: T.dim, fontSize: '12px', lineHeight: 1.6 },
      bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '14px 0 10px' },
      input: {
        flex: '1 1 200px',
        minWidth: '160px',
        padding: '6px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '13px',
      },
      // 分段控件照官方：容器不画整条外框，每个选项是各自独立的小按钮；
      // 选中项用浅底 + 更亮的文字，而不是整块品牌色——官方设置页就是这个观感，
      // 品牌色实心块在暗色主题下会盖掉周围所有信息。
      segment: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      segItem: (active) => ({
        padding: '4px 10px',
        cursor: 'pointer',
        borderRadius: '6px',
        // 选中态照官方设置页的分段控件，与外壳的域 tab（`SPACE_TAB_ACTIVE`）**同一套取值**：
        // 浅品牌底 + 品牌色文字 + 加粗。不用品牌色实心块（ui-baseline 红线 3）。
        //
        // 原先选中只表现为「深一点的灰边 + 22% 灰底」，而顶部域 tab 是浅蓝底——同一屏上
        // 两种写法，用户看不出分页按钮哪个是当前页。边框留 `transparent` 而不是去掉，
        // 否则选中/未选中差 1px，切换时整行会抖。
        border: '1px solid ' + (active ? 'transparent' : T.border),
        background: active ? 'var(--dsw-alias-state-business-tertiary)' : 'transparent',
        color: active ? 'var(--dsw-alias-state-business-primary)' : T.dim,
        fontWeight: active ? 500 : 400,
        fontSize: '12px',
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        transition: 'background 120ms ease, color 120ms ease, border-color 120ms ease',
      }),
      group: { borderRadius: '8px', border: '1px solid ' + T.border, marginBottom: '8px' },
      groupHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', cursor: 'pointer' },
      groupName: { fontWeight: 600, flex: '1 1 auto', color: T.text },
      badge: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.border,
        color: T.dim,
        whiteSpace: 'nowrap',
      },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '6px 10px 6px 22px',
        borderTop: '1px solid ' + T.border,
      },
      rowMain: { flex: '1 1 auto', minWidth: 0 },
      rowName: { fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: T.text },
      origin: {
        marginLeft: '6px',
        padding: '0 4px',
        fontSize: '10px',
        fontFamily: 'inherit',
        color: T.dim,
        border: '1px solid ' + T.border,
        borderRadius: '3px',
        whiteSpace: 'nowrap',
      },
      groupInput: {
        flex: '1 1 auto',
        minWidth: '80px',
        fontWeight: 600,
        fontSize: '13px',
        color: T.text,
        background: 'transparent',
        border: '1px solid ' + T.border,
        borderRadius: '4px',
        padding: '2px 6px',
      },
      rowDesc: { color: T.dim, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sw: (on, disabled) => ({
        width: '36px',
        height: '20px',
        borderRadius: '999px',
        border: 0,
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        background: on ? T.track : T.trackOff,
        position: 'relative',
        flex: '0 0 auto',
        transition: 'background 140ms ease',
      }),
      knob: (on) => ({
        position: 'absolute',
        top: '2px',
        left: on ? '18px' : '2px',
        width: '16px',
        height: '16px',
        borderRadius: '999px',
        background: on ? T.knob : T.knobOff,
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.28)',
        transition: 'left 140ms ease, background 140ms ease',
      }),
      /**
       * 行内操作按钮的尺寸与排布。颜色、hover、危险态全部在 `PANEL_CSS` 里——
       * 内联写 `background` / `color` 会压掉 CSS 的 `:hover`（ui-baseline 红线 7）。
       * 尺寸对齐官方设置页行内按钮：高 28px、左右 10px、12px 字、radius-sm。
       */
      btn: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 10px',
        borderWidth: '.5px',
        borderStyle: 'solid',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      /**
       * 底部停靠区：提示行 + 待保存条。贴住面板底边，内容再长也一直看得见。
       * 分隔线只在停靠区顶沿画一条，内部两行之间不再加线。
       */
      dock: {
        position: 'sticky',
        bottom: 0,
        zIndex: 20,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /** 提示行：警告色浅底，右侧一个关闭。 */
      noticeBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-state-warn-tertiary, rgba(245,158,11,0.14))',
      },
      /** 待保存条：不贴边，位置由 `dock` 决定。 */
      pendingBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 12px',
      },
      /** 弹层里的同一条：不贴边、不画分隔线，交给外层的 `bottomBar`。 */
      pendingInline: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flex: '1 1 auto',
        minWidth: 0,
      },
      /**
       * 弹层的底栏：左「关闭」右「待保存 + 撤销/保存」。
       * 「关闭」位置固定在最左：它一会儿在左一会儿在右，只会让人重新找一次按钮。
       */
      bottomBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginTop: '14px',
        paddingTop: '10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /*
       * 自绘下拉。原生 <select> 的弹出层由系统绘制，不跟主题：暗色下一点开是一块
       * 蓝底浮层，与官方设置页的语言选择器完全不是一个观感。这里改成按钮 + 浮层。
       */
      pickerTrigger: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        width: '100%',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '8px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.5,
        cursor: 'pointer',
        textAlign: 'left',
      },
      pickerLabel: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      pickerMenu: {
        position: 'absolute',
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 30,
        padding: '4px',
        borderRadius: '10px',
        border: '1px solid ' + T.border,
        background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, Canvas))',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
        maxHeight: '260px',
        overflowY: 'auto',
      },
      pickerItem: (active, hover) => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '6px 8px',
        borderRadius: '6px',
        fontSize: '12px',
        color: T.text,
        cursor: 'pointer',
        background: active || hover ? 'rgba(127, 127, 127, 0.18)' : 'transparent',
      }),
      error: { color: T.error, fontSize: '12px', marginBottom: '8px' },
      empty: { color: T.faint, padding: '12px 4px', fontSize: '12px' },
      /**
       * 需要用户注意但不阻断的提示（残留键、宿主能力缺失）。
       *
       * 与另外两包同形：浅黄底 + 黄字 + 描边。用 `S.hint` 代替它会让这类提示
       * 与普通说明文字长得一样，用户扫过去不会停。
       */
      probeWarn: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.warn,
        background: 'rgba(183,121,31,0.10)',
        color: T.warn,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      modalBack: {
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
      },
      modal: {
        width: 'min(560px, 92vw)',
        maxHeight: '78vh',
        // 下拉浮层要溢出弹层边缘，裁切会把它切掉一半；内容本来就短，不需要滚动。
        overflow: 'visible',
        background: T.surface,
        color: T.text,
        border: '1px solid ' + T.borderStrong,
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
        fontSize: '13px',
      },
      /**
       * 吸顶的区块标题。
       *
       * 分包页第二块有几百行，滚到中段时「包内开关：哪张 pack」早就滚出视口了，
       * 而这一块每一行都在往这张 pack 里写决定。标题跟着滚走等于让人盲改。
       * `top: 0` 相对最近的滚动祖先（宿主的设置弹层内容区）；要是宿主自己也吸顶，
       * 这里会被压住——那就只能退回不吸顶，别硬加偏移量去猜。
       */
      blockTitleSticky: {
        position: 'sticky',
        top: 0,
        zIndex: 5,
        padding: '6px 0',
        marginBottom: '6px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        fontSize: '12px',
        fontWeight: 600,
        color: T.text,
      },
      block: { marginTop: '16px', paddingTop: '12px', borderTop: '1px solid ' + T.border },
      blockTitle: { fontSize: '12px', fontWeight: 600, color: T.text, marginBottom: '6px' },
      packRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid ' + T.border,
        marginBottom: '6px',
      },
      path: { fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: T.dim, wordBreak: 'break-all' },
      /**
       * chip 的尺寸与排布。颜色、字重、hover、focus 全部在 `CHIP_CSS` 里。
       *
       * 尺寸对齐官方输入框右侧控件（ModelSelect trigger / PlanChip）：高 28px、
       * 字号 13px、圆角 `--dsw-radius-sm`（8px）。两态尺寸必须一致，否则绑定与
       * 解绑时 chip 会横向跳动。
       *
       * **space-pack 的四域不再用它**；`dsh-attachment-cleanup` 的浮层关闭按钮仍在用。
       */
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 8px',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '13px',
        lineHeight: '20px',
        cursor: 'pointer',
        maxWidth: '140px',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      },
      /**
       * 文字要能缩：`text-overflow` 在内联的 button 上不生效，
       * 必须落在真正被裁的那个 flex item 上，且 `min-width: 0` 才肯缩。
       */
      chipText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      // 各包追加的样式键（见 client/prelude.js 的 S_EXTRA）。多数域没有，可省略。
      ...(typeof S_EXTRA === 'function' ? S_EXTRA() : {}),
    }

    /**
     * 极小的可观测量。
     *
     * 设置页改的是持久化配置，槽位注册却发生在 `apply` 里，两者在 React 上没有
     * 父子关系，改完不会自动重挂；chip 在会话页、设置页在设置弹层里，同理。
     * 一个 set/subscribe 就够了，不引任何状态库。
     */
    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      return {
        read: () => value,
        set: (next) => {
          if (value === next) return
          value = next
          for (const listener of listeners) listener()
        },
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    /**
     * 跨组件共享的界面状态。
     *
     * `showChip` 由 `apply` 订阅：设置页拨动后立刻挂上或摘下槽位。
     * `chipName` 是 chip 上显示的 pack 名。
     */
    const env = {
      onChipChange: null,
      sessionId: undefined,
    }
    const chipName = createSignal(null)

    // CHIP_LABEL 来自 `client/prelude.js`：chip 上的缩写是各包对外的口径。

    // ---------- 基础组件 ----------

    /**
     * 策略文件的告警。
     *
     * 写入失败不再是错误信封：它和既有的读告警一样，跟着视图的 `warnings` 回来，
     * 所以面板得有一处能看见。默认折起只显示条数——正常情况一条都没有，出现时才
     * 占位置；展开才列出全文。
     */
    function Warnings(props) {
      const [open, setOpen] = useState(false)
      const list = Array.isArray(props.warnings) ? props.warnings : []
      if (list.length === 0) return null
      return h(
        'div',
        { style: { marginTop: '8px' } },
        h(
          'button',
          {
            type: 'button',
            'aria-expanded': open,
            style: { ...S.badge, cursor: 'pointer' },
            onClick: () => setOpen(!open),
          },
          (open ? '▾ ' : '▸ ') + list.length + ' 条告警',
        ),
        open
          ? h(
              'div',
              { style: { ...S.hint, marginTop: '4px' } },
              list.map((warning, index) => h('div', { key: index }, warning)),
            )
          : null,
      )
    }

    /** 残留键的种类标签。键空间不同，混着显示用户分不清是能力项还是组。 */
    // 残留键的种类名由各域给；没有残留键概念的域（model）可以不定义。
  const STALE_KIND_LABEL = {
    item: typeof STALE_ITEM_LABEL === 'string' ? STALE_ITEM_LABEL : '条目',
    group: '分组',
    assignment: '归属',
  }

    /**
     * 残留键的提示与清理入口。
     *
     * 与 plugin-pack 同形：默认折叠，展开后每个键一行，带种类与「出现在哪些 pack 里」，
     * 并给清理按钮。清理走待保存改动，用户能先试算看到要删多少条再决定落盘。
     */
    function StaleKeys(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (entries.length === 0) return null

      /** 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。 */
      const commandsFor = (entry) => {
        if (entry.kind === 'assignment') return [{ op: 'assign', name: entry.key, groupId: null }]
        if (entry.kind === 'group') {
          return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
        }
        return (entry.packs || []).map((packId) => ({ op: 'packItem', packId: packId, name: entry.key, value: null }))
      }

      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)

      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          entries.length + ' 个键在策略里、当前名册里没有。已保留不删（重新装回来时决定还在），也可以现在清掉：',
        ),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry) =>
            h(
              'div',
              {
                key: entry.kind + ':' + entry.key,
                style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, STALE_KIND_LABEL[entry.kind] || entry.kind),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.key,
              ),
              h(
                'span',
                { style: { ...S.hint, flex: '0 0 auto' } },
                Array.isArray(entry.packs) && entry.packs.length > 0 ? entry.packs.join('、') : '全局',
              ),
              h(Button, { variant: 'secondary', onClick: () => props.onClear(commandsFor(entry)) }, '清理'),
            ),
          ),
        ),
        h(
          'div',
          { style: { marginTop: '6px', display: 'flex', gap: '8px' } },
          collapsed
            ? h(Button, { variant: 'quiet', onClick: () => setOpen(!open) }, open ? '收起' : '展开全部 ' + entries.length + ' 个')
            : null,
          h(Button, { variant: 'quiet', onClick: () => props.onClear(entries.flatMap(commandsFor)) }, '清理全部 ' + entries.length + ' 个'),
        ),
      )
    }

    function Switch(props) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': props.on,
          title: props.title || (props.on ? '已开启' : '已关闭'),
          disabled: props.disabled,
          style: S.sw(props.on, props.disabled),
          onClick: props.disabled ? undefined : () => props.onChange(!props.on),
        },
        h('span', { style: S.knob(props.on) }),
      )
    }

    function Segmented(props) {
      return h(
        'div',
        { style: S.segment },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              style: S.segItem(props.value === option.value),
              onClick: () => props.onChange(option.value),
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 三态开关：开 / 关 / 跟随。
     *
     * 「跟随」必须是独立可点的第三个选项：显式关掉与「不表态」是两件事，
     * 用「点两次循环」或和「开」共用一个按钮都表达不出来。选中态沿用分段控件的
     * 浅底样式，不引新样式。
     */
    const TRI_STATE = [
      { value: 'on', label: '开', title: '显式打开（压过组）' },
      { value: 'off', label: '关', title: '显式关闭（压过组）' },
      { value: 'follow', label: '跟随', title: '不记录，按组与默认求值' },
    ]

    function triStateOf(value, allowInherit) {
      if (value === true) return 'on'
      if (value === false) return 'off'
      // default pack 没有上一层：未记录就是取内置缺省（开），显示成「开」而不是「跟随」。
      return allowInherit === false ? 'on' : 'follow'
    }

    function TriState(props) {
      // `default` 是求值链的终点，没有「跟随」可言；两态就够，多一个按钮反而让人
      // 以为还能往上找。
      const allowInherit = props.allowInherit !== false
      const active = triStateOf(props.value, allowInherit)
      const options = allowInherit ? TRI_STATE : TRI_STATE.filter((option) => option.value !== 'follow')
      return h(
        'div',
        { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', flex: '0 0 auto' } },
        options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              title: option.title,
              'aria-pressed': active === option.value,
              disabled: props.disabled,
              style: {
                ...S.segItem(active === option.value),
                /*
                 * 三态是这个面板里点得最多的控件。原来是 11px 字 + 2px 7px 内距，
                 * 热区只有 19px 高——比被抱怨"太小"的删除按钮还小一截。
                 * 高度按官方控件档位取 24px（一排三个，28 会显得笨重）。
                 */
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                height: '24px',
                padding: '0 10px',
                fontSize: '12px',
                lineHeight: '18px',
                opacity: props.disabled ? 0.45 : 1,
                cursor: props.disabled ? 'not-allowed' : 'pointer',
              },
              onClick: () => {
                if (props.disabled) return
                props.onChange(option.value === 'on' ? true : option.value === 'off' ? false : null)
              },
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 面板按钮。颜色全部在 `PANEL_CSS` 里，这里只给尺寸与语义。
     *
     * 尺寸抄官方设置页的行内操作按钮（28px 高、左右 10px、12px 字、radius-sm），
     * 比原来的裸文字热区大一倍以上——裸文字只有字号那么高，指针要精确压住才点得中。
     */
    function Button(props) {
      const variant = props.variant || (props.danger === true ? 'danger' : 'secondary')
      const className = 'dsh-space-pack-model-btn dsh-space-pack-model-btn-' + variant
      return h(
        'button',
        {
          type: 'button',
          disabled: props.disabled === true,
          className: className,
          style: { ...S.btn, ...(props.style || {}) },
          title: props.title || '',
          ref: props.innerRef,
          'data-armed': variant === 'danger' && props.armed === true ? 'true' : undefined,
          onClick: props.onClick,
        },
        props.children,
      )
    }

    /**
     * 删除的二次确认：第一次点变成「确认」（浅红底 + 红字），再点一次才执行。
     *
     * 不用弹窗：这类删除都发生在列表行里，弹窗要额外一次「关闭」动作；
     * 行内二次确认把成本压到一次点击，误点的代价只是多看一眼。
     * 进入确认态后 4 秒自动撤销，点别处也撤销，避免一直停在危险状态。
     *
     * 删除是唯一「点了就没了」的动作（不进待保存队列，见 ADR 0006），
     * 所以确认态必须比常态明显：文案换成「确认」、红字、浅红底。
     */
    function ConfirmButton(props) {
      const [armed, setArmed] = useState(false)
      const boxRef = useRef(null)
      const disabled = props.disabled === true
      useEffect(() => {
        if (!armed) return undefined
        const timer = setTimeout(() => setArmed(false), 4000)
        return () => clearTimeout(timer)
      }, [armed])
      useEffect(() => {
        if (!armed) return undefined
        const onDown = (event) => {
          const node = boxRef.current
          if (node && node.contains(event.target)) return
          setArmed(false)
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [armed])
      return h(
        Button,
        {
          danger: true,
          armed: armed,
          disabled: disabled,
          innerRef: boxRef,
          style: props.style,
          title: armed ? '再点一次确认删除' : props.title || '',
          onClick: (event) => {
            event.stopPropagation()
            if (disabled) return
            if (!armed) {
              setArmed(true)
              return
            }
            setArmed(false)
            props.onConfirm()
          },
        },
        armed ? props.confirmLabel || '确认' : props.label || '删除',
      )
    }

    /**
     * 面板内输入框的 Esc 只作用于输入框自己，不冒泡。
     *
     * 宿主的设置弹层把 Esc 当「关闭面板」：改名途中按 Esc 想反悔，
     * 结果整个面板关掉，改了一半的名字也一起没了。
     */
    function stopEscape(event) {
      if (event.key === 'Escape') event.stopPropagation()
    }

    /** 每条命令命中哪一格状态。同键后写覆盖，队列里永远只有最后一次取值。 */
    /**
     * 待保存期间的组名回溯表：组 id → 改动前的名字。
     *
     * 冻结的是「排序键」，不是视图。组 id 与行键都不变，只有分组名要回溯——否则改完名
     * 的那一组会立刻跳到新位置，下一次点击就落在别的组上。也不能用 `base` 的数组位置
     * 当序：列表平时按名字排，两者顺序本来就不同，那样一进待保存状态反而会重排一次。
     *
     * `frozen` 为 false 时返回空表，调用方按当前名字排即可。
     */
    function frozenGroupNames(base, frozen) {
      const map = new Map()
      if (!frozen) return map
      const groups = base && base.groups && Array.isArray(base.groups.groups) ? base.groups.groups : []
      for (const group of groups) {
        if (group && typeof group.id === 'string') map.set(group.id, group.name)
      }
      return map
    }

    function createQueue(keyOf) {
      let entries = []
      let uid = 0

      const set = (next) => {
        entries = next
        return next
      }

      return {
        get entries() {
          return entries
        },
        get count() {
          return entries.length
        },
        /** 被改动命中的键，供行渲染标出「这一行还没保存」。 */
        keys() {
          const set = new Set()
          for (const entry of entries) if (entry.key !== null) set.add(entry.key)
          return set
        },
        commands() {
          return entries.map((entry) => entry.command)
        },
        push(commands) {
          const list = Array.isArray(commands) ? commands : [commands]
          const next = entries.slice()
          for (const command of list) {
            const key = keyOf(command)
            if (key !== null) {
              for (let index = next.length - 1; index >= 0; index -= 1) {
                if (next[index].key === key) next.splice(index, 1)
              }
            }
            uid += 1
            next.push({ id: uid, key: key, command: command })
          }
          return set(next)
        },
        undo() {
          return set(entries.slice(0, -1))
        },
        discard() {
          return set([])
        },
        /** 换一个新引用但内容不变：删除是另一条写盘路径，队列没变也要重算一次试算。 */
        touch() {
          return set(entries.slice())
        },
        /** 丢掉命中 predicate 的命令，返回丢掉的条数。 */
        drop(predicate) {
          const victims = entries.filter((entry) => predicate(entry.command))
          if (victims.length === 0) return 0
          set(entries.filter((entry) => !predicate(entry.command)))
          return victims.length
        },
      }
    }

    /**
     * 待保存改动。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     *
     * 这里只剩两件需要 React 的事：试算的世代号与提交。队列规则全在 `createQueue`，
     * 因此可以脱离渲染直接测。
     */
    function usePending(options) {
      const queueRef = useRef(null)
      if (queueRef.current === null) queueRef.current = createQueue(pendingKey)
      const queue = queueRef.current
      const [entries, setEntries] = useState(queue.entries)
      const [preview, setPreview] = useState({ data: null, loading: false, error: null })
      const seq = useRef(0)
      const latest = useRef(options)
      latest.current = options

      useEffect(() => {
        if (entries.length === 0) {
          // 队列空了就让上一次在途的试算作废，避免它的响应把视图改回「有改动」。
          seq.current += 1
          setPreview({ data: null, loading: false, error: null })
          return
        }
        const mine = (seq.current += 1)
        setPreview((prev) => ({ data: prev.data, loading: true, error: null }))
        latest.current.preview(queue.commands()).then(
          (data) => {
            if (mine === seq.current) setPreview({ data: data, loading: false, error: null })
          },
          (error) => {
            if (mine === seq.current) {
              setPreview((prev) => ({ data: prev.data, loading: false, error: String(error.message || error) }))
            }
          },
        )
      }, [entries])

      /** 把队列的新数组交给 React：队列自己同步持有同一份，事件回调里读到的永远是最新。 */
      const apply = useCallback((next) => {
        setEntries(next)
        return next
      }, [])

      const push = useCallback((commands) => apply(queue.push(commands)), [apply, queue])
      const undo = useCallback(() => apply(queue.undo()), [apply, queue])
      const discard = useCallback(() => apply(queue.discard()), [apply, queue])
      const refresh = useCallback(() => apply(queue.touch()), [apply, queue])

      const resetPreview = useCallback(() => {
        seq.current += 1
        setPreview({ data: null, loading: false, error: null })
      }, [])

      const drop = useCallback(
        (predicate) => {
          const dropped = queue.drop(predicate)
          if (dropped > 0) apply(queue.entries)
          return dropped
        },
        [apply, queue],
      )

      const commit = useCallback(async () => {
        const commands = queue.commands()
        if (commands.length === 0) return true
        try {
          const data = await latest.current.apply(commands)
          apply(queue.discard())
          latest.current.onApplied(data)
          return true
        } catch (error) {
          setPreview((prev) => ({ ...prev, error: String(error.message || error) }))
          return false
        }
      }, [apply, queue])

      const keys = useMemo(() => queue.keys(), [entries, queue])

      return {
        entries: entries,
        keys: keys,
        preview: preview,
        push: push,
        undo: undo,
        discard: discard,
        drop: drop,
        refresh: refresh,
        resetPreview: resetPreview,
        commit: commit,
        count: entries.length,
      }
    }

    /** 停靠区上方那一行提示：说清楚发生了什么，给一个关掉它的入口。 */
    function NoticeBar(props) {
      return h(
        'div',
        { style: S.noticeBar },
        h(
          'span',
          {
            style: {
              ...S.hint,
              flex: '1 1 auto',
              minWidth: 0,
              color: 'var(--dsw-alias-state-warn-label, #b7791f)',
            },
          },
          props.text,
        ),
        h(Button, { variant: 'quiet', onClick: props.onClose, title: '关闭提示' }, '关闭'),
      )
    }

    /** 底部待保存条：左计数与错误，右「撤销 / 放弃全部 / 保存」。 */
    function PendingBar(props) {
      if (props.count === 0) return null
      const busy = props.busy === true
      // 设置页里贴住底边（内容很长，要一直看得见）；弹层里不贴，由外层底栏排布。
      const inline = props.inline === true
      const style = inline ? S.pendingInline : S.pendingBar
      return h(
        'div',
        { style: style },
        // 弹层里「关闭」占住最左，这里先把空位弹开，让文字与按钮一起靠右。
        inline ? h('span', { key: 'spacer', style: { flex: '1 1 auto' } }) : null,
        h(
          'span',
          {
            style: { ...S.hint, flex: inline ? '0 0 auto' : '1 1 auto', color: props.error ? T.error : undefined },
          },
          props.error ? '未保存：' + props.error : '已改 ' + props.count + ' 项，尚未保存',
        ),
        h(Button, { variant: 'quiet', onClick: props.onUndo, disabled: busy }, '撤销'),
        // 只有一项时「撤销」与「放弃全部」做的是同一件事，多一个按钮只是多一次选择。
        props.count > 1
          ? h(Button, { variant: 'quiet', onClick: props.onDiscard, disabled: busy }, '放弃全部')
          : null,
        h(Button, { variant: 'primary', onClick: props.onCommit, disabled: busy }, busy ? '保存中…' : '保存'),
      )
    }

    function Chevron() {
      return h(
        'svg',
        {
          width: 10,
          height: 10,
          viewBox: '0 0 10 10',
          'aria-hidden': true,
          style: { flex: '0 0 auto', opacity: 0.65 },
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
     * `options` 是 `[{ value, label }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */
    function Picker(props) {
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
          h(Chevron),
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
                    style: S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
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

    // ---------- 宿主与求值 ----------

    /**
     * 取 `ctx.remote`。
     *
     * 服务是否在 `ctx` 上由 `inject` 决定：声明了才可能有值。但 `ctx.get` 对取不到
     * 的已声明服务是**抛错**而不是返回 undefined，所以探测必须包 try/catch——
     * 这一行漏了会让整个 client 模块加载失败，桌面端直接起不来。
     * 取不到就退化成 `remote: null`：工作区页会空着（目录清单就来自 `remote`），
     * 其它页照常工作。
     */
    function createHost(ctx) {
      let remote = null
      try {
        remote = (ctx && ctx.remote) || null
      } catch {
        remote = null
      }
      if (remote === null || !remote.session) {
        try {
          const session = typeof ctx.get === 'function' ? ctx.get('remote.session') : undefined
          if (session) remote = { session: session }
        } catch {
          // 取不到就保持 null。
        }
      }
      return { ctx: ctx, remote: remote, workspaces: workspacesServiceOf(ctx) }
    }

    /**
     * 取宿主的 `workspaces` 服务（`dsh-api-workspace-controller` 注册的那个）。
     *
     * 不进 `inject`：声明了它，没有这个服务的宿主就永远不调用 `apply`，整个面板跟着
     * 消失。Cordis 的 `ctx.get` 明说不要求 inject（「Read a service from the store
     * without the inject requirement」），取不到返回 undefined。因此这里是可选能力，
     * 降级方向是「按旧行为多列几个目录」，不是「清空整页」。
     */
    function workspacesServiceOf(ctx) {
      let service = null
      try {
        service = (ctx && ctx.workspaces) || null
      } catch {
        service = null
      }
      if (service === null || !service.list) {
        try {
          const found = typeof ctx.get === 'function' ? ctx.get('workspaces') : undefined
          if (found) service = found
        } catch {
          // 取不到就当宿主没有这个服务。
        }
      }
      return service && service.list ? service : null
    }

    /**
     * 工作区键归一，必须与服务端 `normalizeCwd` 逐字节一致：
     * 反斜杠转正斜杠、去尾斜杠、Windows 下转小写、盘符根保留尾斜杠（`c:/`）。
     * 这里只用它回读 `bindings`；发出去的 cwd 保持原样，由服务端自己归一。
     */
    function normalizeCwd(cwd) {
      if (typeof cwd !== 'string') return null
      const trimmed = cwd.trim()
      if (trimmed === '') return null
      let unified = trimmed.replace(/\\/gu, '/')
      if (isWindows()) unified = unified.toLowerCase()
      if (unified.length > 1) {
        const stripped = unified.replace(/\/+$/u, '')
        if (stripped === '') return '/'
        return /^[a-z]:$/iu.test(stripped) ? stripped + '/' : stripped
      }
      return unified
    }

    /**
     * 绑定命令的待保存键。
     *
     * 服务端按归一化后的 cwd 落盘，所以「这一行有没有未保存改动」也必须按归一化后的
     * cwd 查。两边各写一遍时 Windows 上必然不等（`C:\\x` vs `c:/x`），
     * 待保存标记永不出现。
     */
    function bindKeyOf(cwd) {
      const key = normalizeCwd(cwd)
      return 'bind:' + (key === null ? cwd : key)
    }

    function isWindows() {
      try {
        if (typeof process !== 'undefined' && process && typeof process.platform === 'string') {
          return process.platform === 'win32'
        }
      } catch {
        // 浏览器里没有 process。
      }
      try {
        return typeof navigator !== 'undefined' && /windows/i.test(String(navigator.userAgent || ''))
      } catch {
        return false
      }
    }

    /** 读绑定：先精确匹配；历史键大小写不同时再比一次小写。 */
    function bindingOf(bindings, cwd) {
      if (!bindings || !bindings.bindings) return null
      const key = normalizeCwd(cwd)
      if (key === null) return null
      const exact = bindings.bindings[key]
      if (typeof exact === 'string') return exact
      const lower = key.toLowerCase()
      for (const candidate of Object.keys(bindings.bindings)) {
        if (candidate.toLowerCase() === lower) return bindings.bindings[candidate]
      }
      return null
    }

    function hasPack(packs, id) {
      if (typeof id !== 'string') return false
      for (const pack of packs || []) {
        if (pack.id === id) return true
      }
      return false
    }

    function packById(packs, id) {
      if (!Array.isArray(packs)) return null
      for (const pack of packs) {
        if (pack.id === id) return pack
      }
      return packs.length > 0 ? packs[0] : null
    }

    function defaultPackOf(packs) {
      for (const pack of packs || []) {
        if (pack.id === DEFAULT_PACK_ID) return pack
      }
      return null
    }

    /**
     * 名册的显示序。
     *
     * 服务端已按名字排好（`default` 恒置顶），这里只在待保存期间覆盖成改动前的 id 序：
     * 改名会让那张 pack 立刻跳到新位置，下一次点击就落在别的 pack 上——与分组、行
     * 同一条规则。新建的 pack 不在改动前的序里，落到末尾，同档沿用服务端的名字序
     * （`Array.prototype.sort` 稳定）。
     */
    function packLabel(pack) {
      if (pack === null || pack === undefined) return ''
      return pack.builtin === true || pack.id === DEFAULT_PACK_ID ? '默认' : pack.name
    }

    /**
     * 分包页读的是**选中那张 pack 的原始记录**，不是工作区求值链。
     *
     * 两者不是一回事：服务端行上的 `itemWorkspace` / `rank` 按**工作区绑定的** pack
     * 算，而分包页让用户逐张编辑 pack——选中哪张由本地状态决定，服务端不知道。
     * 拿绑定 pack 的结论渲染分包页，结果是每张 pack 都显示成同一份值：默认 pack 里
     * 显式关掉的项显示成「开」，其余 pack 全部显示成「跟随」，排序也退化成按名字。
     *
     * 这里只做「读原始记录 + 算档位」，不碰求值链：链（`pack.items ?? pack.groups ??
     * default.items ?? default.groups ?? true`）仍由服务端算，行上的 `open` 就是它。
     */
    function packRankOf(explicit, isDefault, landing) {
      if (explicit === true) return 'explicit-on'
      if (explicit === false) return 'explicit-off'
      if (isDefault) return 'explicit-on'
      return landing ? 'follow-on' : 'follow-off'
    }

    function groupIdOf(row) {
      return row.groupId || null
    }

    function groupNameOf(groups, groupId) {
      for (const group of groups || []) {
        if (group.id === groupId) return group.name
      }
      return '未分组'
    }

    /**
     * `ui` 段。
     *
     * 服务端一定有 `ui`；旧面板靠 `policy` 投影兜底的那条分支随兼容层一起删掉了。
     */
    function compareCwd(left, right) {
      const order = left.localeCompare(right, 'zh', { numeric: true, sensitivity: 'base' })
      return order !== 0 ? order : left < right ? -1 : left > right ? 1 : 0
    }

    /**
     * 仍注册的工作区路径（归一化后）；`null` 表示拿不到权威来源。
     *
     * 权威来源是宿主的 `workspaces` 服务。删除工作区只删注册，目录与 Session 都留着
     * （上游 `dsh-api-workspace-controller` 的 `delete` 注释原文：Delete one
     * Workspace registration without deleting its directory or Sessions），所以会话列表
     * 里仍然带着它的 cwd。只看会话列表，工作区页就会把已删的工作区一直列着。
     *
     * 返回 `null` 表示拿不到权威来源，调用方据此退回「不过滤」：宿主没有这个服务、
     * 快照报错、或等不到首帧（见 WORKSPACE_SNAPSHOT_WAIT_MS）。报错不跟着等——
     * 那种情况不会再来一封「好了」，等满超时只会让面板白白卡住。
     */
    async function registeredWorkspacePaths(host) {
      const service = host && host.workspaces ? host.workspaces : workspacesServiceOf(host && host.ctx)
      const source = service && service.list ? service.list : null
      if (source === null) return null
      const immediate = workspaceSnapshotOf(source)
      if (!immediate.pending) return immediate.paths
      if (typeof source.subscribe !== 'function' || typeof setTimeout !== 'function') return null
      return await new Promise((resolve) => {
        let settled = false
        let unsubscribe = () => {}
        let timer = null
        const finish = (value) => {
          if (settled) return
          settled = true
          try {
            unsubscribe()
          } catch {
            // 退订失败不影响结论。
          }
          if (timer !== null) clearTimeout(timer)
          resolve(value)
        }
        timer = setTimeout(() => finish(null), WORKSPACE_SNAPSHOT_WAIT_MS)
        try {
          const off = source.subscribe(() => {
            const next = workspaceSnapshotOf(source)
            if (!next.pending) finish(next.paths)
          })
          if (typeof off === 'function') unsubscribe = off
        } catch {
          finish(null)
          return
        }
        // subscribe 可能同步把快照推到就绪；也可能在订阅前就已经到了。
        const after = workspaceSnapshotOf(source)
        if (!after.pending) finish(after.paths)
      })
    }

    /**
     * 一份快照的读法：`{ pending: true }` 表示还没到、值得等；
     * 否则 `{ pending: false, paths }`，`paths` 为 `null` 说明这个来源没法用。
     */
    function workspaceSnapshotOf(source) {
      let snapshot = null
      try {
        snapshot = typeof source.getSnapshot === 'function' ? source.getSnapshot() : null
      } catch {
        return { pending: false, paths: null }
      }
      if (!snapshot || snapshot.state === 'error') return { pending: false, paths: null }
      if (snapshot.state !== 'idle' || snapshot.phase !== 'ready') return { pending: true, paths: null }
      const paths = new Set()
      for (const item of Array.isArray(snapshot.items) ? snapshot.items : []) {
        const key = normalizeCwd(item && item.path)
        if (key !== null) paths.add(key)
      }
      return { pending: false, paths: paths }
    }

    /**
     * 已知工作区：从会话列表里取 cwd，排除子代理会话，只留仍注册的工作区，按路径去重排序。
     *
     * 不截断：工作区页要能管理全部绑定，第 31 个目录不能从管理页消失。同一目录的
     * 多种写法按 `updatedAt` 取最近更新的那条，展示序只由路径决定。取不到会话时
     * 返回空列表——面板仍能编辑 pack，只是工作区清单读不到，其它页照常。
     *
     * 「仍注册」这一步不能省：删掉一个工作区之后，它的 Session 仍在磁盘上，
     * 于是它的 cwd 每次都会作为一行冒出来（见 `registeredWorkspacePaths`）。
     * 绑定表里残留的键不进清单，见 ADR-0026。
     */
    async function listWorkspaceCwds(host) {
      const session = host && host.remote ? host.remote.session : null
      if (!session || typeof session.list !== 'function') return []
      let result
      try {
        result = await session.list({})
      } catch {
        return []
      }
      if (!result || result.ok !== true) return []
      const registered = await registeredWorkspacePaths(host)
      const items = result.value && Array.isArray(result.value.items) ? result.value.items : []
      const roots = items.filter(
        (item) => item && typeof item.cwd === 'string' && item.cwd !== '' && item.origin !== 'subagent',
      )
      roots.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      const cwds = []
      const seen = {}
      for (const item of roots) {
        const key = normalizeCwd(item.cwd)
        if (key === null || seen[key] === true) continue
        if (registered !== null && !registered.has(key)) continue
        seen[key] = true
        cwds.push(item.cwd)
      }
      return cwds.sort((a, b) => compareCwd(normalizeCwd(a), normalizeCwd(b)))
    }


/**

 * model 的协议层：读写接口、绑定读取、宿主接线、待保存键。

 *

 * 覆盖共享的 `panel-protocol.js`——model 管的不是「模型可见性」而是会话路由，

 * 路径、命令集与待保存键都不同（见 ADR-0017）。

 */



    /**
     * 写盘成功后通知外壳重读四域摘要的钩子；由本域 `applyPanel(ctx)` 注入。
     * dryRun 不改盘，也不通知。
     */
    let onWriteCommitted = null

    const PATHS = {
      read: '/api/model-pack/read',
      apply: '/api/model-pack/apply',
    }

    /**
     * 两条路由共用一套信封：{ ok: true, value } 或 { ok: false, error }。
     * HTTP 恒 200（见 src/routes.ts），所以判定只能看 ok 字段，不能看 response.ok。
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
      read: (cwd, sessionId) =>
        post(PATHS.read, {
          ...(cwd ? { cwd: cwd } : {}),
          ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId: sessionId } : {}),
        }),
      /**
       * `dryRun` 只把命令应用在内存里、返回同一份视图，不写盘——待保存改动靠它渲染。
       */
      apply: (cwd, commands, dryRun) => {
        const body = {}
        if (cwd) body.cwd = cwd
        body.commands = commands
        if (dryRun === true) body.dryRun = true
        return post(PATHS.apply, body).then((value) => {
          if (dryRun !== true) onWriteCommitted?.()
          return value
        })
      },
    }


    function bindingOf(data) {
      const id = data && data.state ? data.state.binding : null
      if (typeof id !== 'string' || id === '') return null
      // 绑到 default 与服务端求值同义（bind 命令会把它归一成删键）：按未绑定处理。
      return id === DEFAULT_PACK_ID ? null : id
    }



    function createHost(ctx) {
      // remote 在文件末尾的 inject 里声明了：想用某个服务必须声明它。从 inject 里
      // 去掉只会让面板静默变空（模型目录读不到 → 所有下拉为空），不是优雅降级。
      //
      // 取用仍要兜底：ctx.get 在服务不存在时**抛错**，不返回 undefined；少了这个 try，
      // 这一行会让整个 client 模块加载失败，进而把 web boot 判成 entry failed、
      // 桌面端起不来。
      let remote = null
      try {
        remote = (ctx && ctx.remote) || null
      } catch {
        remote = null
      }
      // 退一步再取一次：某些作用域只挂了子命名空间本身，没有外层 remote。
      // 两个命名空间各自探测：`ctx.get` 对取不到的服务会抛错，一个缺了不该连坐另一个。
      const pick = (name) => {
        try {
          return typeof ctx.get === 'function' ? ctx.get(name) : undefined
        } catch {
          return undefined
        }
      }
      if (remote === null || !remote.session || !remote.models) {
        const current = remote || {}
        const session = current.session || pick('remote.session')
        const models = current.models || pick('remote.models')
        if (session || models) {
          remote = {
            ...(session ? { session: session } : {}),
            ...(models ? { models: models } : {}),
          }
        }
      }
      const host = { ctx: ctx, remote: remote }
      host.catalog = createCatalog(host)
      return host
    }


    function pendingKey(command) {
      switch (command.op) {
        case 'packSession':
          return 'packSession:' + command.packId
        case 'packTier':
          return 'packTier:' + command.packId + ':' + command.tierId
        case 'putPack':
          return 'pack:' + command.packId
        case 'renamePack':
          return 'renamePack:' + command.packId
        case 'bind':
          // 与渲染处的查询键同源：服务端按归一化后的 cwd 落盘，渲染也按归一化后的
          // cwd 查。两边各写一遍时 Windows 上必然不等（`C:\x` vs `c:/x`），
          // 待保存标记永不出现。
          return bindKeyOf(command.cwd)
        default:
          // 新建、复制与提示词补丁没有可覆盖的目标：前两者每条都是独立一次决定，
          // 后者的每条只带自己那几个键（按单键去重会丢掉别的键）。
          return null
      }
    }

    /**
     * 待保存改动（见 ADR 0006）。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链（根术语表「生效视图」）。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     */
    /**
     * 待保存队列的纯部分：只有条目数组与键规则，不碰 React（见 ADR 0006）。
     *
     * `keyOf` 决定「同键后写覆盖」：键不为 null 时先删掉同键的旧条目再追加；新建与
     * 删除这类没有可覆盖目标的命令键为 null，每条都独立存在。
     *
     * 每次变更都换一个新数组：试算 effect 靠引用变化重跑。
     */


/**
 * 本包的面板业务面：三页的内容、chip 的内容、以及 `apply` 的装配。
 *
 * 组件与工具来自 `panel-base.js`；路径、传输、绑定读取与待保存键在 `client/protocol.js`。
 * 三个组件（Chevron / Picker / TextField）保留本包版本并加 `Model` 前缀——它们比基础层
 * 的多一层行为（开合旋转、禁用项、失焦提交），见 ADR-0017。
 */
    // ---------- 常量 ----------

    const TITLE = 'Model Pack'
    /** 外壳注册设置页分区时读它；组件本身留在本域闭包里。 */
    let __settingsView = null
    /** 外壳渲染合并弹层时把本域的 host 交出去（只有 model 的弹层用它）。 */
    let __chipHost = null
    const PANEL_ID = 'model-pack'

    /**
     * 默认 pack 的 id：`packs.json` 里真实存在的一项（见 src/pack.ts 的 DEFAULT_PACK_ID）。
     *
     * 它就是求值链的终点——工作区没绑定、或绑定悬空时落到这里。因此它在本面板里
     * 带「默认」徽章，没有改名与删除入口；但**内容可编辑**（分包页可以选它来改）。
     */
    /** 默认 pack 的固定显示名。服务端落盘时也归一到它，改名命令对它无效。 */
    const DEFAULT_PACK_NAME = '默认'

    /** 档 id 固定四个，顺序即难度顺序；显示名可改，缺省用这里。 */
    const TIER_IDS = ['tier1', 'tier2', 'tier3', 'tier4']
    // 与 src/pack.ts 的 TIER_DEFAULT_NAMES 逐字一致：出厂档名只有一套。
    /** 档的出厂显示名，与 src/pack.ts 的 TIER_DEFAULT_NAMES 逐字一致。 */
    const TIER_NAMES = {
      tier1: 'Scout',
      tier2: 'Quick',
      tier3: 'Deep',
      tier4: 'Heavy',
    }
    /** 提示词覆盖的键：编排段一个，档四个（与 src/pack.ts 的 PROMPT_KEYS 一致）。 */
    const PROMPT_DELEGATION_KEY = 'delegation'
    const PROMPT_TIER_FIELDS = ['label', 'text']
    /** 模型位 pack 名缓存最多读几个工作区：每个工作区要一次 read，不做无界扇出。 */
    /** 模型位标签缓存最多读几个目录。与其余三包的工作区页上限（30）不是一回事。 */
    const LABEL_CWD_LIMIT = 8

    /** 工作区页每页显示几条；绑定表本身不截断，翻页拿全量。 */
    const WORKSPACES_PAGE = 20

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

    const TABS = [
      { value: 'packs', label: '分包' },
      { value: 'workspace', label: '工作区' },
      { value: 'prompts', label: '提示词' },
    ]


    // ---------- 纯函数 ----------

    function isRecord(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    }

    /**
     * 名册：`data.state.packs.packs`，`Record<packId, Pack>`。
     *
     * 不用 `compatState` 塞进来的 `global` / `workspace` 两个旧字段——那是给旧面板
     * 过渡用的投影，语义与 pack 名册不是一回事（`global` 是已删除的一层）。
     */
    function packsOf(data) {
      const book = data && data.state && data.state.packs
      return book && isRecord(book.packs) ? book.packs : {}
    }

    /** 绑定表：`{ bindings: Record<cwd, packId> }`。目录清单由宿主的会话列表提供。 */
    function bindingsOf(data) {
      const bindings = data && data.state && data.state.bindings
      if (!isRecord(bindings)) return { bindings: {} }
      return { bindings: isRecord(bindings.bindings) ? bindings.bindings : {} }
    }

    /**
     * `ui.defaultTab`：缺省 model，与 `EMPTY_UI` 一致。
     *
     * 取值域校验放在这里：文件被手改成别的串时退回 model，而不是让 `Segmented`
     * 一个都不选中。
     */
    function defaultTabOf(data) {
      const ui = data && data.state && data.state.ui
      const value = ui && typeof ui.defaultTab === 'string' ? ui.defaultTab : ''
      return TABS.some((tab) => tab.value === value) ? value : 'packs'
    }

    /**
     * 当前 cwd 的原始绑定 id（可能悬空）。
     *
     * 与 `data.state.packId` 的区别：后者是**生效** id，悬空时已经回落成 `default`。
     */
    function packNameOf(data, id) {
      if (!id) return ''
      // default 的显示名固定：文件里可能是旧名（default / 出厂方案），界面统一成「默认」。
      if (id === DEFAULT_PACK_ID) return DEFAULT_PACK_NAME
      const pack = packsOf(data)[id]
      if (isRecord(pack) && typeof pack.name === 'string' && pack.name !== '') return pack.name
      return id + '（已删除）'
    }

    /**
     * 名册列表：`default` 排第一，其余按名字（`localeCompare(…, 'zh')`）排序。
     *
     * `default` 不参与名字序：它是求值链终点，不是一张普通 pack，混进名字序里用户
     * 找「基线」得先扫一遍列表。重名按 id 兜底——`parsePacks` 在 name 缺失时用 id
     * 代替，手改文件可能造出重名，没有兜底就不是全序。
     *
     * `frozenOrder` 是改动前那份视图的 id 序：待保存期间按它排，名册就不会因为刚落下的
     * 一条命令而重排。凭「改动前的排序键」而不是数组下标——新建的 pack 会插进数组，
     * 下标一挪就重排，而 id 是不变的键。
     *
     * `isDefault` 只标 `default` 那一张——它是求值链终点，不是「当前生效的那张」。
     * 服务端保证 `default` 一定存在（`parsePacks` 会补），这里不做兜底造行：
     * 真缺了就该显示成缺了，而不是画一个磁盘上不存在的 pack。
     */
    /**
     * 冻结排序：改动前那份视图的 id 序 → rank 表。
     *
     * 用 id 而不是数组下标：新建的 pack 会插进数组，下标一挪就重排。表里没有的（新建）
     * 落到 rank.size，同档按 id 比。空表表示「不冻结」，调用方按自己的缺省序排。
     */
    function frozenRank(ids) {
      const rank = new Map()
      if (!Array.isArray(ids)) return rank
      ids.forEach((id, index) => rank.set(id, index))
      return rank
    }
    function packListOf(data, frozenOrder) {
      const packs = packsOf(data)
      const ids = Object.keys(packs)
      const rank = frozenRank(frozenOrder)
      const nameOf = (id) => packNameOf(data, id)
      /** 名字序，重名按 id 兜底：没有兜底就不是全序。 */
      const byName = (a, b) => {
        const order = nameOf(a).localeCompare(nameOf(b), 'zh')
        return order !== 0 ? order : String(a).localeCompare(String(b))
      }
      if (rank.size === 0) {
        ids.sort((a, b) => {
          if (a === b) return 0
          if (a === DEFAULT_PACK_ID) return -1
          if (b === DEFAULT_PACK_ID) return 1
          return byName(a, b)
        })
      } else {
        ids.sort((a, b) => {
          const left = rank.has(a) ? rank.get(a) : rank.size
          const right = rank.has(b) ? rank.get(b) : rank.size
          return left === right ? byName(a, b) : left - right
        })
      }
      const at = ids.indexOf(DEFAULT_PACK_ID)
      if (at > 0) {
        ids.splice(at, 1)
        ids.unshift(DEFAULT_PACK_ID)
      }
      return ids.map((id) => {
        const value = packs[id]
        const fallback = isRecord(value) && typeof value.name === 'string' && value.name !== '' ? value.name : id
        return {
          id: id,
          name: id === DEFAULT_PACK_ID ? DEFAULT_PACK_NAME : fallback,
          pack: isRecord(value) ? value : { name: id, tiers: {} },
          isDefault: id === DEFAULT_PACK_ID,
        }
      })
    }

    /**
     * 一条路由的文本：`provider + separator + model + effort`。
     *
     * 两处调用点只有 `separator` 与 `effortFallback` 不同：设置页用 `a/b · 模型默认`
     * 明示「没指定强度」，摘要弹层用更窄的 `a / b`，缺省就不写。
     */
    function routeTextOf(route, separator, effortFallback) {
      if (!isRecord(route)) return '（未配置）'
      const effort =
        typeof route.reasoningEffort === 'string' && route.reasoningEffort !== ''
          ? ' · ' + route.reasoningEffort
          : effortFallback
      return String(route.provider || '?') + separator + String(route.model || '?') + effort
    }

    /** 配了几档。缺省的档不暴露给模型，所以这里只数有首选的档。 */
    function tierCount(pack) {
      if (!isRecord(pack) || !isRecord(pack.tiers)) return 0
      let count = 0
      for (const tierId of TIER_IDS) {
        const tier = pack.tiers[tierId]
        if (isRecord(tier) && isRecord(tier.primary)) count += 1
      }
      return count
    }

    /** 从目录取模型条目；目录可能还没加载完，全部按「找不到」处理。 */
    function findModel(catalog, provider, model) {
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      for (const group of groups) {
        if (group.id !== provider) continue
        for (const entry of group.models || []) if (entry.id === model) return entry
        return null
      }
      return null
    }

    /**
     * 目录是否已经给出权威答案。
     *
     * 只有 `ready` 时「目录里找不到」才等于「这条路由不可用」。`idle` / `loading` /
     * `error` / `unavailable` 时目录本身不完整，任何 miss 都不能当结论——否则目录还没
     * 回来就把每条已填路由都标红，用户会以为磁盘上的配置坏了。
     */
    function catalogSettled(catalog) {
      return Boolean(catalog) && catalog.phase === 'ready'
    }

    /**
     * 这个 provider 的目录这次没读到。
     *
     * 宿主把读失败的 provider 从 `groups` 里摘掉、单独列进 `failures`（见官方
     * `buildModelCatalog`）。此时它下面的路由是「未知」，不是「不在目录」。
     */
    function providerUnsettled(catalog, provider) {
      const failures = catalog && Array.isArray(catalog.failures) ? catalog.failures : []
      return failures.some((failure) => failure && failure.id === provider)
    }

    /**
     * 全部「已保存、但当前目录里查不到」的路由。
     *
     * 只在目录就绪时成立（见 `catalogSettled`）。返回扁平清单：顶部汇总与名册行角标
     * 共用这一份数据，分组留给渲染层。
     */
    function missingRoutesOf(data, catalog) {
      if (!catalogSettled(catalog)) return []
      const out = []
      const missing = (route) => {
        if (!isRecord(route)) return false
        const provider = route.provider
        const model = route.model
        if (typeof provider !== 'string' || provider === '') return false
        if (typeof model !== 'string' || model === '') return false
        if (providerUnsettled(catalog, provider)) return false
        return findModel(catalog, provider, model) === null
      }
      const add = (packId, packName, where, route) => {
        out.push({
          packId: packId,
          packName: packName,
          where: where,
          route: String(route.provider) + '/' + String(route.model),
        })
      }
      for (const entry of packListOf(data)) {
        const pack = entry.pack
        if (isRecord(pack.session) && missing(pack.session)) add(entry.id, entry.name, '会话路由', pack.session)
        const tiers = isRecord(pack.tiers) ? pack.tiers : {}
        for (const tierId of TIER_IDS) {
          const tier = tiers[tierId]
          if (!isRecord(tier)) continue
          const label =
            tierId + ' ' + (typeof tier.name === 'string' && tier.name !== '' ? tier.name : TIER_NAMES[tierId])
          if (missing(tier.primary)) add(entry.id, entry.name, label, tier.primary)
          const fallbacks = Array.isArray(tier.fallbacks) ? tier.fallbacks : []
          fallbacks.forEach((route, index) => {
            if (missing(route)) add(entry.id, entry.name, label + ' · 备选 ' + String(index + 1), route)
          })
        }
      }
      return out
    }

    /** 目录里的第一条可用路由。新档位与「指定会话路由」都从它起步。 */
    function firstRoute(catalog) {
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      for (const group of groups) {
        for (const entry of group.models || []) return { provider: group.id, model: entry.id }
      }
      return { provider: '', model: '' }
    }

    /** 该模型的默认强度；没有 defaultEffort 时取公布的第一档。 */
    function pickEffort(catalog, provider, model) {
      const entry = findModel(catalog, provider, model)
      const reasoning = entry && entry.reasoning
      if (!reasoning) return undefined
      if (typeof reasoning.defaultEffort === 'string' && reasoning.defaultEffort !== '') return reasoning.defaultEffort
      const efforts = Array.isArray(reasoning.efforts) ? reasoning.efforts : []
      return efforts.length > 0 ? efforts[0].id : undefined
    }

    /** 删键式的路由拷贝：只在真的需要时才带上 reasoningEffort。 */
    function routeWithoutEffort(route) {
      return { provider: route.provider, model: route.model }
    }

    function normalizeRoute(route) {
      const out = { provider: String(route && route.provider ? route.provider : '').trim(), model: String(route && route.model ? route.model : '').trim() }
      if (isRecord(route) && typeof route.reasoningEffort === 'string' && route.reasoningEffort !== '') out.reasoningEffort = route.reasoningEffort
      return out
    }

    /** 一档的落盘形状；没有首选路由返回 null（= 这一档不存在）。 */
    function normalizeTier(tier, tierId) {
      if (!isRecord(tier) || !isRecord(tier.primary)) return null
      return {
        name: String(tier.name || '').trim() || TIER_NAMES[tierId],
        primary: normalizeRoute(tier.primary),
        fallbacks: Array.isArray(tier.fallbacks) ? tier.fallbacks.filter(isRecord).map(normalizeRoute) : [],
      }
    }

    /** 编辑值到落盘形状：只保留协议里的键，空串的 effort 直接丢掉（等于跟随）。 */
    function normalizePack(pack) {
      const out = { name: String(pack && pack.name ? pack.name : '').trim(), tiers: {} }
      if (isRecord(pack) && isRecord(pack.session)) out.session = normalizeRoute(pack.session)
      const tiers = pack && isRecord(pack.tiers) ? pack.tiers : {}
      for (const tierId of TIER_IDS) {
        const tier = normalizeTier(tiers[tierId], tierId)
        if (tier !== null) out.tiers[tierId] = tier
      }
      return out
    }

    /**
     * 编辑值 → 命令：只发改过的那几处。
     *
     * 优先细粒度（`renamePack` / `packSession` / `packTier`），不整张 `putPack`：
     * 整张写会把别人在这期间的改动一起写回。只有原 pack 读不到时才退回 `putPack`。
     *
     * `default` 的名字由服务端固定（`putPack` 也会强制改回出厂名），所以对它不发改名。
     */
    function packCommands(packId, original, next) {
      const after = normalizePack(next)
      if (!isRecord(original)) return [{ op: 'putPack', packId: packId, pack: after }]

      const commands = []
      if (packId !== DEFAULT_PACK_ID && after.name !== String(original.name || '')) {
        commands.push({ op: 'renamePack', packId: packId, name: after.name })
      }

      const beforeSession = isRecord(original.session) ? normalizeRoute(original.session) : null
      const afterSession = isRecord(after.session) ? after.session : null
      if (JSON.stringify(beforeSession) !== JSON.stringify(afterSession)) {
        commands.push({ op: 'packSession', packId: packId, session: afterSession })
      }

      const beforeTiers = isRecord(original.tiers) ? original.tiers : {}
      for (const tierId of TIER_IDS) {
        const before = normalizeTier(beforeTiers[tierId], tierId)
        const afterTier = isRecord(after.tiers[tierId]) ? after.tiers[tierId] : null
        if (JSON.stringify(before) !== JSON.stringify(afterTier)) {
          commands.push({ op: 'packTier', packId: packId, tierId: tierId, tier: afterTier })
        }
      }
      return commands
    }

    function validateRoute(route, label) {
      const problems = []
      if (!isRecord(route)) return [label + '不是对象']
      if (String(route.provider || '').trim() === '') problems.push(label + '缺少 provider')
      if (String(route.model || '').trim() === '') problems.push(label + '缺少 model')
      if (route.reasoningEffort !== undefined && (typeof route.reasoningEffort !== 'string' || route.reasoningEffort.trim() === '')) {
        problems.push(label + '的思考等级是空串（要跟随模型默认请删掉这条键）')
      }
      return problems
    }

    /** 保存前的本地校验：名称非空、每条路由完整。后端只校验形状，语义靠这里挡。 */
    function validatePack(pack) {
      if (!isRecord(pack)) return ['pack 内容不是对象']
      const problems = []
      if (String(pack.name || '').trim() === '') problems.push('pack 名称不能为空')
      if (pack.session !== undefined) problems.push.apply(problems, validateRoute(pack.session, '会话路由'))
      const tiers = isRecord(pack.tiers) ? pack.tiers : {}
      for (const tierId of TIER_IDS) {
        const tier = tiers[tierId]
        if (tier === undefined) continue
        if (!isRecord(tier) || !isRecord(tier.primary)) {
          problems.push(TIER_NAMES[tierId] + '（' + tierId + '）没有首选路由')
          continue
        }
        problems.push.apply(problems, validateRoute(tier.primary, TIER_NAMES[tierId] + '首选'))
        const fallbacks = Array.isArray(tier.fallbacks) ? tier.fallbacks : []
        fallbacks.forEach((route, index) => {
          problems.push.apply(problems, validateRoute(route, TIER_NAMES[tierId] + '备选 ' + String(index + 1)))
        })
      }
      return problems
    }

    // ---------- 摘要弹层的差异 ----------

    /** `provider/model`，不看思考等级：强度单独比，两者常常只差一个。 */
    function routeCoreOf(route) {
      if (!isRecord(route)) return ''
      return String(route.provider || '') + '/' + String(route.model || '')
    }

    function effortOf(route) {
      if (!isRecord(route)) return ''
      return typeof route.reasoningEffort === 'string' ? route.reasoningEffort : ''
    }

    /**
     * 会话路由的差异。
     *
     * 只报「与默认不同」的那一面：两边都没配、或配得一样，都不算改动。
     * 默认那一层是内置时它根本没有 session 键，显式配一条就是改动。
     */
    function sessionDelta(pack, base) {
      const own = isRecord(pack) ? pack.session : undefined
      const fallback = isRecord(base) ? base.session : undefined
      const hasOwn = isRecord(own)
      const hasBase = isRecord(fallback)
      if (!hasOwn && !hasBase) return null
      if (hasOwn && !hasBase) return { text: '会话：' + routeTextOf(own, '/', '') }
      if (!hasOwn && hasBase) return { text: '会话：跟随系统默认' }
      if (routeCoreOf(own) === routeCoreOf(fallback) && effortOf(own) === effortOf(fallback)) return null
      return { text: '会话：' + routeTextOf(own, '/', '') }
    }

    /**
     * 一档的差异：`tier2：思考等级 high`。
     *
     * 首选路由、思考等级、备选、显示名各比一次，最后拼成一行——一档一行，
     * 拆成四条会让「这一档改了什么」反而看不出来。
     */
    function tierDelta(tierId, own, base) {
      const hasOwn = isRecord(own) && isRecord(own.primary)
      const hasBase = isRecord(base) && isRecord(base.primary)
      if (!hasOwn && !hasBase) return null
      if (hasOwn && !hasBase) return { text: tierId + '：已配置 ' + routeTextOf(own.primary, '/', '') }
      if (!hasOwn && hasBase) return { text: tierId + '：已停用' }
      const parts = []
      if (routeCoreOf(own.primary) !== routeCoreOf(base.primary)) {
        parts.push('首选 ' + routeTextOf(own.primary, '/', ''))
      } else if (effortOf(own.primary) !== effortOf(base.primary)) {
        parts.push('思考等级 ' + (effortOf(own.primary) === '' ? '模型默认' : effortOf(own.primary)))
      }
      const ownFallbacks = Array.isArray(own.fallbacks) ? own.fallbacks : []
      const baseFallbacks = Array.isArray(base.fallbacks) ? base.fallbacks : []
      if (JSON.stringify(ownFallbacks) !== JSON.stringify(baseFallbacks)) {
        parts.push(ownFallbacks.length === 0 ? '无备选' : '备选 ' + String(ownFallbacks.length) + ' 条')
      }
      if (String(own.name || '') !== String(base.name || '')) parts.push('名称 ' + String(own.name || ''))
      if (parts.length === 0) return null
      return { text: tierId + '：' + parts.join(' · ') }
    }

    /**
     * 这张 pack 相对默认 pack 的差异：会话路由一条，四档逐个。
     *
     * 与其余三包同构：只列「与 default 取值不同」的部分，没有键就是没改动。
     * `default` 自己与自己比没有差异，调用点会先排除它。
     */
    function diffOf(data, packId) {
      const packs = packsOf(data)
      const pack = packs[packId]
      const base = packs[DEFAULT_PACK_ID]
      const rows = []
      const session = sessionDelta(pack, base)
      if (session !== null) rows.push({ key: 'session', text: session.text })
      const ownTiers = isRecord(pack) && isRecord(pack.tiers) ? pack.tiers : {}
      const baseTiers = isRecord(base) && isRecord(base.tiers) ? base.tiers : {}
      for (const tierId of TIER_IDS) {
        const delta = tierDelta(tierId, ownTiers[tierId], baseTiers[tierId])
        if (delta !== null) rows.push({ key: tierId, text: delta.text })
      }
      return rows
    }

    // ---------- 提示词覆盖（spec §6.3.1） ----------

    /**
     * 生效值的统一视图：`{ delegation, tiers }`，缺字段一律补空串。
     *
     * 三份数据里只有 effective 参与渲染；builtin 与 overrides 只用来判断
     * 「这个键有没有被覆盖」——只比 effective 与 builtin，在用户恰好抄了内置时分不出来。
     */
    function promptTextOf(prompts) {
      const effective = isRecord(prompts) && isRecord(prompts.effective) ? prompts.effective : {}
      return {
        delegation: typeof effective.delegation === 'string' ? effective.delegation : '',
        tiers: tiersOf(effective),
      }
    }

    /**
     * 生效值里的档集合；没有就返回空对象。
     *
     * 多处解构都写同一句 `isRecord(x.tiers) ? x.tiers : {}`，漏一处就会拿到 undefined
     * 再去取键。收成一句，新增字段时也不用逐个改。
     */
    function tiersOf(value) {
      return isRecord(value) && isRecord(value.tiers) ? value.tiers : {}
    }

    /** 一档的生效值。缺 label / text 时补空串，输入框不会变成非受控组件。 */
    function promptTierBase(text, tierId) {
      const tier = isRecord(text) && isRecord(text.tiers) ? text.tiers[tierId] : null
      return {
        label: isRecord(tier) && typeof tier.label === 'string' ? tier.label : '',
        text: isRecord(tier) && typeof tier.text === 'string' ? tier.text : '',
      }
    }

    /**
     * 覆盖了哪些键：编排段一个，档四个（整档算一个键——resetPrompts 的粒度就是档）。
     *
     * 判据与后端一致：非空字符串才算写过。空串在解析时已被当成没写，
     * 这里再判一次是因为面板可能拿到别的客户端写下的文件。
     */
    function promptOverrideKeys(overrides) {
      const keys = []
      if (!isRecord(overrides)) return keys
      if (typeof overrides.delegation === 'string' && overrides.delegation.trim() !== '') keys.push(PROMPT_DELEGATION_KEY)
      const tiers = tiersOf(overrides)
      for (const tierId of TIER_IDS) {
        const tier = tiers[tierId]
        if (!isRecord(tier)) continue
        const hit = PROMPT_TIER_FIELDS.some((field) => typeof tier[field] === 'string' && tier[field].trim() !== '')
        if (hit) keys.push(tierId)
      }
      return keys
    }

    /** 提示词补丁类命令：一条只带自己那几个键，按绝对状态写入。 */
    function promptDelegationCommand(value) {
      return { op: 'putPrompts', delegation: value }
    }

    function promptTierCommand(tierId, field, value) {
      const patch = {}
      patch[field] = value
      const tiers = {}
      tiers[tierId] = patch
      return { op: 'putPrompts', tiers: tiers }
    }

    /** 「恢复内置」按档整键重置（后端 resetPrompts 的粒度就是档）。 */
    function promptResetCommand(key) {
      return { op: 'resetPrompts', keys: [key] }
    }

    /**
     * 空白字段拦在入队之前。
     *
     * 后端的 readPromptField 会拒空串与纯空白；语义上空串又等于「跟随内置」，
     * 而跟随内置有自己的入口（恢复内置）。就地拦下，报错比让后端回一句
     * 「不能为空串」更接近用户此刻想做的事。
     */
    function isBlankPrompt(value) {
      return typeof value !== 'string' || value.trim() === ''
    }

    /** 形如 `a/b` 的串的样本（spec §6.3.1 第 2 条）。不是校验，只用来提醒。 */
    const ROUTE_LIKE = /[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*/

    /**
     * 取段内第一处像 provider/model 的串。
     *
     * 插件里没有权威的 provider 名单，所以只提示不拦截：路径写法（docs/agents）
     * 也会命中，提示措辞必须容得下这种误报。
     */
    function routeLikeIn(text) {
      if (typeof text !== 'string') return ''
      const hit = text.match(ROUTE_LIKE)
      return hit ? hit[0] : ''
    }

    // ---------- 模型目录 ----------

    /**
     * 目录是宿主状态，不归面板管：一个实例、一份快照、一次加载。
     *
     * 只在 apply 里 start（发请求、订阅事件），组件只订阅快照。
     * 这样刷新页面时不会出现「每个渲染各发一次模型目录请求」。
     */
    function createCatalog(host) {
      let snapshot = { phase: 'idle', groups: [], error: null, failures: [] }
      const listeners = new Set()

      const emit = () => {
        for (const listener of listeners) listener()
      }
      /**
       * `failures` 是「某个 provider 的目录没读到」。
       *
       * 宿主把读失败的 provider 从 `groups` 里摘出去、单独列进 `failures`（见官方
       * `buildModelCatalog`）。不记这一份的话，那些 provider 下的路由会被当成
       * 「目录里查不到」——正是要避免的误标。
       */
      const set = (phase, groups, error, failures) => {
        snapshot = {
          phase: phase,
          groups: groups || [],
          error: error || null,
          failures: Array.isArray(failures) ? failures : [],
        }
        emit()
      }
      const read = () => snapshot
      const subscribe = (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }

      // 请求序号：llm/adapters-updated 与 connection/reset 可能连发，
      // 慢的先发后到会把新目录覆盖成旧的，用户选到已下线的模型。
      let loadSeq = 0

      const load = () => {
        // 0.2.3-alpha.3 起模型目录从 `remote.session.modelCatalog` 移到
        // `remote.models.catalog`（namespace `models`，见升级指南 models-remote）。
        const models = host.remote && host.remote.models
        if (!models || typeof models.catalog !== 'function') {
          set('unavailable', [], '宿主没有提供模型目录（remote.models.catalog 不存在），模型下拉为空', [])
          return
        }
        const id = ++loadSeq
        set('loading', snapshot.groups, null, snapshot.failures)
        let pending
        try {
          pending = models.catalog()
        } catch (error) {
          if (id !== loadSeq) return
          set('error', [], '读取模型目录失败：' + String(error), [])
          return
        }
        Promise.resolve(pending).then(
          (response) => {
            if (id !== loadSeq) return
            if (!response || response.ok !== true) {
              const message = response && response.error && response.error.message ? response.error.message : '未知原因'
              set('error', [], '读取模型目录失败：' + message, [])
              return
            }
            const value = response.value || {}
            set('ready', Array.isArray(value.groups) ? value.groups : [], null, value.failures)
          },
          (failure) => {
            if (id !== loadSeq) return
            set('error', [], '读取模型目录失败：' + String(failure && failure.message ? failure.message : failure), [])
          },
        )
      }

      return { read: read, subscribe: subscribe, load: load }
    }


    // ---------- 数据 ----------


    /**
     * 当前会话的工作区路径：只喂 chip 与弹层，不用于工作区清单。
     *
     * 不过滤注册表：当前会话可能就在一个已从注册表删掉的目录里，用户可能正想把它
     * 绑回去（ADR-0026）。按 `sessionId` 找根会话，找不到才退回最近更新的根会话。
     */
    async function currentWorkspaceCwd(host, sessionId) {
      const session = host && host.remote ? host.remote.session : null
      if (!session || typeof session.list !== 'function') return null
      let result
      try {
        result = await session.list({})
      } catch {
        return null
      }
      if (!result || result.ok !== true) return null
      const items = result.value && Array.isArray(result.value.items) ? result.value.items : []
      const roots = items.filter((item) => item && typeof item.cwd === 'string' && item.cwd !== '' && item.origin !== 'subagent')
      if (typeof sessionId === 'string' && sessionId !== '') {
        for (const item of roots) {
          const id = item.sessionId ?? item.id ?? (item.session && item.session.id)
          if (id === sessionId) return item.cwd
        }
      }
      let latest = null
      for (const item of roots) {
        if (latest === null || (Number(item.updatedAt) || 0) > (Number(latest.updatedAt) || 0)) latest = item
      }
      return latest === null ? null : latest.cwd
    }

    /**
     * 读面板数据：一次 read 就够。
     *
     * 设置页是全局视图：read 不带 cwd，不按任何目录求值。绑定表
     * （`state.bindings`）本来也与 cwd 无关——它读的是同一份 workspaces.json，
     * 一次 read 就带回全部工作区的绑定。
     */
    async function loadPanel(host) {
      // 工作区清单只来自共享层（会话 cwd ∩ 仍注册的工作区路径），不并入绑定表的键。
      const cwds = await listWorkspaceCwds(host)
      const data = await api.read(null)
      return { data: data, cwds: cwds }
    }

    /**
     * 面板视图 + 一批即时写命令。
     *
     * 改动不再一律「点一下即落盘」：路由、档位、提示词、绑定、新建与改名都进待保存队列
     * （见 ADR 0006）。还走这里的只剩当场就该生效的几类——删除 pack、`defaultTab`。
     */
    function useSchemeView(host) {
      const [state, setState] = useState({
        phase: 'loading',
        data: null,
        cwds: [],
        error: null,
      })
      const [tick, setTick] = useState(0)
      const reload = useCallback(() => setTick((value) => value + 1), [])

      useEffect(() => {
        let alive = true
        setState((prev) => ({ ...prev, phase: prev.data ? prev.phase : 'loading', error: null }))
        ;(async () => {
          try {
            const loaded = await loadPanel(host)
            if (!alive) return
            setState({ phase: 'ready', data: loaded.data, cwds: loaded.cwds, error: null })
          } catch (failure) {
            if (!alive) return
            setState((prev) => ({ ...prev, phase: 'error', error: String(failure && failure.message ? failure.message : failure) }))
          }
        })()
        return () => {
          alive = false
        }
      }, [host, tick])

      /**
       * 立即写一批命令，成功就用返回的新状态替换当前快照。
       *
       * 返回新状态而不是再 read 一次：`apply` 的响应就是落盘后重读的完整视图，
       * 多一次 read 既慢又可能读到别人刚写的中间态。调用方拿它反查新建的 pack id。
       *
       * 设置页是全局视图：不带 cwd。命令自带 cwd（bind），回读的
       * `state.binding` 是哪条不参与渲染。
       */
      const run = useCallback(
        async (commands) => {
          try {
            const data = await api.apply(null, commands)
            setState((prev) => ({ ...prev, phase: 'ready', data: data, error: null }))
            // 绑定与名册改动要把 chip 和模型位标签一起更新：两处都在会话页，与设置页
            // 之间没有通道，只能在这里主动重读。模型位那条缓存不失效的话，用户改完
            // 绑定回到 composer 看到的还是旧 pack 名，只能整页刷新。
            if (
              commands.some(
                (command) =>
                  command.op === 'bind' ||
                  command.op === 'deletePack' ||
                  command.op === 'renamePack' ||
                  command.op === 'putPack' ||
                  command.op === 'createPack' ||
                  command.op === 'duplicatePack',
              )
            ) {
              refreshChipName(host, env.sessionId)
              void labelRefresh(host)
            }
            return data
          } catch (failure) {
            setState((prev) => ({ ...prev, error: String(failure && failure.message ? failure.message : failure) }))
            return null
          }
        },
        [host],
      )

      /**
       * 采纳一份新快照。
       *
       * 待保存队列提交后拿到的就是落盘后的整车视图，直接替换当前快照，不再 read 一次：
       * 多一次 read 既慢，又可能读到别人刚写进去的中间态。绑定与名册的改动要把 chip 与
       * 模型位标签一起更新——两处都在会话页，与设置页之间没有通道，只能在这里主动重读。
       */
      const accept = useCallback(
        (data) => {
          setState((prev) => ({ ...prev, phase: 'ready', data: data, error: null }))
          refreshChipName(host, env.sessionId)
          void labelRefresh(host)
        },
        [host],
      )

      return { state: state, reload: reload, run: run, accept: accept }
    }

    function useCatalog(catalog) {
      const [snapshot, setSnapshot] = useState(catalog.read())
      useEffect(() => {
        setSnapshot(catalog.read())
        return catalog.subscribe(() => setSnapshot(catalog.read()))
      }, [catalog])
      return snapshot
    }


    // ---------- 基础组件 ----------

    /**
     * 极小的可观测量。
     *
     * chip 在会话页、设置页在设置弹层里，两者在 React 上没有父子关系；绑定改了要让
     * chip 上的名字跟着变，只能靠一个可订阅的值。一个 set/subscribe 就够，不引状态库。
     */

    function ModelChevron(props) {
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
     * `options` 是 `[{ value, label }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */

    function ModelPicker(props) {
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
            // 只降触发器：菜单挂在这个按钮的兄弟节点上，不能跟着一起半透明。
            style: props.dim === true ? { ...S.pickerTrigger, opacity: 0.6 } : S.pickerTrigger,
            title: props.title || label,
            'aria-haspopup': 'listbox',
            'aria-expanded': open,
            disabled: props.disabled === true,
            onClick: (event) => {
              event.stopPropagation()
              setOpen(!open)
            },
          },
          h('span', { style: S.pickerLabel }, label),
          h(ModelChevron, { open: open }),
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
                    style: S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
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


    function Tag(props) {
      const face = props || {}
      return h('span', { style: face.danger ? S.badgeWarn : S.badge, title: face.title }, face.children)
    }

    /**
     * 面板按钮。颜色全部在 `PANEL_CSS` 里，这里只给尺寸与语义。
     *
     * 尺寸抄官方设置页的行内操作按钮（28px 高、左右 10px、12px 字、radius-sm），
     * 比原来的裸文字热区大一倍以上——裸文字只有字号那么高，指针要精确压住才点得中。
     */

    function ModelTextField(props) {
      const [buffer, setBuffer] = useState(null)
      const cancelled = useRef(false)
      const value = buffer === null ? String(props.value === undefined ? '' : props.value) : buffer
      const commit = () => {
        const next = cancelled.current ? null : buffer
        cancelled.current = false
        setBuffer(null)
        if (next === null) return
        if (next === String(props.value === undefined ? '' : props.value)) return
        props.onCommit(next)
      }
      const shared = {
        value: value,
        disabled: props.disabled === true,
        placeholder: props.placeholder,
        title: props.title,
        style: props.style,
        autoFocus: props.autoFocus === true,
        onFocus: props.onFocus,
        onClick: (event) => event.stopPropagation(),
        onChange: (event) => setBuffer(event.target.value),
        onBlur: commit,
        onKeyDown: (event) => {
          // 宿主的设置弹层把 Esc 当「关闭面板」，这里必须拦住冒泡。
          if (event.key === 'Escape') {
            event.stopPropagation()
            cancelled.current = true
            setBuffer(null)
            if (props.onCancel) props.onCancel()
            return
          }
          if (event.key === 'Enter' && props.multiline !== true) {
            event.preventDefault()
            event.currentTarget.blur()
          }
        },
      }
      if (props.multiline === true) return h('textarea', { ...shared, rows: props.rows })
      return h('input', shared)
    }

    /** 每条命令命中哪一格状态。同键后写覆盖，队列里永远只有最后一次取值。 */

    // ---------- 不可用路由汇总 ----------

    /**
     * 顶部汇总：所有「已保存、但目录里查不到」的路由。
     *
     * 行内红标只有展开那一张 pack 才看得见，名册折叠时用户不知道坏在哪张。与残留键的
     * 提示同形：一条黄条 + 折叠明细，默认只给条数。
     *
     * 目录没就绪时整条不渲染：`missingRoutesOf` 已经返回空，这里再挡一次，免得把
     * 「还没读到」渲染成「有 N 条坏了」。
     */
    function MissingRoutes(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (!props.settled || entries.length === 0) return null
      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)
      return h(
        'div',
        { style: { ...S.probeWarn, marginTop: '8px' } },
        h('div', null, entries.length + ' 条路由不在模型目录里。保存后仍会写入，执行时按「当前不可用」处理：'),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry, index) =>
            h(
              'div',
              {
                key: String(index) + ':' + entry.packId + ':' + entry.where,
                style: { display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, entry.packName),
              h('span', { style: { ...S.hint, flex: '0 0 auto' } }, entry.where),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.route,
              ),
            ),
          ),
        ),
        collapsed
          ? h(
              'div',
              { style: { marginTop: '6px' } },
              h(
                Button,
                { variant: 'quiet', onClick: () => setOpen(!open) },
                open ? '收起' : '展开全部 ' + entries.length + ' 条',
              ),
            )
          : null,
      )
    }

    // ---------- 路由编辑 ----------

    /**
     * 一条路由：provider / model / 思考等级三个下拉。
     *
     * 思考等级有两条互斥的路径，且**都不是下拉里的空选项**：
     *   - 键存在 → 下拉只列该模型公布的强度，旁边是「跟随模型默认」按钮（点它删键）；
     *   - 键不存在 → 不渲染下拉，显示「跟随模型默认」文本 + 「指定强度」按钮。
     * 换 provider/model 时顺手清掉新模型不支持的强度：留着必然是一条无效路由。
     */
    function RouteFields(props) {
      const value = props.value || { provider: '', model: '' }
      const catalog = props.catalog || { groups: [] }
      const disabled = props.disabled === true
      const onChange = props.onChange
      const groups = Array.isArray(catalog.groups) ? catalog.groups : []
      const group = groups.find((candidate) => candidate.id === value.provider)
      const models = group && Array.isArray(group.models) ? group.models : []
      const entry = models.find((candidate) => candidate.id === value.model)
      // 只有「填了但目录里没有」才标灰。空路由是新建中的正常状态，
      // 一进来就标红「当前不可用」会让用户以为磁盘上已经有一条坏配置。
      //
      // 目录没就绪时同样不判：那时 groups 是空的，每条已填路由都会 miss。区分见
      // `catalogSettled`——「还没读到」不是「不可用」。
      const filled = value.provider !== '' && value.model !== ''
      const known = filled && Boolean(group && entry)
      const settled = catalogSettled(catalog)
      const missing = filled && settled && !known && !providerUnsettled(catalog, value.provider)
      const efforts = entry && entry.reasoning && Array.isArray(entry.reasoning.efforts) ? entry.reasoning.efforts : []
      const effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''

      // 目录里找不到的取值仍要出现在菜单里，否则下拉会显示成空——那会被误读成「没配」。
      //
      // provider 与 model 合成一个下拉：它们是同一条路由的两半，分成两个下拉时
      // 用户要先选 provider 才能看到 model，而实际选择时想的是「哪个模型」。
      // 分隔符用 \u0000：provider 与 model 的 id 里都不会出现它。
      const SEP = '\u0000'
      const routeOptions = []
      for (const candidate of groups) {
        const list = Array.isArray(candidate.models) ? candidate.models : []
        for (const model of list) {
          routeOptions.push({
            value: candidate.id + SEP + model.id,
            label: (candidate.name || candidate.id) + ' · ' + (model.name || model.id),
          })
        }
      }
      const currentKey = value.provider !== '' && value.model !== '' ? value.provider + SEP + value.model : ''
      if (currentKey !== '' && !known) {
        routeOptions.unshift({
          value: currentKey,
          label: value.provider + ' · ' + value.model + (settled ? '（不在目录中）' : '（目录未就绪）'),
        })
      }

      const chooseRoute = (key) => {
        const at = key.indexOf(SEP)
        if (at < 0) return
        const provider = key.slice(0, at)
        const model = key.slice(at + 1)
        const nextGroup = groups.find((candidate) => candidate.id === provider)
        const nextModels = nextGroup && Array.isArray(nextGroup.models) ? nextGroup.models : []
        const nextEntry = nextModels.find((candidate) => candidate.id === model)
        const nextEfforts =
          nextEntry && nextEntry.reasoning && Array.isArray(nextEntry.reasoning.efforts)
            ? nextEntry.reasoning.efforts.map((item) => item.id)
            : []
        // 换模型时思考等级只在仍然合法时保留，否则删键回到「跟随模型默认」。
        const keep = effort !== '' && nextEfforts.indexOf(effort) >= 0 ? { reasoningEffort: effort } : {}
        onChange({ provider: provider, model: model, ...keep })
      }

      const knownEfforts = efforts.map((candidate) => ({ value: candidate.id, label: candidate.name || candidate.id }))
      const effortOptions = knownEfforts.some((candidate) => candidate.value === effort)
        ? knownEfforts
        : [{ value: effort, label: effort + '（该模型未公布）' }].concat(knownEfforts)

      // 失效路由的「变淡」只能落在触发器上，不能落在容器上。
      // 容器一旦 opacity < 1，会把整个合成层做半透明，下拉菜单也不例外：
      // 菜单背后的表单文字透出来，就成了一眼看不清的两层字。子元素无法把
      // 父级 opacity 补回来，所以这里把透明度下发给 ModelPicker，由它只装饰触发器。
      const dim = missing

      return h(
        'div',
        { style: { flex: '1 1 320px', minWidth: '240px' } },
        // 一行放下：provider/model 合并下拉 + 思考等级。标签由调用方给（首选 / 备选），
        // 这里不再重复写「首选」——同一块里出现两次同样的词只是噪音。
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap' } },
          h(
            'div',
            { style: { flex: '1 1 auto', minWidth: '150px' } },
            h(ModelPicker, {
              value: currentKey,
              placeholder: 'provider · model',
              disabled: disabled,
              dim: dim,
              options: routeOptions,
              onChange: chooseRoute,
            }),
          ),
          h(
            'div',
            { style: { flex: '0 0 auto', width: '82px' } },
            effort !== ''
              ? h(ModelPicker, {
                  value: effort,
                  disabled: disabled,
                  dim: dim,
                  // 必须显式压小：ModelPicker 根节点默认 minWidth 120px，套在窄容器里
                  // 会撑出去盖住右边的按钮。
                  minWidth: '60px',
                  options: effortOptions,
                  onChange: (next) => onChange({ ...value, reasoningEffort: next }),
                })
              : h(
                  'button',
                  {
                    type: 'button',
                    disabled: disabled || efforts.length === 0,
                    // 目录没就绪时 efforts 必然为空，不能说成「该模型不公布」。
                    title: !settled
                      ? '模型目录未就绪，暂时无法确定该模型公布的思考等级'
                      : efforts.length === 0
                        ? '该模型不公布思考等级'
                        : '当前跟随模型默认；点一下指定强度',
                    style: {
                      ...S.pickerTrigger,
                      color: T.dim,
                      cursor: disabled || efforts.length === 0 ? 'not-allowed' : 'pointer',
                      opacity: efforts.length === 0 ? 0.5 : 1,
                    },
                    onClick: () =>
                      onChange({ ...value, reasoningEffort: pickEffort(catalog, value.provider, value.model) }),
                  },
                  h('span', { style: S.pickerLabel }, !settled ? '—' : efforts.length === 0 ? '无' : '默认'),
                ),
          ),
          effort !== ''
            ? h(
                'button',
                {
                  type: 'button',
                  disabled: disabled,
                  style: { ...S.reset, flex: '0 0 auto', opacity: dim ? 0.6 : 1 },
                  title: '删掉 reasoningEffort 键，回到跟随模型默认',
                  onClick: () => onChange(routeWithoutEffort(value)),
                },
                '↺',
              )
            : null,
          missing
            ? h(
                Tag,
                { danger: true, title: '目录里找不到这条路由；保存后仍会写入，执行时按「当前不可用」处理' },
                '不可用',
              )
            : null,
        ),
      )
    }

    // ---------- 档位编辑 ----------

    function defaultTier(tierId, catalog) {
      return { name: TIER_NAMES[tierId], primary: firstRoute(catalog), fallbacks: [] }
    }
    /**
     * 一档：名称、首选、有序备选。
     *
     * 「停用此档」= 删掉 tiers[tierId] 这个键（= 模型看不到这一档），
     * 不是把首选清空——空首选会被后端当成坏档丢掉，两者结果一样但意图不同。
     */
    function TierEditor(props) {
      const tierId = props.tierId
      const tier = props.tier
      const catalog = props.catalog
      const disabled = props.disabled === true
      const onChange = props.onChange
      const [renaming, setRenaming] = useState(false)

      if (!isRecord(tier)) {
        return h(
          'div',
          { style: S.row },
          h(
            'div',
            { style: S.rowMain },
            h('div', { style: S.rowName }, TIER_NAMES[tierId], h(Tag, null, tierId), h(Tag, null, '未配置')),
            h('div', { style: S.rowMeta }, '没配置的档不会出现在 subagent_tier 的可选值里。'),
          ),
          h(Button, { variant: 'secondary', disabled: disabled, onClick: () => onChange(defaultTier(tierId, catalog)) }, '启用此档'),
        )
      }

      const fallbacks = Array.isArray(tier.fallbacks) ? tier.fallbacks : []
      // 档名会原样进系统提示词（`tier1 Scout — …`）；形如 provider/model 的串只提醒，不拦截。
      const nameLike = routeLikeIn(String(tier.name || ''))
      const setTier = (next) => onChange({ name: next.name, primary: next.primary, fallbacks: next.fallbacks })

      const moveFallback = (index, delta) => {
        const next = fallbacks.slice()
        const target = index + delta
        if (target < 0 || target >= next.length) return
        const item = next[index]
        next[index] = next[target]
        next[target] = item
        setTier({ ...tier, fallbacks: next })
      }

      return h(
        'div',
        { style: S.field },
        h(
          'div',
          { style: S.fieldHead },
          h('span', { style: S.groupName }, TIER_NAMES[tierId]),
          h(Tag, null, tierId),
          h(Button, { variant: 'danger', disabled: disabled, onClick: () => onChange(null) }, '停用此档'),
        ),
        // 名称与首选同一行：名称通常就是档名，单独占一行只是把首选挤下去。
        h(
          'div',
          { style: S.fieldRow },
          h('span', { style: S.fieldLabel }, '名称'),
          h(
            'div',
            { style: { flex: '0 1 140px', minWidth: '100px' } },
            // 双击名字即改名：改名的常见入口就是「看见名字想改」，不必先点一个按钮。
            renaming
              ? h(ModelTextField, {
                  autoFocus: true,
                  value: tier.name || '',
                  style: S.input,
                  disabled: disabled,
                  placeholder: TIER_NAMES[tierId],
                  onCommit: (name) => {
                    setRenaming(false)
                    const trimmed = name.trim()
                    if (trimmed === '') return
                    setTier({ ...tier, name: trimmed })
                  },
                  onCancel: () => setRenaming(false),
                })
              : h(
                  'span',
                  {
                    style: { ...S.rowName, cursor: disabled ? 'default' : 'text' },
                    title: disabled ? '' : '双击改名',
                    onDoubleClick: disabled
                      ? undefined
                      : (event) => {
                          event.stopPropagation()
                          setRenaming(true)
                        },
                  },
                  String(tier.name || '') || TIER_NAMES[tierId],
                ),
          ),
          h(RouteFields, {
            value: tier.primary,
            catalog: catalog,
            disabled: disabled,
            onChange: (next) => setTier({ ...tier, primary: next }),
          }),
        ),
        nameLike !== ''
          ? h(
              'div',
              { style: { ...S.notice, color: T.warn, borderColor: T.warn } },
              '档名里出现「' + nameLike + '」——形如 provider/model 的串会原样写进系统提示词，建议改成任务类型名。',
            )
          : null,
        // 备选：一行说明 + 添加按钮，下面每行一条路由，顺序即回退顺序。
        h(
          'div',
          { style: { ...S.fieldRow, paddingTop: '6px' } },
          h('span', { style: S.fieldLabel }, '备选'),
          h(
            'span',
            { style: S.rowMeta },
            fallbacks.length === 0
              ? '首选不可用时直接报错'
              : '首选不可用时按下列顺序依次尝试',
          ),
          h(Button, {
            variant: 'secondary',
            disabled: disabled,
            onClick: () => setTier({ ...tier, fallbacks: fallbacks.concat([firstRoute(catalog)]) }),
          }, '添加'),
        ),
        fallbacks.map((route, index) =>
          h(
            'div',
            { key: String(index), style: S.fallbackRow },
            h(RouteFields, {
              value: route,
              catalog: catalog,
              disabled: disabled,
              onChange: (next) => {
                const list = fallbacks.slice()
                list[index] = next
                setTier({ ...tier, fallbacks: list })
              },
            }),
            h(Button, { variant: 'secondary', disabled: disabled || index === 0, onClick: () => moveFallback(index, -1) }, '↑'),
            h(Button, { variant: 'secondary', disabled: disabled || index === fallbacks.length - 1, onClick: () => moveFallback(index, 1) }, '↓'),
            h(ConfirmButton, {
              disabled: disabled,
              label: '删除',
              confirmLabel: '确认',
              title: '删掉这条备选路由',
              onConfirm: () => {
                const list = fallbacks.slice()
                list.splice(index, 1)
                setTier({ ...tier, fallbacks: list })
              },
            }),
          ),
        ),
      )
    }

    // ---------- pack 内容编辑 ----------

    /**
     * pack 内容编辑器：会话路由 + 四档。
     *
     * 值来自**试算视图**里的那张 pack，改动立刻算成细粒度命令并入队——不再攒一份整包
     * 草稿再一次性提交。两套并存时「哪一份才算数」说不清，所以旧的草稿整套删掉了。
     */
    function SinglePackEditor(props) {
      const packId = props.packId
      const pack = props.pack
      const catalog = props.catalog
      const support = props.support
      const onChange = props.onChange
      const tiers = isRecord(pack.tiers) ? pack.tiers : {}
      const tierDisabled = support.subagents === false
      // `default` 的名字由服务端固定（改名命令会被拒），改不了就不给入口。
      const nameLocked = packId === DEFAULT_PACK_ID

      const setSession = (next) => {
        if (next === null) {
          // 跟随 = 删键。构造新对象而不是 delete，视图才不会被就地改写。
          onChange({ name: pack.name, tiers: pack.tiers })
          return
        }
        onChange({ ...pack, session: next })
      }

      const setTier = (tierId, next) => {
        const nextTiers = { ...tiers }
        if (next === null) delete nextTiers[tierId]
        else nextTiers[tierId] = next
        onChange({ ...pack, tiers: nextTiers })
      }

      return h(
        'div',
        null,
        h(
          'div',
          { style: S.fieldRow },
          h('span', { style: S.fieldLabel }, '名称'),
          h(
            'div',
            { style: { flex: '0 1 200px', minWidth: '120px' } },
            nameLocked
              ? h('span', { style: S.rowName }, DEFAULT_PACK_NAME)
              : h(ModelTextField, {
                  value: pack.name || '',
                  style: S.input,
                  placeholder: '比如：标准',
                  onCommit: (name) => {
                    const trimmed = name.trim()
                    if (trimmed === '' || trimmed === pack.name) return
                    onChange({ ...pack, name: trimmed })
                  },
                }),
          ),
          nameLocked ? h(Tag, { title: '默认 pack 不可改名' }, '固定') : h('span', { style: S.hint }, '改完失焦即入队'),
          h('span', { style: S.mono }, 'id: ' + packId),
        ),
        h(
          'div',
          { style: { ...S.fieldRow, marginTop: '6px' } },
          h('div', { style: S.rowMain },
            h('div', { style: S.rowName }, '会话路由'),
            h('div', { style: S.rowMeta }, '只作用于该工作区里之后新建的会话；已有会话不变。'),
          ),
          isRecord(pack.session)
            ? h(Button, { variant: 'secondary', onClick: () => setSession(null), title: '删掉 session 键，回到官方默认' }, '跟随系统默认')
            : h(Button, { variant: 'secondary', onClick: () => setSession(firstRoute(catalog)) }, '指定会话路由'),
        ),
        isRecord(pack.session)
          ? h(RouteFields, {
              value: pack.session,
              catalog: catalog,
              onChange: (next) => setSession(next),
            })
          : null,
        h(
          'div',
          { style: { ...S.fieldRow, marginTop: '6px' } },
          h('div', { style: S.rowMain },
            h('div', { style: S.rowName }, '档位', h(Tag, null, '子智能体')),
            h('div', { style: S.rowMeta }, '四档按难度固定；每档的首选与备选各自带模型与思考等级。'),
          ),
        ),
        support.subagents === false
          ? h('div', { style: S.probeWarn }, '档位不可用：' + (support.reason ? support.reason : '子智能体插件未启用'))
          : null,
        support.subagents !== false && support.restrict === false
          ? h('div', { style: S.probeFail }, '官方 subagent 工具未被遮蔽（tools.restrict 不可用），模型可能绕过档位直接委派。')
          : null,
        h(
          'div',
          { style: tierDisabled ? S.disabledSection : null },
          TIER_IDS.map((tierId) =>
            h(TierEditor, {
              key: tierId,
              tierId: tierId,
              tier: tiers[tierId],
              catalog: catalog,
              // 不支持子智能体时连键盘也进不去：置灰容器只能挡住鼠标。
              disabled: tierDisabled,
              onChange: (next) => setTier(tierId, next),
            }),
          ),
        ),
      )
    }

    // ---------- 提示词编辑 ----------

    /**
     * 字段级提示：空白与 provider/model 串。
     *
     * 前者在入队前就拦下（后端会拒空串），后者只提醒。两者都不是校验：
     * 面板没有权威的 provider 名单，硬校验只会误杀（spec §6.3.1 第 2 条）。
     */
    function PromptFieldNotice(props) {
      const value = typeof props.value === 'string' ? props.value : ''
      if (value.trim() === '') {
        return h('div', { style: S.fieldRow }, h('div', { style: S.rowMain }, h('div', { style: S.error }, '不能为空。想用内置文本请点「恢复内置」。')))
      }
      const hit = routeLikeIn(value)
      if (hit === '') return null
      return h(
        'div',
        { style: S.fieldRow },
        h(
          'div',
          { style: S.rowMain },
          h(
            'div',
            { style: { ...S.notice, color: T.warn, borderColor: T.warn } },
            '段内出现「' + hit + '」——形如 provider/model 的串。段里出现模型名会让前缀随会话变化，破坏前缀缓存；若这只是路径，可以忽略（这条不阻止保存）。',
          ),
        ),
      )
    }

    /**
     * 一档提示词：名称 + 判据。
     *
     * 「恢复内置」按档整键重置（后端 resetPrompts 的粒度就是档），所以清空输入框不能
     * 等价于恢复内置：空输入框会被拦下，见 PromptFieldNotice。
     */
    function PromptTierEditor(props) {
      const tierId = props.tierId
      const base = props.base || { label: '', text: '' }
      const overridden = props.overridden === true
      const disabled = props.disabled === true
      const onCommit = props.onCommit
      const onReset = props.onReset

      const commit = (field, value) => {
        if (isBlankPrompt(value)) {
          props.notify(TIER_NAMES[tierId] + (field === 'label' ? '的名称' : '的判据') + '不能为空。想用内置文本请点「恢复内置」。')
          return
        }
        if (value === base[field]) return
        onCommit(tierId, field, value)
      }

      return h(
        'div',
        { style: S.field },
        h(
          'div',
          { style: S.fieldHead },
          h('span', { style: S.groupName }, TIER_NAMES[tierId]),
          h(Tag, null, tierId),
          overridden ? h(Tag, { danger: true, title: '这一档至少有一个字段是你自己填的' }, '已自定义') : h(Tag, null, '内置'),
          h(Button, {
            variant: 'secondary',
            disabled: disabled || !overridden,
            title: overridden ? '删掉该档的覆盖，回到内置' : '当前就是内置',
            onClick: () => onReset(tierId),
          }, '恢复内置'),
        ),
        h(
          'div',
          { style: S.fieldRow },
          h('span', { style: S.fieldLabel }, '名称'),
          h(
            'div',
            { style: S.rowMain },
            h(ModelTextField, {
              value: base.label,
              style: S.input,
              disabled: disabled,
              placeholder: base.label,
              onCommit: (value) => commit('label', value),
            }),
          ),
        ),
        h(PromptFieldNotice, { value: base.label }),
        h(
          'div',
          { style: { ...S.fieldRow, alignItems: 'flex-start' } },
          h('span', { style: S.fieldLabel }, '判据'),
          h(
            'div',
            { style: S.rowMain },
            h(ModelTextField, {
              multiline: true,
              rows: 2,
              value: base.text,
              style: S.textarea,
              disabled: disabled,
              onCommit: (value) => commit('text', value),
            }),
          ),
        ),
        h(PromptFieldNotice, { value: base.text }),
      )
    }

    /**
     * 提示词区：编排段 + 四档判据（spec §6.3.1）。
     *
     * 与 pack 正交：所有 pack 共用同一份覆盖，全局一份。
     * 改动进待保存队列；「恢复内置」也是一条命令（resetPrompts）——它删键，与写入空串
     * 是两件事。
     */
    function PromptSection(props) {
      const prompts = props.prompts
      const disabled = props.disabled === true
      const queue = props.queue
      const notify = props.notify
      if (!isRecord(prompts)) return null

      const effective = promptTextOf(prompts)
      const overridden = promptOverrideKeys(prompts.overrides)
      const delegationOverridden = overridden.indexOf(PROMPT_DELEGATION_KEY) >= 0

      const commitDelegation = (value) => {
        if (isBlankPrompt(value)) {
          notify('编排段不能为空。想用内置文本请点「恢复内置」。')
          return
        }
        if (value === effective.delegation) return
        queue(promptDelegationCommand(value))
      }
      const commitTier = (tierId, field, value) => queue(promptTierCommand(tierId, field, value))
      const reset = (key) => queue(promptResetCommand(key))

      return h(
        'div',
        { style: S.section },
        h(
          'div',
          { style: S.groupHead },
          h('span', { style: S.groupName }, '提示词'),
          h(Tag, { title: '所有 pack 共用这一份，与具体 pack 无关' }, '全局'),
        ),
        h(
          'div',
          { style: S.rowFirst },
          h(
            'div',
            { style: S.rowMain },
            h('div', { style: S.rowMeta }, '这些文字会进入系统提示词。改完失焦即入队，点底部「保存」才写盘；想回到插件自带的文本，点「恢复内置」。输入框留空不算恢复内置。'),
          ),
        ),
        h(
          'div',
          { style: S.field },
          h(
            'div',
            { style: S.fieldHead },
            h('span', { style: S.groupName }, '编排段'),
            h(Tag, { title: '系统提示词里的段名：model-pack.delegation' }, '系统提示词'),
            delegationOverridden ? h(Tag, { danger: true, title: '当前用的是你自己写的文本' }, '已自定义') : h(Tag, null, '内置'),
            h(Button, {
              variant: 'secondary',
              disabled: disabled || !delegationOverridden,
              title: delegationOverridden ? '删掉 delegation 覆盖，回到内置' : '当前就是内置',
              onClick: () => reset(PROMPT_DELEGATION_KEY),
            }, '恢复内置'),
          ),
          h(
            'div',
            { style: { ...S.fieldRow, alignItems: 'flex-start' } },
            h(
              'div',
              { style: S.rowMain },
              h(ModelTextField, {
                multiline: true,
                rows: 8,
                value: effective.delegation,
                style: S.textarea,
                disabled: disabled,
                onCommit: commitDelegation,
              }),
            ),
          ),
          h(PromptFieldNotice, { value: effective.delegation }),
        ),
        TIER_IDS.map((tierId) =>
          h(PromptTierEditor, {
            key: tierId,
            tierId: tierId,
            base: promptTierBase(effective, tierId),
            overridden: overridden.indexOf(tierId) >= 0,
            disabled: disabled,
            notify: notify,
            onCommit: commitTier,
            onReset: reset,
          }),
        ),
      )
    }


    // ---------- 分包页：名册 ----------

    /**
     * pack 名册：新建、改名、删除，点一行展开内容。
     *
     * 不再单列一个「编辑哪张 pack」的下拉：名册里每行都有入口，点了就展开，
     * 两处入口做同一件事只会让人犹豫点哪个。`default` 没有改名与删除入口——它是
     * 求值链的终点，删掉或改名之后「未绑定即默认」就失去指代；但内容可以改。
     */
    function PackRoster(props) {
      const packs = props.packs
      /*
       * 磁盘上真实存在的 pack id。
       *
       * 刚新建、还没保存的 pack 只在试算视图里，磁盘上没有实体：给它删除按钮只会得到
       * 一条「不存在，已忽略」的告警，而那条「新建」命令还留在队列里。这类行改成
       * 禁用删除并说明「用撤销撤回新建」。
       */
      const realIds = props.realIds || new Set()
      const bindings = props.bindings
      const expanded = props.expanded
      const isPending = props.isPending
      /** 这张 pack 有几条路由不在目录里；目录没就绪时为空表。 */
      const missingCounts = props.missingCounts || {}
      const onCreate = props.onCreate
      const onRename = props.onRename
      const onDuplicate = props.onDuplicate
      const notify = props.notify
      const onToggle = props.onToggle
      const onChangePack = props.onChangePack
      const onDelete = props.onDelete
      const [newName, setNewName] = useState('')
      const [renaming, setRenaming] = useState(null)

      const createPack = () => {
        const trimmed = newName.trim()
        if (trimmed === '') return
        // 重名在客户端先拦：只靠服务端拒的话，`packs.json` 这次不会应用，界面上
        // 表现为「点了新建、什么都没出现」。
        if (packs.some((entry) => entry.name === trimmed)) {
          notify('已经有同名的 pack：' + trimmed)
          return
        }
        onCreate(trimmed)
        setNewName('')
      }

      /** 一处配置 = 会话路由或某一档；用来一眼看出这张 pack 改了多少。 */
      const configured = (entry) => {
        const pack = entry.pack
        if (!isRecord(pack)) return 0
        return (isRecord(pack.session) ? 1 : 0) + tierCount(pack)
      }

      /** 绑到这张 pack 的目录。删除前要把它们列出来：删完它们会回落默认。 */
      const boundCwds = (packId) => {
        const list = []
        for (const [cwd, id] of Object.entries(bindings)) {
          if (id === packId) list.push(cwd)
        }
        return list
      }

      return h(
        'div',
        { style: S.block },
        // 新建在最上：它是这一页的入口，放列表底下要滚到底才看得见。
        h(
          'div',
          { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' } },
          // 新建框用普通受控输入：它的值只在本地，不需要走「失焦才入队」那套缓冲。
          h('input', {
            style: { ...S.input, flex: '0 0 200px' },
            placeholder: '新 pack 名',
            value: newName,
            onChange: (event) => setNewName(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') createPack()
              stopEscape(event)
            },
          }),
          h(Button, { variant: 'secondary', onClick: createPack }, '新建 pack'),
          h('span', { style: S.hint }, '新建也进待保存：点底部「保存」才写盘。'),
        ),
        packs.map((entry) => {
          const open = expanded === entry.id
          const dirty = isPending(entry.id)
          return h(
            'div',
            { key: entry.id },
            h(
              'div',
              {
                className: 'dsh-space-pack-model-row dsh-model-pack-row',
                'data-state': dirty ? 'pending' : undefined,
                style: { ...S.packRow, flexWrap: 'wrap', borderColor: open ? T.borderStrong : T.border },
                onClick: () => onToggle(entry.id),
              },
              h('span', { style: { opacity: 0.5, width: '12px' } }, open ? '▾' : '▸'),
              // 双击名字即改名；`default` 的名字由服务端固定，不给入口。
              renaming === entry.id && !entry.isDefault
                ? h('div', { style: { flex: '1 1 140px', minWidth: '100px' } },
                    h(ModelTextField, {
                      autoFocus: true,
                      value: entry.name,
                      style: S.input,
                      onClick: (event) => event.stopPropagation(),
                      onCommit: (name) => {
                        setRenaming(null)
                        const trimmed = name.trim()
                        if (trimmed === '' || trimmed === entry.name) return
                        if (packs.some((other) => other.id !== entry.id && other.name === trimmed)) {
                          notify('已经有同名的 pack：' + trimmed)
                          return
                        }
                        onRename(entry.id, trimmed)
                      },
                      onCancel: () => setRenaming(null),
                    }),
                  )
                : h(
                    'span',
                    {
                      style: S.groupName,
                      title: entry.isDefault ? '未绑定的工作区按它运行' : '双击改名',
                      onDoubleClick: entry.isDefault
                        ? undefined
                        : (event) => {
                            event.stopPropagation()
                            setRenaming(entry.id)
                          },
                    },
                    entry.name,
                  ),
              h('span', { style: S.badge }, String(configured(entry)) + ' 处配置'),
              missingCounts[entry.id] > 0
                ? h(
                    Tag,
                    { danger: true, title: '这张 pack 有 ' + String(missingCounts[entry.id]) + ' 条路由不在模型目录里' },
                    String(missingCounts[entry.id]) + ' 条不可用',
                  )
                : null,
              dirty ? h(Tag, { title: '这张 pack 有未保存的改动' }, '待保存') : null,
              // 复制对 default 也开放：以默认为底改一套正是这个功能最典型的用法。
              // 还没保存的 pack 不给入口——磁盘上没有实体，复制出来的是试算视图里的幻影。
              realIds.has(entry.id)
                ? h(
                    Button,
                    {
                      title: '以这张 pack 为底复制一份（副本与原 pack 之后各改各的）',
                      onClick: (event) => {
                        event.stopPropagation()
                        onDuplicate(entry.id)
                      },
                    },
                    '复制',
                  )
                : null,
              // 双击也能改名，但按钮要留着：不给入口，用户不知道这张能改名。
              entry.isDefault
                ? null
                : h(
                    Button,
                    {
                      title: '重命名 pack',
                      onClick: (event) => {
                        event.stopPropagation()
                        setRenaming(entry.id)
                      },
                    },
                    '编辑',
                  ),
              entry.isDefault
                ? null
                : realIds.has(entry.id)
                  ? h(ConfirmButton, {
                      confirmLabel: '确认',
                      disabled: false,
                      title:
                        boundCwds(entry.id).length === 0
                          ? '删除 pack（当场写盘，不可撤销）'
                          : '删除 pack（还被 ' + String(boundCwds(entry.id).length) + ' 个工作区绑定，删除后它们回落到默认）',
                      onConfirm: () => onDelete(entry.id, entry.name),
                    })
                  : h(Button, { disabled: true, title: '这张 pack 还没保存，用「撤销」撤回新建' }, '删除'),
            ),
            open
              ? h(
                  'div',
                  { style: { ...S.section, marginLeft: '10px' } },
                  h(SinglePackEditor, {
                    packId: entry.id,
                    pack: entry.pack,
                    catalog: props.catalog,
                    support: props.support,
                    onChange: (next) => onChangePack(entry.id, next),
                  }),
                )
              : null,
          )
        }),
      )
    }

    // ---------- 分包页：工作区绑定 ----------

    /**
     * 工作区绑定：说明 → 列表（每行一个下拉）。
     *
     * 目录清单由宿主提供（开过会话的目录，外加绑定表里已有的键）：本插件不再维护
     * 「手动添加的路径」——那条能力与 `workspaces.json` 的 `extra` 字段一并删掉了，
     * 目录从哪来回宿主，本插件只决定「目录 → pack」。
     *
     * 绑定只影响该目录下的空白会话（还没开过轮次）：创建、恢复、改绑定三个时点都会
     * 重新施加；开了轮次的会话不会被这里改写。
     */
    function WorkspaceBoard(props) {
      const packs = props.packs
      const paths = props.paths
      const bindings = props.bindings
      const pending = props.pending
      const queue = props.queue
      const [limit, setLimit] = useState(WORKSPACES_PAGE)

      /** 绑到 default 与未绑定同义：下拉里只认普通 pack。 */
      const usableBinding = (id) => (typeof id === 'string' && id !== DEFAULT_PACK_ID ? id : null)
      const boundOf = (cwd) => {
        const key = normalizeCwd(cwd)
        if (key === null) return null
        const exact = bindings[key]
        if (typeof exact === 'string') return usableBinding(exact)
        const lower = key.toLowerCase()
        for (const candidate of Object.keys(bindings)) {
          if (candidate.toLowerCase() === lower) return usableBinding(bindings[candidate])
        }
        return null
      }

      // 只列普通 pack：第一项「默认」发 `packId: null` 删键，而绑到 `default`
      // 在服务端被归一成同一个动作（bind 的 packId === 'default' 也删键）。
      const options = [{ value: '', label: '默认' }].concat(
        packs.filter((pack) => !pack.isDefault).map((pack) => ({ value: pack.id, label: pack.name })),
      )

      return h(
        'div',
        { style: S.block },
        h('div', { style: S.blockTitleSticky }, '工作区绑定'),
        h('div', { style: { ...S.hint, marginBottom: '8px' } }, '绑定只影响该目录下还没发出请求的会话；开了轮次的会话不换 pack。未绑定即默认。改动进待保存，点「保存」才写盘。'),
        paths.length === 0
          ? h('div', { style: S.empty }, '还没有可绑定的工作区：打开过一次会话的目录会出现在这里。')
          : paths.slice(0, limit).map((cwd) => {
              const key = normalizeCwd(cwd)
              const dirty = key !== null && pending.keys.has(bindKeyOf(cwd))
              const bound = boundOf(cwd)
              // 悬空引用（pack 已删）显示成「默认」，与服务端读侧的行为一致。
              const value = bound !== null && packs.some((pack) => pack.id === bound) ? bound : ''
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
                  },
                },
                h(
                  'div',
                  { style: { flex: '1 1 auto', minWidth: 0 } },
                  h('div', { style: S.path, title: cwd }, cwd),
                  dirty ? h(Tag, { title: '这项改动还没保存' }, '待保存') : null,
                ),
                h(
                  'div',
                  { style: { flex: '0 0 auto', minWidth: '150px' } },
                  h(ModelPicker, {
                    value: value,
                    options: options,
                    onChange: (next) => queue([{ op: 'bind', cwd: cwd, packId: next === '' ? null : next }]),
                  }),
                ),
              )
            }),
        paths.length > limit
          ? h(
              Button,
              {
                variant: 'secondary',
                style: { marginTop: '8px' },
                onClick: () => setLimit(limit + WORKSPACES_PAGE),
              },
              '显示更多（还有 ' + String(paths.length - limit) + ' 个）',
            )
          : null,
      )
    }

    // ---------- 设置页 ----------

    /**
     * 设置 → Model Pack。
     *
     * 三页：分包管名册与 pack 内容（会话路由与四档），工作区管绑定，提示词管全局覆盖。
     * 「当前页」与「默认页」是两件事：切页只改当前页，打开设置时落在哪一页
     * 由顶部那个下拉决定——两者混成一个状态时，「临时看一眼分包」会顺手改掉默认页。
     *
     * 改动先入队（ADR 0006）：点控件只发本地命令，队列非空时每一步都用 `dryRun` 试算，
     * 面板按试算视图渲染；底部停靠区的「保存」是唯一的提交入口。
     */
    function SettingsPanel(props) {
      const host = props.host
      const catalog = useCatalog(host.catalog)
      const view = useSchemeView(host)
      const { state, run, accept } = view
      const [tab, setTab] = useState(null)
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(false)
      /** 展开编辑的是哪一张 pack。纯界面状态：内容本身在待保存队列里。 */
      const [expanded, setExpanded] = useState(null)
      /**
       * 刚新建或刚复制、等着展开的那张 pack。
       *
       * 记的是「改动前那份视图的 id 集合」：试算视图里多出来的 id 就是它。按 id 差集
       * 而不是按名字反查——名字由服务端生成（副本还要按序号避让），客户端算一遍必然
       * 与服务端漂移，表现就是「复制了但没展开」。
       */
      const wanted = useRef(null)

      const preview = useCallback((commands) => api.apply(null, commands, true), [])
      const apply = useCallback((commands) => api.apply(null, commands), [])
      const pending = usePending({ preview: preview, apply: apply, onApplied: accept })

      const base = state.data
      // 有待保存改动时，面板按「试算视图」渲染；否则就是真实视图。
      const data = pending.preview.data !== null ? pending.preview.data : base
      const frozen = pending.count > 0
      const frozenOrder = useMemo(
        // 排序键取「改动前那份视图正常显示时的 id 序」，不是 `Object.keys(packs)` 的
        // 数组位置：正常显示是按 id 排序的，用原始位置会在一进入待保存状态时重排一次。
        () => (frozen && base !== null ? packListOf(base).map((entry) => entry.id) : null),
        [frozen, base],
      )
      const packs = useMemo(() => packListOf(data, frozenOrder), [data, frozenOrder])
      const bindings = useMemo(() => bindingsOf(data), [data])
      const support = (data && data.support) || {}
      /**
       * 已保存、但目录里查不到的路由。
       *
       * 目录没就绪时是空数组——「还没读到」不等于「没有坏路由」，渲染侧靠
       * `catalogSettled` 再挡一次，两者不混。
       */
      const missingRoutes = useMemo(() => missingRoutesOf(data, catalog), [data, catalog])
      const missingByPack = useMemo(() => {
        const counts = {}
        for (const item of missingRoutes) counts[item.packId] = (counts[item.packId] || 0) + 1
        return counts
      }, [missingRoutes])

      /**
       * 工作区清单只来自共享层：会话 cwd ∩ 仍注册的工作区路径，按路径去重排序。
       * 绑定表里已删工作区的残留键不补行——已删的工作区不该再出现（ADR-0026）。
       */
      const paths = state.cwds

      /**
       * 新建或复制后展开新出现的那一张。
       *
       * id 由服务端生成（`p1`、`p2`…），客户端拼不出来，所以按差集找：试算视图里有、
       * 改动前那份视图里没有的 id 就是它。找不到就保持原样，不猜一个 id 出来。
       */
      useEffect(() => {
        const before = wanted.current
        if (before === null) return
        const found = Object.keys(packsOf(data)).find((id) => before.has(id) === false)
        if (found === undefined) return
        wanted.current = null
        setExpanded(found)
      }, [data, base])

      if (state.phase === 'loading' && base === null) {
        return h('div', { style: S.root }, h('div', { style: S.hint }, '加载中…'))
      }
      if (!base) {
        return h(
          'div',
          { style: S.root },
          props?.embedded === true ? null : h('div', { style: S.title }, TITLE),
          h('div', { style: S.error }, state.error || '读取失败'),
        )
      }

      const defaultTab = defaultTabOf(data)
      // 当前页只由分页按钮切；初值取 `ui.defaultTab`，之后不再跟随任何外部请求。
      const current = tab !== null ? tab : defaultTab
      const warnings = data.state && Array.isArray(data.state.warnings) ? data.state.warnings : []

      // ---------- 改动 ----------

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

      /** 当场说一句：用于重名、空白这类「点了但没生效」的情况。 */
      const notify = (text) => setNotice(text)

      /** 这张 pack 有没有未保存改动：改名、会话路由、任一档。 */
      const packPending = (packId) => {
        for (const key of pending.keys) {
          if (key === 'pack:' + packId || key === 'renamePack:' + packId || key === 'packSession:' + packId) return true
          if (key.startsWith('packTier:' + packId + ':')) return true
        }
        return false
      }

      /**
       * pack 内容的改动 → 细粒度命令。
       *
       * 值取自试算视图里的那张 pack，`packCommands` 只把前后差异变成命令，所以每次
       * 改动只发真正变了的那几处（改名 / 会话路由 / 某一档），不会整张覆写。
       */
      const changePack = (packId, next) => {
        const problems = validatePack(next)
        if (problems.length > 0) {
          notify('本地校验未通过：' + problems.join('；'))
          return
        }
        const before = packsOf(data)[packId]
        const name = String(next.name || '').trim()
        if (packId !== DEFAULT_PACK_ID && name !== String((before && before.name) || '')) {
          if (packs.some((entry) => entry.id !== packId && entry.name === name)) {
            notify('已经有同名的 pack：' + name)
            return
          }
        }
        const commands = packCommands(packId, before, next)
        if (commands.length === 0) return
        enqueue(commands)
      }

      /** 新建：进队列，等试算视图出现新 id 后再展开它。 */
      const createPack = (name) => {
        const trimmed = name.trim()
        if (trimmed === '') return
        wanted.current = new Set(Object.keys(packsOf(data)))
        enqueue([{ op: 'createPack', name: trimmed }])
      }

      /**
       * 复制：进队列，与新建同类。
       *
       * 名字由服务端按「原名 + 序号」生成，客户端不传也不猜——命名规则只有一份。
       * 副本不带任何工作区绑定：绑定是目录到 pack 的一对一映射，副本没有目录。
       */
      const duplicatePack = (packId) => {
        wanted.current = new Set(Object.keys(packsOf(data)))
        enqueue([{ op: 'duplicatePack', packId: packId }])
      }

      /**
       * 删除：当场写盘。
       *
       * 队列里引用这张 pack 的命令（改名、会话路由、任一档、绑定）先剔掉再写，
       * 丢掉几条要说出来——无声丢改动比丢改动本身更糟。
       */
      const deletePack = (packId, name) => {
        // 先写盘，成功后再丢队列。反过来做的话，写盘失败时未保存改动已经清空、
        // 提示还说「已删除」，而 pack 其实还在——这是唯一会丢用户改动的一条路径。
        void run([{ op: 'deletePack', packId: packId }]).then((ok) => {
          if (ok === null) return
          // `duplicatePack` 的 packId 是**源**，不是目标：副本一旦生成就与原 pack 无关，
          // 删掉源不该顺手取消「复制它」这条命令。
          const removed = pending.drop((command) => command.op !== 'duplicatePack' && command.packId === packId)
          if (expanded === packId) setExpanded(null)
          setNotice(removed > 0 ? '已删除「' + name + '」，并丢弃对它的 ' + removed + ' 项未保存改动' : null)
          // 写盘换了 base，手里那份试算必然过时：先丢掉，名册立刻回落到新的真实视图，
          // 再按新 base 重算。否则这张 pack 会多留一次往返的时间。
          pending.resetPreview()
          pending.refresh()
        })
      }

      const commit = () => {
        if (busy) return
        setBusy(true)
        pending.commit().then(
          () => setBusy(false),
          () => setBusy(false),
        )
      }

      // ---------- 渲染 ----------

      return h(
        'div',
        { style: S.root },
        // 设置页与 chip 弹层是两个挂载点，样式表各注入一次（ui-baseline 第 13 条）。
        h('style', { key: 'panel-css' }, PANEL_CSS),

        h(
          'div',
          { style: S.hero },
          props?.embedded === true ? null : h('div', { style: S.title }, TITLE),
        ),
        h(
          'div',
          { style: S.hint },
          '一张 pack = 一条会话路由 + 至多四档子智能体路由。工作区绑到哪张 pack，就按哪套生效；未绑定按默认。只作用于该目录里还没发出请求的会话，开了轮次的会话不再改动，也不替代官方「设置 → 模型」。改动先攒着，点底部「保存」才写盘。',
        ),
        data.lastError ? h('div', { style: S.probeFail }, '上一次施加失败：' + data.lastError) : null,
        warnings.length > 0
          ? h('div', { style: S.probeWarn }, '配置有告警：' + warnings.slice(0, 4).join('；') + (warnings.length > 4 ? ' …' : ''))
          : null,
        h(MissingRoutes, { entries: missingRoutes, settled: catalogSettled(catalog) }),

        // 「当前页」只由分页按钮切；「默认页」只由这个下拉写。两者混成一个状态时，
        // 临时看一眼分包会顺手改掉用户的默认页。默认页是当场生效的偏好，不进队列。
        h(
          'div',
          { style: { ...S.bar, marginBottom: '0' } },
          h('span', { style: S.hint }, '打开设置时默认显示'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '120px' } },
            h(ModelPicker, {
              value: defaultTab,
              options: TABS.map((entry) => ({ value: entry.value, label: entry.label })),
              onChange: (next) => run([{ op: 'defaultTab', value: next }]),
            }),
          ),
        ),
        h('div', { style: { margin: '10px 0' } }, h(Segmented, { value: current, onChange: setTab, options: TABS })),
        state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,

        // ---------- 分包页：名册 + 就地编辑 ----------
        current === 'packs'
          ? h(PackRoster, {
              packs: packs,
              // 只把磁盘上真实存在的 id 传下去：新建还没保存的那些不给删除按钮。
              realIds: new Set(base !== null ? Object.keys(packsOf(base)) : []),
              bindings: bindings.bindings,
              expanded: expanded,
              isPending: packPending,
              onCreate: createPack,
              onDuplicate: duplicatePack,
              onRename: (packId, name) => enqueue([{ op: 'renamePack', packId: packId, name: name }]),
              notify: notify,
              onToggle: (packId) => setExpanded(expanded === packId ? null : packId),
              onChangePack: changePack,
              onDelete: deletePack,
              catalog: catalog,
              support: support,
              missingCounts: missingByPack,
            })
          : null,

        // ---------- 工作区页：绑定 ----------
        current === 'workspace'
          ? h(WorkspaceBoard, {
              packs: packs,
              paths: paths,
              bindings: bindings.bindings,
              pending: pending,
              queue: enqueue,
            })
          : null,

        // ---------- 提示词页 ----------
        current === 'prompts'
          ? h(PromptSection, {
              prompts: data.prompts,
              disabled: busy,
              queue: enqueue,
              notify: notify,
            })
          : null,

        catalog.phase === 'error' || catalog.phase === 'unavailable' ? h('div', { style: S.probeWarn }, catalog.error) : null,
        catalog.phase === 'loading' ? h('div', { style: S.hint }, '正在读取模型目录…') : null,
        catalog.phase === 'ready' && Array.isArray(catalog.failures) && catalog.failures.length > 0
          ? h(
              'div',
              { style: S.hint },
              '部分模型提供方目录未加载（' +
                catalog.failures.map((failure) => failure.name || failure.id).join('、') +
                '），这些 provider 下的路由暂不判定是否可用。',
            )
          : null,

        /*
         * 底部停靠区：提示在上、待保存条在下，两行一起贴住底边。
         *
         * 提示原先放在标题下面，滚到分包页中段就看不见了——而它讲的正是「删除把你
         * 没保存的改动带走了」这种当场必须知道的事。停靠区两行都常驻。
         */
        notice !== null || pending.count > 0
          ? h(
              'div',
              { style: S.dock },
              notice !== null ? h(NoticeBar, { text: notice, onClose: () => setNotice(null) }) : null,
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



    // ---------- 模型位 pack 名 ----------

    /**
     * 会话 id → cwd、cwd → pack 名。**只在 apply 里写**，slot 组件只读。
     *
     * 为什么不在组件里取数：`conversation.input.model.label` 的渲染一旦抛错，
     * 官方触发按钮会退回默认文字（见 ui-model-selection README「模型名称扩展」）。
     * 所以组件里不请求、不挂交互，取数全部提前到 apply：先 session.list 得到
     * sessionId→cwd，再按 cwd 各 read 一次。
     *
     * 唯一的订阅是缓存版本号（`labelVersion`）：写完缓存要有人通知 composer 重渲染，
     * 否则改完绑定只能整页刷新才看得到新名字。订阅的是本模块自己的 signal，不碰宿主。
     *
     * sessionId 从哪来：这个 slot 是 `scope: 'session'` 的单一内联 slot，
     * 会话绑定把 `sessionId` 作为普通 prop 交给组件（不是 hook，不订阅）。
     */
    const labelCache = {
      session: new Map(), // sessionId -> cwd
      name: new Map(), // cwd -> pack 显示名
      running: null, // 单飞：并发重读只跑一次
      queued: false, // 单飞期间又来了一次整轮重读的请求
    }
    /**
     * 缓存版本号。
     *
     * slot 是纯渲染：缓存更新后没有任何东西会通知 composer 重渲染，用户看到的
     * 就一直是旧名字，直到整页刷新。改绑定、改 pack 名都发生在同一页里，
     * 所以缓存必须自己发信号。
     */
    const labelVersion = createSignal(0)
    function bumpLabel() {
      labelVersion.set(labelVersion.read() + 1)
    }
    /** 两次缓存内容是否相同：只在真变了才发信号，避免每轮轮询都白重渲染一次。 */
    function sameNames(before, after) {
      if (before.size !== after.size) return false
      for (const [cwd, name] of after) {
        if (before.get(cwd) !== name) return false
      }
      return true
    }
    /**
     * 重读间隔。
     *
     * 每轮整轮重读：绑定可能在另一个窗口里改，也可能由别的东西写盘，60 秒内自愈
     * 比要求用户刷新页面强。量级是 session.list 加最多 8 次本地 read，不值得为省它
     * 做增量判断——增量判断漏掉的那一类（已缓存但已过期的 cwd）正是这个 bug。
     */
    const LABEL_REFRESH_MS = 60000
    /** 标签与官方目录名同处一行时的排版；只影响宽度分配，不改变触发器的交互。 */
    const LABEL_STYLE = {
      /*
       * 用 inline-block + 纯文本流，不用 flex。
       *
       * 之前用 inline-flex 放两个子 span，无论怎么钉 `gap: 0` 与 `justify-content`，
       * 宿主的样式总会从某一层渗进来把「默认」和模型名撑开——flex 子项之间可被外部
       * gap / space-between 影响，文本节点不会。这里把分隔符与模型名合成一个文本节点，
       * 间距就只由字符串本身决定。
       */
      root: {
        display: 'inline-block',
        maxWidth: '100%',
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        verticalAlign: 'bottom',
      },
      pack: { color: T.faint },
      model: { display: 'inline-block', maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' },
    }

    /** read 的信封数据 → 当前生效的 pack 显示名。取不到返回空串（组件据此退回纯模型名）。 */
    function labelPackNameOf(data) {
      const resolved = data && data.resolved
      if (!resolved) return ''
      if (resolved.id === DEFAULT_PACK_ID) return DEFAULT_PACK_NAME
      const pack = resolved.pack
      return pack && typeof pack.name === 'string' ? pack.name.trim() : ''
    }

    /** 同步取 pack 名。组件只调这一个函数；任何一步缺失都返回空串，绝不抛。 */
    function labelNameOf(sessionId) {
      try {
        if (typeof sessionId !== 'string' || sessionId === '') return ''
        const cwd = labelCache.session.get(sessionId)
        if (typeof cwd !== 'string' || cwd === '') return ''
        const name = labelCache.name.get(cwd)
        return typeof name === 'string' ? name : ''
      } catch {
        return ''
      }
    }

    /**
     * 重读 pack 名缓存：整轮重建。
     *
     * 任何异常都吞掉：缓存保留旧值，组件继续按旧值渲染或退回纯模型名——
     * 这条路径失败不允许影响 composer 的任何行为。
     */
    function labelRefresh(host) {
      if (labelCache.running) {
        // 跑着的时候又来一次：记住，等它结束后再跑一遍，不丢这次请求。
        labelCache.queued = true
        return labelCache.running
      }
      const run = (async () => {
        try {
          const session = host.remote && host.remote.session
          if (!session || typeof session.list !== 'function') return
          let listing
          try {
            listing = await session.list({})
          } catch {
            return
          }
          if (!listing || listing.ok !== true) return
          const items = listing.value && Array.isArray(listing.value.items) ? listing.value.items : []
          const nextSession = new Map()
          const cwds = []
          for (const item of items) {
            if (!item || item.origin === 'subagent') continue
            if (typeof item.sessionId !== 'string' || item.sessionId === '') continue
            if (typeof item.cwd !== 'string' || item.cwd === '') continue
            nextSession.set(item.sessionId, item.cwd)
            if (cwds.indexOf(item.cwd) < 0 && cwds.length < LABEL_CWD_LIMIT) cwds.push(item.cwd)
          }
          const names = new Map()
          await Promise.all(
            cwds.map(async (cwd) => {
              try {
                const name = labelPackNameOf(await api.read(cwd))
                if (name === '') names.delete(cwd)
                else names.set(cwd, name)
              } catch {
                // 这个工作区读不到就不缓存：该目录下的会话退回纯模型名。
              }
            }),
          )
          const changed = !sameNames(labelCache.name, names)
          labelCache.session = nextSession
          labelCache.name = names
          if (changed) bumpLabel()
        } catch {
          // 整轮失败保留旧缓存，不把标签打空。
        }
      })()
      labelCache.running = run
      run.then(() => {
        if (labelCache.running === run) labelCache.running = null
        if (labelCache.queued) {
          labelCache.queued = false
          void labelRefresh(host)
        }
      })
      return run
    }

    /**
     * composer 模型位里的「pack 名 · 模型名」。
     *
     * slot 只有一个 key，placement 由 owner 传进来：只有 `'trigger'` 加 pack 名前缀，
     * `'menu'` 与 `'option'` 原样只有模型名——当前值与选项行不归这里管，
     * 也不注册第二个 key。
     *
     * 不渲染 button，不挂 onClick / tabIndex / aria-*：点击、搜索、焦点、禁用状态、
     * 勾选标记、推理强度与触发按钮的无障碍文字全部由官方选择器负责。
     * pack 名拿不到（未读、读失败、会话不属于任何工作区）时退回纯模型名，不留占位符。
     */
    function labelView(props) {
      // 订阅缓存版本：这一处是纯渲染 slot，宿主不会因为我们的缓存变了而重渲染，
      // 不订阅就只能靠整页刷新。订阅函数是本模块自己的 signal，不碰宿主。
      //
      // **不能包 try**：hook 数量必须每次渲染一致。包了之后，某次非渲染期调用
      // （hook 数 0）会让下一次渲染期调用（hook 数 1）触发 React 的
      // 「Rendered more hooks than during the previous render」，把「标签不更新」
      // 升级成「模型选择器崩溃」。宿主稳定在渲染期调用，这里不需要兜底。
      useSyncExternalStore(labelVersion.subscribe, labelVersion.read, labelVersion.read)
      let modelName = ''
      let packName = ''
      try {
        const model = props ? props.model : null
        modelName = model && typeof model.name === 'string' ? model.name : ''
        packName = props && props.placement === 'trigger' ? labelNameOf(props.sessionId) : ''
      } catch {
        packName = ''
      }
      if (modelName === '') return null
      if (packName === '') return h('span', { style: LABEL_STYLE.model }, modelName)
      return h(
        'span',
        { style: LABEL_STYLE.root },
        h('span', { style: LABEL_STYLE.pack }, packName),
        // 分隔符与模型名在同一个文本节点里：前后各一个空格，不依赖任何布局属性。
        ' | ' + modelName,
      )
    }

    // ---------- 会话里的 chip ----------

    /**
     * chip 的图标：12px、viewBox 16、描边 currentColor、fill none——与另外三个包的
     * chip 图标同一套规格，四个并排时线条粗细与视觉重量才一致。
     *
     * 画的是「三条滑轨 + 各一个滑块」：pack 本质上是给不同档位分配路由。
     */
    function ModelIcon(props) {
      const size = props && props.size ? props.size : 12
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' } },
        h('path', {
          d: 'M2.5 4h11M2.5 8h11M2.5 12h11',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          fill: 'none',
        }),
        h('circle', { cx: 6, cy: 4, r: 1.5, fill: 'currentColor' }),
        h('circle', { cx: 10.5, cy: 8, r: 1.5, fill: 'currentColor' }),
        h('circle', { cx: 7.5, cy: 12, r: 1.5, fill: 'currentColor' }),
      )
    }


    /** chip 的请求序号：两段串行（列工作区 → 读策略）窗口最大，旧响应必须丢弃。 */
    let chipSeq = 0

    async function refreshChipName(host, sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        chipName.set(null)
        return
      }
      const id = ++chipSeq
      const cwd = await currentWorkspaceCwd(host, sessionId)
      if (id !== chipSeq) return
      if (cwd === null) {
        chipName.set(null)
        return
      }
      let data
      try {
        data = await api.read(cwd)
      } catch {
        // 读不到就退回默认：chip 本身不能因此消失。
        data = null
      }
      if (id !== chipSeq) return
      if (data === null) {
        chipName.set(null)
        return
      }
      // 悬空绑定（pack 已删）按「默认」显示：服务端求值链已经回落，
      // chip 上写「xxx（已删除）」只会让人以为还在用它。
      const bound = bindingOf(data)
      const known = bound !== null && isRecord(packsOf(data)[bound])
      chipName.set(known ? packNameOf(data, bound) : null)
    }
    /**
     * chip 的弹层：这张 pack 与默认差在哪，就地切换。
     *
     * 点一行只把「换成它」放进待保存队列：面板按试算视图显示换过去之后长什么样，
     * 点「保存」才真绑。选「默认」发 `packId: null`（解除绑定），不是写一个 default
     * 的 id——未绑定与悬空引用在服务端是同一种状态。
     */
    function ChipModal(props) {
      const open = props.open === true
      const sessionId = props.sessionId
      const host = props.host
      const [state, setState] = useState({ loading: false, error: null, cwd: null, data: null })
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
        setState((prev) => ({ loading: prev.data === null, error: null, cwd: prev.cwd, data: prev.data }))
        ;(async () => {
          const cwd = await currentWorkspaceCwd(host, sessionId)
          const data = cwd === null ? null : await api.read(cwd)
          return { cwd: cwd, data: data }
        })().then(
          (result) => {
            if (alive) setState({ loading: false, error: null, cwd: result.cwd, data: result.data })
          },
          (error) => {
            if (alive) {
              setState({ loading: false, error: String(error && error.message ? error.message : error), cwd: null, data: null })
            }
          },
        )
        return () => {
          alive = false
        }
      }, [open, sessionId, host])

      const cwd = state.cwd
      const preview = useCallback((commands) => api.apply(cwd, commands, true), [cwd])
      const apply = useCallback((commands) => api.apply(cwd, commands), [cwd])
      const accept = useCallback(
        (view) => {
          setState((prev) => ({ ...prev, data: view, error: null }))
          const id = bindingOf(view)
          const known = id !== null && isRecord(packsOf(view)[id])
          chipName.set(known ? packNameOf(view, id) : null)
          // 绑定改了，模型位那一行的 pack 名要跟着换：它读的是 apply 之前的缓存。
          void labelRefresh(host)
        },
        [host],
      )
      const pending = usePending({ preview: preview, apply: apply, onApplied: accept })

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
      // 有待保存改动时按试算视图渲染：点一行就先看到「换过去之后长什么样」。
      const data = pending.preview.data !== null ? pending.preview.data : base
      const packs = data === null ? [] : packListOf(data)
      /** 试算后的绑定：点一行就会变成它，但还没保存。 */
      const boundId = bindingOf(data)
      const bound = boundId === null ? DEFAULT_PACK_ID : boundId
      /*
       * 真实绑定另算一份。
       *
       * 「当前」必须标在真正生效的那一张上：如果跟着试算视图走，点一下就会把新选的那张
       * 标成「当前」，而 chip 上的名字还没变——两处说法打架。
       */
      const committedId = bindingOf(base)
      const committed = committedId === null ? DEFAULT_PACK_ID : committedId
      const usingDefault = boundId === null
      const rows = data !== null && !usingDefault ? diffOf(data, boundId) : []

      const bindTo = (packId) => {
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
          h('div', { style: { ...S.hint, fontSize: '11px' } }, TITLE),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: '10px', marginTop: '2px' } },
            props.header === undefined ? h('div', { style: S.title }, data === null ? '读取中' : usingDefault ? '默认' : packNameOf(data, boundId)) : null,
            h('span', { style: { ...S.hint, marginLeft: 'auto' } }, '当前工作区'),
          ),
          state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,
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
                        : rows.map((row) => h('div', { key: row.key, style: S.delta }, row.text)),
                    ),
                h(
                  'div',
                  { style: { ...S.hint, marginTop: '14px', marginBottom: '6px' } },
                  '换一张 pack：点一行就预览它对这个目录的影响，保存后才生效',
                ),
                // 平铺全部 pack 而不是「当前值 + 下拉」：下拉要先展开才看得全，
                // 而这里的选择本来就是「挨个看看别人是什么样」。
                packs.map((entry) =>
                  h(
                    'div',
                    {
                      key: entry.id,
                      className: 'dsh-space-pack-model-row dsh-model-pack-row',
                      'data-state': entry.id === committed ? 'current' : entry.id === bound ? 'pending' : undefined,
                      style: {
                        ...S.packRow,
                        borderColor: entry.id === bound || entry.id === committed ? T.borderStrong : T.border,
                      },
                      onClick: () => bindTo(entry.id),
                    },
                    h('span', { style: S.groupName }, entry.name),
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


    /**
     * 面板与弹层的错误边界。
     *
     * React 在渲染期抛错会卸载整棵子树，用户看到的就是「点进去一片空白」——没有
     * 任何线索，只能去翻 DevTools。这里把异常转成一行可读文本，把「现象」变成
     * 「原因」。这类空白已经出现过一次（删变量时漏改引用）。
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
                  'Model Pack 面板渲染失败：' + message,
                  h('div', { style: { ...S.hint, marginTop: '6px' } }, '这是插件自身的错误，不影响会话与其他插件。'),
                )
              }
              return this.props.children
            }
          }

    // ---------- 注册 ----------

    return {
      // 测试出口：只供 test/ 断言结构与纯逻辑用，运行期不要读它。
      settingsView: () => __settingsView,
      /** 合并后的 chip 弹层：外壳按 tab 渲染它，本域不再自己注册 overlay。 */
      chipModal: ChipModal,
      chipHost: () => __chipHost,
      __internals: { pendingKey, createQueue, frozenRank, packListOf, usePending, currentWorkspaceCwd, listWorkspaceCwds, TABS, PackRoster, WorkspaceBoard, SettingsPanel, ChipModal, catalogSettled, providerUnsettled, missingRoutesOf, MissingRoutes },
      // 依赖声明照抄官方 model-selection / settings-models：remote.session 与
      // remote.models 都是独立服务名，只声明 remote 拿不到它们（ctx.remote.xxx
      // 会是空的，模型目录读不到）。session 仍用于 session.list（工作区与会话）。
      // 声明里少一个 → 插件停在 pending → 整个设置分区连入口都不出现。
      // `locale` 只用来判断 chip 的缺省文案该写「默认」还是 Default。
      inject: ['slots', 'remote', 'remote.session', 'remote.models'],
      apply(ctx) {
        // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
        // 任何意外都只降级成「面板不出来」，绝不连坐宿主。
        try {
          applyPanel(ctx)
        } catch (error) {
          try {
            console.error('[model-pack] 面板挂载失败：', error)
          } catch {
            // console 也不可用时无计可施。
          }
        }
      },
    }

    /** 面板的实际挂载，由 apply 包一层兜底后调用。 */
    function applyPanel(ctx) {
      onWriteCommitted = () => ctx.__spacePack?.refreshChip?.()
      const host = createHost(ctx)

      /** 目录只在 apply 里加载一次，并在宿主事件上重读：换适配器后下拉必须跟着变。 */
      ctx.effect(() => {
        host.catalog.load()
      }, 'model-pack: 首次读取模型目录')

      // `llm/adapters-updated` 是主机的 remote event，只经 `ctx.remote.$on`
      // 下发（local `ctx.on` 收不到）；`connection/reset` 仍是本地 Cordis 事件。
      ctx.effect(() => {
        const remote = ctx && ctx.remote
        if (remote && typeof remote.$on === 'function') {
          return remote.$on('llm/adapters-updated', () => host.catalog.load())
        }
        return () => {}
      }, 'model-pack: 适配器变化')
      if (typeof ctx.on === 'function') {
        ctx.effect(() => ctx.on('connection/reset', () => host.catalog.load()), 'model-pack: 连接重置')
      }

      // 组件类型必须是稳定的标识符：写成内联箭头函数的话，每次渲染都是新类型，
      // React 会整棵卸载重挂——输入框每敲一个字就失焦。apply 只跑一次，所以在这里
      // 定义成常量既稳定又拿得到闭包里的 host。
      const SettingsSection = (sectionProps) => h(PanelBoundary, null, h(SettingsPanel, { host: host, embedded: sectionProps?.embedded === true }))
          __settingsView = { section: SettingsSection, title: TITLE, order: 63 }
          __chipHost = host
      // chip 与弹层已由外壳统一注册（见 shell.js 的 `space-pack-chip`）：本域只交出
      // `chipModal` / `chipHost` 两个出口。2026-12-12 删掉的是 `ModelChip` 与
      // `ChipOverlay`——它们从来没被注册过，外壳读的是 `chipModal` 出口。

      // 入口与另外三个包一致：只挂设置页的 settings.section，不注册 plugins.item 卡片。
      // order 63 排在三者之后，四个领域的分区按 skill → plugin → mcp → model 固定。
      // 每处注册各自包 try：一处失败只丢这一个槽位。不包的话异常会让 applyPanel
      // 中途退出，后面的 label、chip、overlay、定时器全部静默丢失——插件在界面上
      // 完全消失，控制台只有一行笼统错误。

      /**
       * 只注册 `conversation.input.model.label` 这一处，且只处理 placement 'trigger'。
       * `slots.inject` 会等父 slot `conversation.input.model` 的声明出现后再注册；
       * 注册冲突（别的插件也占了这个 single slot）时静默让位——官方行为原样保留。
       */
      ctx.slots.inject('conversation.input.model.label', () => {
        try {
          return ctx.slots.register({ name: 'conversation.input.model.label', id: 'model-pack-label' }, labelView)
        } catch {
          return () => {}
        }
      })

      // 会话输入框右侧的入口与它的浮层。组件引用必须稳定（apply 只跑一次）。

      // 缓存先读一次；连接重置与每 60 秒各整轮重读一次——绑定可能在别处被改。
      ctx.effect(() => {
        labelRefresh(host)
      }, 'model-pack: 读取模型位 pack 名')

      if (typeof ctx.on === 'function') {
        ctx.effect(() => ctx.on('connection/reset', () => labelRefresh(host)), 'model-pack: 模型位 pack 名重读')
      }

      ctx.effect(() => {
        if (typeof setInterval !== 'function') return undefined
        const timer = setInterval(() => {
          // 后台标签页不重读：用户看不见触发按钮，读到的也只是缓存。
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          labelRefresh(host)
        }, LABEL_REFRESH_MS)
        return () => clearInterval(timer)
      }, 'model-pack: 模型位 pack 名定时重读')
    }

    })()

    const __D_plugin = (() => {
/**
 * 本包给共享层的取值（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → panel-base.js → panel.js。
 */

/** 残留键里「能力项」这一类的名字：plugin 关的是插件，所以叫插件。 */
const STALE_ITEM_LABEL = '插件'

/** `ui` 段里「显示官方项」的字段名。 */
const SHOW_OFFICIAL_FIELD = 'showOfficialPlugins'

/** `ui` 段缺席时的缺省值。 */
const UI_DEFAULTS = { showChip: true, defaultTab: 'groups' }

/** 本包在共享样式表 `T` 上追加的键。 */
const T_EXTRA = () => ({ accent: 'var(--dsw-alias-state-business-primary, #4176e6)' })

/** 本包在共享样式表 `S` 上追加的键：核心层没有的 8 个。 */
const S_EXTRA = () => ({
      action: {
        padding: '4px 10px',
        cursor: 'pointer',
        borderRadius: '6px',
        border: '1px solid ' + T.border,
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
      },
      badgeWarn: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.error,
        color: T.error,
        whiteSpace: 'nowrap',
      },
      button: (primary) => ({
        border: primary ? 0 : '1px solid ' + T.border,
        borderRadius: '6px',
        padding: '5px 10px',
        fontSize: '12px',
        cursor: 'pointer',
        background: primary ? T.accent : 'transparent',
        color: primary ? T.onAccent : T.text,
      }),
      confirmNames: {
        marginTop: '8px',
        maxHeight: '180px',
        overflow: 'auto',
        fontFamily: 'ui-monospace, monospace',
        fontSize: '12px',
        color: T.text,
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        padding: '6px 8px',
        lineHeight: 1.7,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      /**
       * 吸顶的区块标题。
       *
       * 分包页第二块有几百行，滚到中段时「包内开关：哪张 pack」早就滚出视口了，
       * 而这一块每一行都在往这张 pack 里写决定。标题跟着滚走等于让人盲改。
       * `top: 0` 相对最近的滚动祖先（宿主的设置弹层内容区）；要是宿主自己也吸顶，
       * 这里会被压住——那就只能退回不吸顶，别硬加偏移量去猜。
       */
      probeFail: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.error,
        background: 'rgba(192,57,43,0.10)',
        color: T.error,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      rowMeta: { color: T.dim, fontSize: '11px', marginTop: '2px' },
      settingRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '10px 0',
        borderTop: '1px solid ' + T.border,
      },
      stat: {
        fontSize: '12px',
        color: T.text,
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid ' + T.border,
        whiteSpace: 'nowrap',
      },
})


/**
 * 面板的基础层：React、样式、基础组件、以及不依赖条目形状的工具。
 *
 * 这些在四个域里真的相同（`Switch` 不会因为管的是 MCP 行而变形）。协议相关的部分
 * （路径、传输、待保存键、求值对象）在 `panel-protocol.js` 或各包的 `client/protocol.js`。
 *
 * 拼接顺序：`client/prelude.js` → 本文件 → 协议层 → `client/panel.js`。
 */
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    /** 内置 pack 的 id。未绑定的工作区按它求值。 */
    const DEFAULT_PACK_ID = 'default'

/**
 * 排序档位的序。与 core 的 `RANK_ORDER` 逐字一致——浏览器半边走不了服务端模块，
 * 只能复制；`test/client.test.js` 逐档比对两边，漂移立刻红。
 */
const RANK_ORDER = {
  'explicit-on': 0,
  'explicit-off': 1,
  'follow-on': 2,
  'follow-off': 3,
}
    /**
     * 等 `workspaces` 快照到达的上限。
     *
     * 面板打开时宿主的 follow 流可能还没吐 baseline（`phase: 'pending'`）。等不到就
     * 按旧行为列全部目录：多列一个已删工作区是可撤销的观感问题，把整页绑定的目录
     * 清空会让用户以为配置丢了。
     */
    const WORKSPACE_SNAPSHOT_WAIT_MS = 1500
    /**
     * chip 的容器查询断点与两态交互样式。
     *
     * 宿主输入框底栏 `.row` 声明了 `container-type: inline-size`，并用
     * `@container (width <= 560px)` 控制这一带按钮的间距。chip 的字号与图标
     * 对齐官方控件后整体变宽，断点相应上调到 640px，仍与官方同步折叠。
     *
     * 用 CSS 容器查询而不是 JS 量宽：插槽把 chip 包在一个与它等宽的容器里，
     * 量父级永远偏小；往上找祖先又依赖具体层级，两种做法都会误判。
     *
     * hover 与 focus 只能写在 CSS 里：内联 style 表达不了伪类。两态各抄官方
     * 对应控件——默认态用 ModelSelect trigger 的 hover，绑定态用 PlanChip 的。
     *
     * **space-pack 的四域不再用它**（合并 chip 归外壳，用 `shell.js` 的 `SPACE_CSS`）；
     * 仍然在用它的包（`dsh-attachment-cleanup` 的浮层关闭按钮）走同一条共享层。
     * 删之前先看清楚谁在消费——这份 CSS 跨越了「四域」的边界。
     */
    const CHIP_CSS =
      '.dsh-space-pack-plugin-chip { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background: transparent; color: var(--dsw-alias-label-secondary, GrayText); font-weight: 400 }' +
      '.dsh-space-pack-plugin-chip[data-bound="true"] { border-color: transparent; background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); font-weight: 500 }' +
      '.dsh-space-pack-plugin-chip:hover { background: var(--dsw-alias-interactive-bg-hover) }' +
      '.dsh-space-pack-plugin-chip[data-bound="true"]:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.dsh-space-pack-plugin-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      '@container (max-width: 640px) { .dsh-space-pack-plugin-chip-text { display: none } }'

    /**
     * 面板按钮与待保存标记的样式。
     *
     * 尺寸抄官方设置页的行内操作按钮（`ModelsSection.module.css` 的
     * `.rowActions .secondaryButton`）：高 28px、左右 10px、12px 字、`--dsw-radius-sm`。
     * 颜色一律留在类里：内联写 `background` / `color` 会压掉 `:hover`（ui-baseline 红线 7）。
     *
     * 删除确认态抄官方的危险按钮：浅红底 + 红字，hover 用
     * `--dsw-alias-interactive-bg-hover-danger`。官方二次确认是弹窗，这里压成行内两段，
     * 所以只换底色与字重、不加描边；加重靠底色，靠描边会像被框住的一块错误。
     */
    /**
     * 待保存行的底色。
     *
     * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
     * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
     * 做法（pack 行就是浅底），也不会和任何文字抢位置。
     */
    const PENDING_BG =
      'color-mix(in srgb, var(--dsw-alias-state-business-tertiary, rgba(65,118,230,0.16)) 55%, transparent)'

    const PANEL_CSS =
      '.dsh-space-pack-plugin-btn { transition: background 120ms ease, border-color 120ms ease, color 120ms ease }' +
      '.dsh-space-pack-plugin-btn-secondary { border-color: var(--dsw-alias-border-l1, rgba(127,127,127,0.3)); background: transparent; color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-plugin-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }' +
      // 确认条上的次要按钮：无边框、浅灰底。照官方弹窗的「取消」——透明底 + 描边在浅色面板上
      // 会读成一条黑框，有底色才显得是按钮而不是一个框。
      '.dsh-space-pack-plugin-btn-quiet { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12)); color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-plugin-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-interactive-bg-hover)) }' +
      // 主操作：实心。官方弹窗的「保存」就是这个范式（`button-primary-fill` + `label-primary-foreground`）。
      '.dsh-space-pack-plugin-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff) }' +
      '.dsh-space-pack-plugin-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #33383f) }' +
      '.dsh-space-pack-plugin-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #c0392b) }' +
      '.dsh-space-pack-plugin-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.12)) }' +
      // 确认态照官方的 dangerButton：无边框，只换底色与字重。
      // 官方没有任何"加红描边"的危险按钮，那是我自己发明的，观感上像被框住的一块错误。
      '.dsh-space-pack-plugin-btn-danger[data-armed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.14)); color: var(--dsw-alias-state-error-primary, #c0392b); font-weight: 500 }' +
      '.dsh-space-pack-plugin-btn-danger[data-armed="true"]:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.22)) }' +
      '.dsh-space-pack-plugin-btn:disabled { opacity: 0.4; cursor: default }' +
      '.dsh-space-pack-plugin-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      /*
       * 可点行的底色与 hover 全走类。
       *
       * 这几行的底色原本是内联写的（当前项灰底 / 待保存浅蓝），内联会压掉 `:hover`
       * ——红线 7 那条坑。改成 `data-state` 交给 CSS，两种状态与 hover 才能共存。
       */
      '.dsh-space-pack-plugin-row { transition: background 120ms ease; cursor: pointer }' +
      '.dsh-space-pack-plugin-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)) }' +
      // 「当前」用一块**实心浅填充**，不是加深边框：边框只差一档，用户看不出哪一行是当前
      // （官方设置页左栏的选中项也是整块底色）。
      //
      // 20% 中灰——与官方「跟随系统」那张卡片的选中底同一个量级。别往深里调：这条规则
      // 很长一段时间没命中（选择器 `.dsh-space-pack-plugin-row` 与三域硬编码的 `dsh-<域>-pack-row`
      // 对不上），于是「看着不够明显」被误判成颜色太浅，一度加到 40%，整行发黑。
      // 2026-12-12 给那些行补了 `dsh-space-pack-plugin-row` 类之后，浅色就够看了。
      '.dsh-space-pack-plugin-row[data-state="current"] { background: rgba(127,127,127,0.2) }' +
      '.dsh-space-pack-plugin-row[data-state="pending"] { background: ' + PENDING_BG + ' }'

    const T = {
      text: 'var(--dsw-alias-label-primary, CanvasText)',
      dim: 'var(--dsw-alias-label-secondary, GrayText)',
      faint: 'var(--dsw-alias-label-tertiary, GrayText)',
      surface:
        'var(--dsw-alias-bg-layer-1, Canvas)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.35))',
      borderStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      // 不用 --dsw-alias-state-idle-primary：暗色主题下它解析成接近白色，
      // 与白色圆点叠成一条纯白胶囊，开/关完全看不出来。这里用固定的半透明灰，
      // 再给轨道加一圈内描边，暗色与亮色下都有轮廓。
      idle: 'rgba(127, 127, 127, 0.38)',
      error: 'var(--dsw-alias-state-error-primary, #c0392b)',
      warn: 'var(--dsw-alias-state-warning-primary, #b7791f)',
      onAccent: '#ffffff',
      /*
       * 开关配色照官方「反色」风格：开态轨道取前景色（暗色主题下是亮白），圆点取底色
       * （近黑）；关态轨道是中灰、圆点是浅圆点。反色在亮暗两套主题里都成立，
       * 也不依赖品牌色——品牌色在主题里存在与否不确定，撞色时开关就废了。
       */
      track: 'var(--dsw-alias-label-primary, #e6e6e6)',
      trackOff: 'rgba(127, 127, 127, 0.30)',
      knob: 'var(--dsw-alias-bg-layer-1, #111111)',
      knobOff: 'rgba(255, 255, 255, 0.92)',
      /*
       * 待保存行的底色。
       *
       * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
       * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
       * 做法（pack 行就是浅底），也不会和任何文字抢位置。
       */
      pendingBg: PENDING_BG,
      // 各包追加的样式键（见 client/prelude.js 的 T_EXTRA）。多数域没有，可省略。
      ...(typeof T_EXTRA === 'function' ? T_EXTRA() : {}),
    }

    const S = {
      title: { fontSize: '15px', fontWeight: 600, color: T.text },
      hint: { color: T.dim, fontSize: '12px', lineHeight: 1.6 },
      bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '14px 0 10px' },
      input: {
        flex: '1 1 200px',
        minWidth: '160px',
        padding: '6px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '13px',
      },
      // 分段控件照官方：容器不画整条外框，每个选项是各自独立的小按钮；
      // 选中项用浅底 + 更亮的文字，而不是整块品牌色——官方设置页就是这个观感，
      // 品牌色实心块在暗色主题下会盖掉周围所有信息。
      segment: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      segItem: (active) => ({
        padding: '4px 10px',
        cursor: 'pointer',
        borderRadius: '6px',
        // 选中态照官方设置页的分段控件，与外壳的域 tab（`SPACE_TAB_ACTIVE`）**同一套取值**：
        // 浅品牌底 + 品牌色文字 + 加粗。不用品牌色实心块（ui-baseline 红线 3）。
        //
        // 原先选中只表现为「深一点的灰边 + 22% 灰底」，而顶部域 tab 是浅蓝底——同一屏上
        // 两种写法，用户看不出分页按钮哪个是当前页。边框留 `transparent` 而不是去掉，
        // 否则选中/未选中差 1px，切换时整行会抖。
        border: '1px solid ' + (active ? 'transparent' : T.border),
        background: active ? 'var(--dsw-alias-state-business-tertiary)' : 'transparent',
        color: active ? 'var(--dsw-alias-state-business-primary)' : T.dim,
        fontWeight: active ? 500 : 400,
        fontSize: '12px',
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        transition: 'background 120ms ease, color 120ms ease, border-color 120ms ease',
      }),
      group: { borderRadius: '8px', border: '1px solid ' + T.border, marginBottom: '8px' },
      groupHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', cursor: 'pointer' },
      groupName: { fontWeight: 600, flex: '1 1 auto', color: T.text },
      badge: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.border,
        color: T.dim,
        whiteSpace: 'nowrap',
      },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '6px 10px 6px 22px',
        borderTop: '1px solid ' + T.border,
      },
      rowMain: { flex: '1 1 auto', minWidth: 0 },
      rowName: { fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: T.text },
      origin: {
        marginLeft: '6px',
        padding: '0 4px',
        fontSize: '10px',
        fontFamily: 'inherit',
        color: T.dim,
        border: '1px solid ' + T.border,
        borderRadius: '3px',
        whiteSpace: 'nowrap',
      },
      groupInput: {
        flex: '1 1 auto',
        minWidth: '80px',
        fontWeight: 600,
        fontSize: '13px',
        color: T.text,
        background: 'transparent',
        border: '1px solid ' + T.border,
        borderRadius: '4px',
        padding: '2px 6px',
      },
      rowDesc: { color: T.dim, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sw: (on, disabled) => ({
        width: '36px',
        height: '20px',
        borderRadius: '999px',
        border: 0,
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        background: on ? T.track : T.trackOff,
        position: 'relative',
        flex: '0 0 auto',
        transition: 'background 140ms ease',
      }),
      knob: (on) => ({
        position: 'absolute',
        top: '2px',
        left: on ? '18px' : '2px',
        width: '16px',
        height: '16px',
        borderRadius: '999px',
        background: on ? T.knob : T.knobOff,
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.28)',
        transition: 'left 140ms ease, background 140ms ease',
      }),
      /**
       * 行内操作按钮的尺寸与排布。颜色、hover、危险态全部在 `PANEL_CSS` 里——
       * 内联写 `background` / `color` 会压掉 CSS 的 `:hover`（ui-baseline 红线 7）。
       * 尺寸对齐官方设置页行内按钮：高 28px、左右 10px、12px 字、radius-sm。
       */
      btn: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 10px',
        borderWidth: '.5px',
        borderStyle: 'solid',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      /**
       * 底部停靠区：提示行 + 待保存条。贴住面板底边，内容再长也一直看得见。
       * 分隔线只在停靠区顶沿画一条，内部两行之间不再加线。
       */
      dock: {
        position: 'sticky',
        bottom: 0,
        zIndex: 20,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /** 提示行：警告色浅底，右侧一个关闭。 */
      noticeBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-state-warn-tertiary, rgba(245,158,11,0.14))',
      },
      /** 待保存条：不贴边，位置由 `dock` 决定。 */
      pendingBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 12px',
      },
      /** 弹层里的同一条：不贴边、不画分隔线，交给外层的 `bottomBar`。 */
      pendingInline: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flex: '1 1 auto',
        minWidth: 0,
      },
      /**
       * 弹层的底栏：左「关闭」右「待保存 + 撤销/保存」。
       * 「关闭」位置固定在最左：它一会儿在左一会儿在右，只会让人重新找一次按钮。
       */
      bottomBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginTop: '14px',
        paddingTop: '10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /*
       * 自绘下拉。原生 <select> 的弹出层由系统绘制，不跟主题：暗色下一点开是一块
       * 蓝底浮层，与官方设置页的语言选择器完全不是一个观感。这里改成按钮 + 浮层。
       */
      pickerTrigger: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        width: '100%',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '8px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.5,
        cursor: 'pointer',
        textAlign: 'left',
      },
      pickerLabel: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      pickerMenu: {
        position: 'absolute',
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 30,
        padding: '4px',
        borderRadius: '10px',
        border: '1px solid ' + T.border,
        background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, Canvas))',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
        maxHeight: '260px',
        overflowY: 'auto',
      },
      pickerItem: (active, hover) => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '6px 8px',
        borderRadius: '6px',
        fontSize: '12px',
        color: T.text,
        cursor: 'pointer',
        background: active || hover ? 'rgba(127, 127, 127, 0.18)' : 'transparent',
      }),
      error: { color: T.error, fontSize: '12px', marginBottom: '8px' },
      empty: { color: T.faint, padding: '12px 4px', fontSize: '12px' },
      /**
       * 需要用户注意但不阻断的提示（残留键、宿主能力缺失）。
       *
       * 与另外两包同形：浅黄底 + 黄字 + 描边。用 `S.hint` 代替它会让这类提示
       * 与普通说明文字长得一样，用户扫过去不会停。
       */
      probeWarn: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.warn,
        background: 'rgba(183,121,31,0.10)',
        color: T.warn,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      modalBack: {
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
      },
      modal: {
        width: 'min(560px, 92vw)',
        maxHeight: '78vh',
        // 下拉浮层要溢出弹层边缘，裁切会把它切掉一半；内容本来就短，不需要滚动。
        overflow: 'visible',
        background: T.surface,
        color: T.text,
        border: '1px solid ' + T.borderStrong,
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
        fontSize: '13px',
      },
      /**
       * 吸顶的区块标题。
       *
       * 分包页第二块有几百行，滚到中段时「包内开关：哪张 pack」早就滚出视口了，
       * 而这一块每一行都在往这张 pack 里写决定。标题跟着滚走等于让人盲改。
       * `top: 0` 相对最近的滚动祖先（宿主的设置弹层内容区）；要是宿主自己也吸顶，
       * 这里会被压住——那就只能退回不吸顶，别硬加偏移量去猜。
       */
      blockTitleSticky: {
        position: 'sticky',
        top: 0,
        zIndex: 5,
        padding: '6px 0',
        marginBottom: '6px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        fontSize: '12px',
        fontWeight: 600,
        color: T.text,
      },
      block: { marginTop: '16px', paddingTop: '12px', borderTop: '1px solid ' + T.border },
      blockTitle: { fontSize: '12px', fontWeight: 600, color: T.text, marginBottom: '6px' },
      packRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid ' + T.border,
        marginBottom: '6px',
      },
      path: { fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: T.dim, wordBreak: 'break-all' },
      /**
       * chip 的尺寸与排布。颜色、字重、hover、focus 全部在 `CHIP_CSS` 里。
       *
       * 尺寸对齐官方输入框右侧控件（ModelSelect trigger / PlanChip）：高 28px、
       * 字号 13px、圆角 `--dsw-radius-sm`（8px）。两态尺寸必须一致，否则绑定与
       * 解绑时 chip 会横向跳动。
       *
       * **space-pack 的四域不再用它**；`dsh-attachment-cleanup` 的浮层关闭按钮仍在用。
       */
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 8px',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '13px',
        lineHeight: '20px',
        cursor: 'pointer',
        maxWidth: '140px',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      },
      /**
       * 文字要能缩：`text-overflow` 在内联的 button 上不生效，
       * 必须落在真正被裁的那个 flex item 上，且 `min-width: 0` 才肯缩。
       */
      chipText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      // 各包追加的样式键（见 client/prelude.js 的 S_EXTRA）。多数域没有，可省略。
      ...(typeof S_EXTRA === 'function' ? S_EXTRA() : {}),
    }

    /**
     * 极小的可观测量。
     *
     * 设置页改的是持久化配置，槽位注册却发生在 `apply` 里，两者在 React 上没有
     * 父子关系，改完不会自动重挂；chip 在会话页、设置页在设置弹层里，同理。
     * 一个 set/subscribe 就够了，不引任何状态库。
     */
    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      return {
        read: () => value,
        set: (next) => {
          if (value === next) return
          value = next
          for (const listener of listeners) listener()
        },
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    /**
     * 跨组件共享的界面状态。
     *
     * `showChip` 由 `apply` 订阅：设置页拨动后立刻挂上或摘下槽位。
     * `chipName` 是 chip 上显示的 pack 名。
     */
    const env = {
      onChipChange: null,
      sessionId: undefined,
    }
    const chipName = createSignal(null)

    // CHIP_LABEL 来自 `client/prelude.js`：chip 上的缩写是各包对外的口径。

    // ---------- 基础组件 ----------

    /**
     * 策略文件的告警。
     *
     * 写入失败不再是错误信封：它和既有的读告警一样，跟着视图的 `warnings` 回来，
     * 所以面板得有一处能看见。默认折起只显示条数——正常情况一条都没有，出现时才
     * 占位置；展开才列出全文。
     */
    function Warnings(props) {
      const [open, setOpen] = useState(false)
      const list = Array.isArray(props.warnings) ? props.warnings : []
      if (list.length === 0) return null
      return h(
        'div',
        { style: { marginTop: '8px' } },
        h(
          'button',
          {
            type: 'button',
            'aria-expanded': open,
            style: { ...S.badge, cursor: 'pointer' },
            onClick: () => setOpen(!open),
          },
          (open ? '▾ ' : '▸ ') + list.length + ' 条告警',
        ),
        open
          ? h(
              'div',
              { style: { ...S.hint, marginTop: '4px' } },
              list.map((warning, index) => h('div', { key: index }, warning)),
            )
          : null,
      )
    }

    /** 残留键的种类标签。键空间不同，混着显示用户分不清是能力项还是组。 */
    // 残留键的种类名由各域给；没有残留键概念的域（model）可以不定义。
  const STALE_KIND_LABEL = {
    item: typeof STALE_ITEM_LABEL === 'string' ? STALE_ITEM_LABEL : '条目',
    group: '分组',
    assignment: '归属',
  }

    /**
     * 残留键的提示与清理入口。
     *
     * 与 plugin-pack 同形：默认折叠，展开后每个键一行，带种类与「出现在哪些 pack 里」，
     * 并给清理按钮。清理走待保存改动，用户能先试算看到要删多少条再决定落盘。
     */
    function StaleKeys(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (entries.length === 0) return null

      /** 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。 */
      const commandsFor = (entry) => {
        if (entry.kind === 'assignment') return [{ op: 'assign', name: entry.key, groupId: null }]
        if (entry.kind === 'group') {
          return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
        }
        return (entry.packs || []).map((packId) => ({ op: 'packItem', packId: packId, name: entry.key, value: null }))
      }

      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)

      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          entries.length + ' 个键在策略里、当前名册里没有。已保留不删（重新装回来时决定还在），也可以现在清掉：',
        ),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry) =>
            h(
              'div',
              {
                key: entry.kind + ':' + entry.key,
                style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, STALE_KIND_LABEL[entry.kind] || entry.kind),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.key,
              ),
              h(
                'span',
                { style: { ...S.hint, flex: '0 0 auto' } },
                Array.isArray(entry.packs) && entry.packs.length > 0 ? entry.packs.join('、') : '全局',
              ),
              h(Button, { variant: 'secondary', onClick: () => props.onClear(commandsFor(entry)) }, '清理'),
            ),
          ),
        ),
        h(
          'div',
          { style: { marginTop: '6px', display: 'flex', gap: '8px' } },
          collapsed
            ? h(Button, { variant: 'quiet', onClick: () => setOpen(!open) }, open ? '收起' : '展开全部 ' + entries.length + ' 个')
            : null,
          h(Button, { variant: 'quiet', onClick: () => props.onClear(entries.flatMap(commandsFor)) }, '清理全部 ' + entries.length + ' 个'),
        ),
      )
    }

    function Switch(props) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': props.on,
          title: props.title || (props.on ? '已开启' : '已关闭'),
          disabled: props.disabled,
          style: S.sw(props.on, props.disabled),
          onClick: props.disabled ? undefined : () => props.onChange(!props.on),
        },
        h('span', { style: S.knob(props.on) }),
      )
    }

    function Segmented(props) {
      return h(
        'div',
        { style: S.segment },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              style: S.segItem(props.value === option.value),
              onClick: () => props.onChange(option.value),
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 三态开关：开 / 关 / 跟随。
     *
     * 「跟随」必须是独立可点的第三个选项：显式关掉与「不表态」是两件事，
     * 用「点两次循环」或和「开」共用一个按钮都表达不出来。选中态沿用分段控件的
     * 浅底样式，不引新样式。
     */
    const TRI_STATE = [
      { value: 'on', label: '开', title: '显式打开（压过组）' },
      { value: 'off', label: '关', title: '显式关闭（压过组）' },
      { value: 'follow', label: '跟随', title: '不记录，按组与默认求值' },
    ]

    function triStateOf(value, allowInherit) {
      if (value === true) return 'on'
      if (value === false) return 'off'
      // default pack 没有上一层：未记录就是取内置缺省（开），显示成「开」而不是「跟随」。
      return allowInherit === false ? 'on' : 'follow'
    }

    function TriState(props) {
      // `default` 是求值链的终点，没有「跟随」可言；两态就够，多一个按钮反而让人
      // 以为还能往上找。
      const allowInherit = props.allowInherit !== false
      const active = triStateOf(props.value, allowInherit)
      const options = allowInherit ? TRI_STATE : TRI_STATE.filter((option) => option.value !== 'follow')
      return h(
        'div',
        { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', flex: '0 0 auto' } },
        options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              title: option.title,
              'aria-pressed': active === option.value,
              disabled: props.disabled,
              style: {
                ...S.segItem(active === option.value),
                /*
                 * 三态是这个面板里点得最多的控件。原来是 11px 字 + 2px 7px 内距，
                 * 热区只有 19px 高——比被抱怨"太小"的删除按钮还小一截。
                 * 高度按官方控件档位取 24px（一排三个，28 会显得笨重）。
                 */
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                height: '24px',
                padding: '0 10px',
                fontSize: '12px',
                lineHeight: '18px',
                opacity: props.disabled ? 0.45 : 1,
                cursor: props.disabled ? 'not-allowed' : 'pointer',
              },
              onClick: () => {
                if (props.disabled) return
                props.onChange(option.value === 'on' ? true : option.value === 'off' ? false : null)
              },
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 面板按钮。颜色全部在 `PANEL_CSS` 里，这里只给尺寸与语义。
     *
     * 尺寸抄官方设置页的行内操作按钮（28px 高、左右 10px、12px 字、radius-sm），
     * 比原来的裸文字热区大一倍以上——裸文字只有字号那么高，指针要精确压住才点得中。
     */
    function Button(props) {
      const variant = props.variant || (props.danger === true ? 'danger' : 'secondary')
      const className = 'dsh-space-pack-plugin-btn dsh-space-pack-plugin-btn-' + variant
      return h(
        'button',
        {
          type: 'button',
          disabled: props.disabled === true,
          className: className,
          style: { ...S.btn, ...(props.style || {}) },
          title: props.title || '',
          ref: props.innerRef,
          'data-armed': variant === 'danger' && props.armed === true ? 'true' : undefined,
          onClick: props.onClick,
        },
        props.children,
      )
    }

    /**
     * 删除的二次确认：第一次点变成「确认」（浅红底 + 红字），再点一次才执行。
     *
     * 不用弹窗：这类删除都发生在列表行里，弹窗要额外一次「关闭」动作；
     * 行内二次确认把成本压到一次点击，误点的代价只是多看一眼。
     * 进入确认态后 4 秒自动撤销，点别处也撤销，避免一直停在危险状态。
     *
     * 删除是唯一「点了就没了」的动作（不进待保存队列，见 ADR 0006），
     * 所以确认态必须比常态明显：文案换成「确认」、红字、浅红底。
     */
    function ConfirmButton(props) {
      const [armed, setArmed] = useState(false)
      const boxRef = useRef(null)
      const disabled = props.disabled === true
      useEffect(() => {
        if (!armed) return undefined
        const timer = setTimeout(() => setArmed(false), 4000)
        return () => clearTimeout(timer)
      }, [armed])
      useEffect(() => {
        if (!armed) return undefined
        const onDown = (event) => {
          const node = boxRef.current
          if (node && node.contains(event.target)) return
          setArmed(false)
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [armed])
      return h(
        Button,
        {
          danger: true,
          armed: armed,
          disabled: disabled,
          innerRef: boxRef,
          style: props.style,
          title: armed ? '再点一次确认删除' : props.title || '',
          onClick: (event) => {
            event.stopPropagation()
            if (disabled) return
            if (!armed) {
              setArmed(true)
              return
            }
            setArmed(false)
            props.onConfirm()
          },
        },
        armed ? props.confirmLabel || '确认' : props.label || '删除',
      )
    }

    /**
     * 面板内输入框的 Esc 只作用于输入框自己，不冒泡。
     *
     * 宿主的设置弹层把 Esc 当「关闭面板」：改名途中按 Esc 想反悔，
     * 结果整个面板关掉，改了一半的名字也一起没了。
     */
    function stopEscape(event) {
      if (event.key === 'Escape') event.stopPropagation()
    }

    /** 每条命令命中哪一格状态。同键后写覆盖，队列里永远只有最后一次取值。 */
    /**
     * 待保存期间的组名回溯表：组 id → 改动前的名字。
     *
     * 冻结的是「排序键」，不是视图。组 id 与行键都不变，只有分组名要回溯——否则改完名
     * 的那一组会立刻跳到新位置，下一次点击就落在别的组上。也不能用 `base` 的数组位置
     * 当序：列表平时按名字排，两者顺序本来就不同，那样一进待保存状态反而会重排一次。
     *
     * `frozen` 为 false 时返回空表，调用方按当前名字排即可。
     */
    function frozenGroupNames(base, frozen) {
      const map = new Map()
      if (!frozen) return map
      const groups = base && base.groups && Array.isArray(base.groups.groups) ? base.groups.groups : []
      for (const group of groups) {
        if (group && typeof group.id === 'string') map.set(group.id, group.name)
      }
      return map
    }

    function createQueue(keyOf) {
      let entries = []
      let uid = 0

      const set = (next) => {
        entries = next
        return next
      }

      return {
        get entries() {
          return entries
        },
        get count() {
          return entries.length
        },
        /** 被改动命中的键，供行渲染标出「这一行还没保存」。 */
        keys() {
          const set = new Set()
          for (const entry of entries) if (entry.key !== null) set.add(entry.key)
          return set
        },
        commands() {
          return entries.map((entry) => entry.command)
        },
        push(commands) {
          const list = Array.isArray(commands) ? commands : [commands]
          const next = entries.slice()
          for (const command of list) {
            const key = keyOf(command)
            if (key !== null) {
              for (let index = next.length - 1; index >= 0; index -= 1) {
                if (next[index].key === key) next.splice(index, 1)
              }
            }
            uid += 1
            next.push({ id: uid, key: key, command: command })
          }
          return set(next)
        },
        undo() {
          return set(entries.slice(0, -1))
        },
        discard() {
          return set([])
        },
        /** 换一个新引用但内容不变：删除是另一条写盘路径，队列没变也要重算一次试算。 */
        touch() {
          return set(entries.slice())
        },
        /** 丢掉命中 predicate 的命令，返回丢掉的条数。 */
        drop(predicate) {
          const victims = entries.filter((entry) => predicate(entry.command))
          if (victims.length === 0) return 0
          set(entries.filter((entry) => !predicate(entry.command)))
          return victims.length
        },
      }
    }

    /**
     * 待保存改动。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     *
     * 这里只剩两件需要 React 的事：试算的世代号与提交。队列规则全在 `createQueue`，
     * 因此可以脱离渲染直接测。
     */
    function usePending(options) {
      const queueRef = useRef(null)
      if (queueRef.current === null) queueRef.current = createQueue(pendingKey)
      const queue = queueRef.current
      const [entries, setEntries] = useState(queue.entries)
      const [preview, setPreview] = useState({ data: null, loading: false, error: null })
      const seq = useRef(0)
      const latest = useRef(options)
      latest.current = options

      useEffect(() => {
        if (entries.length === 0) {
          // 队列空了就让上一次在途的试算作废，避免它的响应把视图改回「有改动」。
          seq.current += 1
          setPreview({ data: null, loading: false, error: null })
          return
        }
        const mine = (seq.current += 1)
        setPreview((prev) => ({ data: prev.data, loading: true, error: null }))
        latest.current.preview(queue.commands()).then(
          (data) => {
            if (mine === seq.current) setPreview({ data: data, loading: false, error: null })
          },
          (error) => {
            if (mine === seq.current) {
              setPreview((prev) => ({ data: prev.data, loading: false, error: String(error.message || error) }))
            }
          },
        )
      }, [entries])

      /** 把队列的新数组交给 React：队列自己同步持有同一份，事件回调里读到的永远是最新。 */
      const apply = useCallback((next) => {
        setEntries(next)
        return next
      }, [])

      const push = useCallback((commands) => apply(queue.push(commands)), [apply, queue])
      const undo = useCallback(() => apply(queue.undo()), [apply, queue])
      const discard = useCallback(() => apply(queue.discard()), [apply, queue])
      const refresh = useCallback(() => apply(queue.touch()), [apply, queue])

      const resetPreview = useCallback(() => {
        seq.current += 1
        setPreview({ data: null, loading: false, error: null })
      }, [])

      const drop = useCallback(
        (predicate) => {
          const dropped = queue.drop(predicate)
          if (dropped > 0) apply(queue.entries)
          return dropped
        },
        [apply, queue],
      )

      const commit = useCallback(async () => {
        const commands = queue.commands()
        if (commands.length === 0) return true
        try {
          const data = await latest.current.apply(commands)
          apply(queue.discard())
          latest.current.onApplied(data)
          return true
        } catch (error) {
          setPreview((prev) => ({ ...prev, error: String(error.message || error) }))
          return false
        }
      }, [apply, queue])

      const keys = useMemo(() => queue.keys(), [entries, queue])

      return {
        entries: entries,
        keys: keys,
        preview: preview,
        push: push,
        undo: undo,
        discard: discard,
        drop: drop,
        refresh: refresh,
        resetPreview: resetPreview,
        commit: commit,
        count: entries.length,
      }
    }

    /** 停靠区上方那一行提示：说清楚发生了什么，给一个关掉它的入口。 */
    function NoticeBar(props) {
      return h(
        'div',
        { style: S.noticeBar },
        h(
          'span',
          {
            style: {
              ...S.hint,
              flex: '1 1 auto',
              minWidth: 0,
              color: 'var(--dsw-alias-state-warn-label, #b7791f)',
            },
          },
          props.text,
        ),
        h(Button, { variant: 'quiet', onClick: props.onClose, title: '关闭提示' }, '关闭'),
      )
    }

    /** 底部待保存条：左计数与错误，右「撤销 / 放弃全部 / 保存」。 */
    function PendingBar(props) {
      if (props.count === 0) return null
      const busy = props.busy === true
      // 设置页里贴住底边（内容很长，要一直看得见）；弹层里不贴，由外层底栏排布。
      const inline = props.inline === true
      const style = inline ? S.pendingInline : S.pendingBar
      return h(
        'div',
        { style: style },
        // 弹层里「关闭」占住最左，这里先把空位弹开，让文字与按钮一起靠右。
        inline ? h('span', { key: 'spacer', style: { flex: '1 1 auto' } }) : null,
        h(
          'span',
          {
            style: { ...S.hint, flex: inline ? '0 0 auto' : '1 1 auto', color: props.error ? T.error : undefined },
          },
          props.error ? '未保存：' + props.error : '已改 ' + props.count + ' 项，尚未保存',
        ),
        h(Button, { variant: 'quiet', onClick: props.onUndo, disabled: busy }, '撤销'),
        // 只有一项时「撤销」与「放弃全部」做的是同一件事，多一个按钮只是多一次选择。
        props.count > 1
          ? h(Button, { variant: 'quiet', onClick: props.onDiscard, disabled: busy }, '放弃全部')
          : null,
        h(Button, { variant: 'primary', onClick: props.onCommit, disabled: busy }, busy ? '保存中…' : '保存'),
      )
    }

    function Chevron() {
      return h(
        'svg',
        {
          width: 10,
          height: 10,
          viewBox: '0 0 10 10',
          'aria-hidden': true,
          style: { flex: '0 0 auto', opacity: 0.65 },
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
     * `options` 是 `[{ value, label }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */
    function Picker(props) {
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
          h(Chevron),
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
                    style: S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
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

    // ---------- 宿主与求值 ----------

    /**
     * 取 `ctx.remote`。
     *
     * 服务是否在 `ctx` 上由 `inject` 决定：声明了才可能有值。但 `ctx.get` 对取不到
     * 的已声明服务是**抛错**而不是返回 undefined，所以探测必须包 try/catch——
     * 这一行漏了会让整个 client 模块加载失败，桌面端直接起不来。
     * 取不到就退化成 `remote: null`：工作区页会空着（目录清单就来自 `remote`），
     * 其它页照常工作。
     */
    function createHost(ctx) {
      let remote = null
      try {
        remote = (ctx && ctx.remote) || null
      } catch {
        remote = null
      }
      if (remote === null || !remote.session) {
        try {
          const session = typeof ctx.get === 'function' ? ctx.get('remote.session') : undefined
          if (session) remote = { session: session }
        } catch {
          // 取不到就保持 null。
        }
      }
      return { ctx: ctx, remote: remote, workspaces: workspacesServiceOf(ctx) }
    }

    /**
     * 取宿主的 `workspaces` 服务（`dsh-api-workspace-controller` 注册的那个）。
     *
     * 不进 `inject`：声明了它，没有这个服务的宿主就永远不调用 `apply`，整个面板跟着
     * 消失。Cordis 的 `ctx.get` 明说不要求 inject（「Read a service from the store
     * without the inject requirement」），取不到返回 undefined。因此这里是可选能力，
     * 降级方向是「按旧行为多列几个目录」，不是「清空整页」。
     */
    function workspacesServiceOf(ctx) {
      let service = null
      try {
        service = (ctx && ctx.workspaces) || null
      } catch {
        service = null
      }
      if (service === null || !service.list) {
        try {
          const found = typeof ctx.get === 'function' ? ctx.get('workspaces') : undefined
          if (found) service = found
        } catch {
          // 取不到就当宿主没有这个服务。
        }
      }
      return service && service.list ? service : null
    }

    /**
     * 工作区键归一，必须与服务端 `normalizeCwd` 逐字节一致：
     * 反斜杠转正斜杠、去尾斜杠、Windows 下转小写、盘符根保留尾斜杠（`c:/`）。
     * 这里只用它回读 `bindings`；发出去的 cwd 保持原样，由服务端自己归一。
     */
    function normalizeCwd(cwd) {
      if (typeof cwd !== 'string') return null
      const trimmed = cwd.trim()
      if (trimmed === '') return null
      let unified = trimmed.replace(/\\/gu, '/')
      if (isWindows()) unified = unified.toLowerCase()
      if (unified.length > 1) {
        const stripped = unified.replace(/\/+$/u, '')
        if (stripped === '') return '/'
        return /^[a-z]:$/iu.test(stripped) ? stripped + '/' : stripped
      }
      return unified
    }

    /**
     * 绑定命令的待保存键。
     *
     * 服务端按归一化后的 cwd 落盘，所以「这一行有没有未保存改动」也必须按归一化后的
     * cwd 查。两边各写一遍时 Windows 上必然不等（`C:\\x` vs `c:/x`），
     * 待保存标记永不出现。
     */
    function bindKeyOf(cwd) {
      const key = normalizeCwd(cwd)
      return 'bind:' + (key === null ? cwd : key)
    }

    function isWindows() {
      try {
        if (typeof process !== 'undefined' && process && typeof process.platform === 'string') {
          return process.platform === 'win32'
        }
      } catch {
        // 浏览器里没有 process。
      }
      try {
        return typeof navigator !== 'undefined' && /windows/i.test(String(navigator.userAgent || ''))
      } catch {
        return false
      }
    }

    /** 读绑定：先精确匹配；历史键大小写不同时再比一次小写。 */
    function bindingOf(bindings, cwd) {
      if (!bindings || !bindings.bindings) return null
      const key = normalizeCwd(cwd)
      if (key === null) return null
      const exact = bindings.bindings[key]
      if (typeof exact === 'string') return exact
      const lower = key.toLowerCase()
      for (const candidate of Object.keys(bindings.bindings)) {
        if (candidate.toLowerCase() === lower) return bindings.bindings[candidate]
      }
      return null
    }

    function hasPack(packs, id) {
      if (typeof id !== 'string') return false
      for (const pack of packs || []) {
        if (pack.id === id) return true
      }
      return false
    }

    function packById(packs, id) {
      if (!Array.isArray(packs)) return null
      for (const pack of packs) {
        if (pack.id === id) return pack
      }
      return packs.length > 0 ? packs[0] : null
    }

    function defaultPackOf(packs) {
      for (const pack of packs || []) {
        if (pack.id === DEFAULT_PACK_ID) return pack
      }
      return null
    }

    /**
     * 名册的显示序。
     *
     * 服务端已按名字排好（`default` 恒置顶），这里只在待保存期间覆盖成改动前的 id 序：
     * 改名会让那张 pack 立刻跳到新位置，下一次点击就落在别的 pack 上——与分组、行
     * 同一条规则。新建的 pack 不在改动前的序里，落到末尾，同档沿用服务端的名字序
     * （`Array.prototype.sort` 稳定）。
     */
    function packLabel(pack) {
      if (pack === null || pack === undefined) return ''
      return pack.builtin === true || pack.id === DEFAULT_PACK_ID ? '默认' : pack.name
    }

    /**
     * 分包页读的是**选中那张 pack 的原始记录**，不是工作区求值链。
     *
     * 两者不是一回事：服务端行上的 `itemWorkspace` / `rank` 按**工作区绑定的** pack
     * 算，而分包页让用户逐张编辑 pack——选中哪张由本地状态决定，服务端不知道。
     * 拿绑定 pack 的结论渲染分包页，结果是每张 pack 都显示成同一份值：默认 pack 里
     * 显式关掉的项显示成「开」，其余 pack 全部显示成「跟随」，排序也退化成按名字。
     *
     * 这里只做「读原始记录 + 算档位」，不碰求值链：链（`pack.items ?? pack.groups ??
     * default.items ?? default.groups ?? true`）仍由服务端算，行上的 `open` 就是它。
     */
    function packRankOf(explicit, isDefault, landing) {
      if (explicit === true) return 'explicit-on'
      if (explicit === false) return 'explicit-off'
      if (isDefault) return 'explicit-on'
      return landing ? 'follow-on' : 'follow-off'
    }

    function groupIdOf(row) {
      return row.groupId || null
    }

    function groupNameOf(groups, groupId) {
      for (const group of groups || []) {
        if (group.id === groupId) return group.name
      }
      return '未分组'
    }

    /**
     * `ui` 段。
     *
     * 服务端一定有 `ui`；旧面板靠 `policy` 投影兜底的那条分支随兼容层一起删掉了。
     */
    function compareCwd(left, right) {
      const order = left.localeCompare(right, 'zh', { numeric: true, sensitivity: 'base' })
      return order !== 0 ? order : left < right ? -1 : left > right ? 1 : 0
    }

    /**
     * 仍注册的工作区路径（归一化后）；`null` 表示拿不到权威来源。
     *
     * 权威来源是宿主的 `workspaces` 服务。删除工作区只删注册，目录与 Session 都留着
     * （上游 `dsh-api-workspace-controller` 的 `delete` 注释原文：Delete one
     * Workspace registration without deleting its directory or Sessions），所以会话列表
     * 里仍然带着它的 cwd。只看会话列表，工作区页就会把已删的工作区一直列着。
     *
     * 返回 `null` 表示拿不到权威来源，调用方据此退回「不过滤」：宿主没有这个服务、
     * 快照报错、或等不到首帧（见 WORKSPACE_SNAPSHOT_WAIT_MS）。报错不跟着等——
     * 那种情况不会再来一封「好了」，等满超时只会让面板白白卡住。
     */
    async function registeredWorkspacePaths(host) {
      const service = host && host.workspaces ? host.workspaces : workspacesServiceOf(host && host.ctx)
      const source = service && service.list ? service.list : null
      if (source === null) return null
      const immediate = workspaceSnapshotOf(source)
      if (!immediate.pending) return immediate.paths
      if (typeof source.subscribe !== 'function' || typeof setTimeout !== 'function') return null
      return await new Promise((resolve) => {
        let settled = false
        let unsubscribe = () => {}
        let timer = null
        const finish = (value) => {
          if (settled) return
          settled = true
          try {
            unsubscribe()
          } catch {
            // 退订失败不影响结论。
          }
          if (timer !== null) clearTimeout(timer)
          resolve(value)
        }
        timer = setTimeout(() => finish(null), WORKSPACE_SNAPSHOT_WAIT_MS)
        try {
          const off = source.subscribe(() => {
            const next = workspaceSnapshotOf(source)
            if (!next.pending) finish(next.paths)
          })
          if (typeof off === 'function') unsubscribe = off
        } catch {
          finish(null)
          return
        }
        // subscribe 可能同步把快照推到就绪；也可能在订阅前就已经到了。
        const after = workspaceSnapshotOf(source)
        if (!after.pending) finish(after.paths)
      })
    }

    /**
     * 一份快照的读法：`{ pending: true }` 表示还没到、值得等；
     * 否则 `{ pending: false, paths }`，`paths` 为 `null` 说明这个来源没法用。
     */
    function workspaceSnapshotOf(source) {
      let snapshot = null
      try {
        snapshot = typeof source.getSnapshot === 'function' ? source.getSnapshot() : null
      } catch {
        return { pending: false, paths: null }
      }
      if (!snapshot || snapshot.state === 'error') return { pending: false, paths: null }
      if (snapshot.state !== 'idle' || snapshot.phase !== 'ready') return { pending: true, paths: null }
      const paths = new Set()
      for (const item of Array.isArray(snapshot.items) ? snapshot.items : []) {
        const key = normalizeCwd(item && item.path)
        if (key !== null) paths.add(key)
      }
      return { pending: false, paths: paths }
    }

    /**
     * 已知工作区：从会话列表里取 cwd，排除子代理会话，只留仍注册的工作区，按路径去重排序。
     *
     * 不截断：工作区页要能管理全部绑定，第 31 个目录不能从管理页消失。同一目录的
     * 多种写法按 `updatedAt` 取最近更新的那条，展示序只由路径决定。取不到会话时
     * 返回空列表——面板仍能编辑 pack，只是工作区清单读不到，其它页照常。
     *
     * 「仍注册」这一步不能省：删掉一个工作区之后，它的 Session 仍在磁盘上，
     * 于是它的 cwd 每次都会作为一行冒出来（见 `registeredWorkspacePaths`）。
     * 绑定表里残留的键不进清单，见 ADR-0026。
     */
    async function listWorkspaceCwds(host) {
      const session = host && host.remote ? host.remote.session : null
      if (!session || typeof session.list !== 'function') return []
      let result
      try {
        result = await session.list({})
      } catch {
        return []
      }
      if (!result || result.ok !== true) return []
      const registered = await registeredWorkspacePaths(host)
      const items = result.value && Array.isArray(result.value.items) ? result.value.items : []
      const roots = items.filter(
        (item) => item && typeof item.cwd === 'string' && item.cwd !== '' && item.origin !== 'subagent',
      )
      roots.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      const cwds = []
      const seen = {}
      for (const item of roots) {
        const key = normalizeCwd(item.cwd)
        if (key === null || seen[key] === true) continue
        if (registered !== null && !registered.has(key)) continue
        seen[key] = true
        cwds.push(item.cwd)
      }
      return cwds.sort((a, b) => compareCwd(normalizeCwd(a), normalizeCwd(b)))
    }


/**
 * 面板的协议层：路径、传输、待保存键、求值对象。
 *
 * 这一层是各包**本来就不一样**的地方——API 路径、命令集、被管理的条目形状。
 * 四个域真正相同的是组件与展示逻辑，那在 `panel-base.js` 里（见 ADR-0017）。
 *
 * 包可以提供自己的 `client/protocol.js` 覆盖这一份；构建器优先用它。
 */

    /**
     * 写盘成功（非 dryRun）后调用一次的钩子；由面板在自己的 `apply(ctx)` 里接线，
     * 例如 space-pack 的四域用它通知外壳重读摘要。不赋值即无操作。
     */
    let onWriteCommitted = null

    const PATHS = {
      global: '/api/plugin-pack/global',
      workspace: '/api/plugin-pack/workspace',
      apply: '/api/plugin-pack/apply',
    }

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
    }

    // ---------- 样式 ----------

    /**
     * 颜色一律取宿主主题 token。
     *
     * 宿主的真实前缀是 `--dsw-`（不是 `--dsh-`），且全部 token 都要求浅色与深色两套取值，
     * 底色用 `--dsw-alias-bg-layer-1`，不用 `--dsw-alias-bg-overlay`：后者在暗色主题下
 * 绑定的是 neutral-bluish-700（中灰），弹窗会比页面亮一大截；后者是给「半透明浮层」
 * 用的，语义也不是卡片底。layer-1 与页面同色，界线交给边框与阴影。
     * 弹窗优先用它，弹层才与它自绘的浮层同色。
     */

    function pendingKey(command) {
      switch (command.op) {
        case 'packItem':
          return 'packItem:' + command.packId + ':' + command.name
        case 'packGroup':
          return 'packGroup:' + command.packId + ':' + command.groupId
        case 'bind':
          // 与渲染处的查询键同源：服务端按归一化后的 cwd 落盘，渲染也按归一化后的
          // cwd 查。两边各写一遍时 Windows 上必然不等，待保存标记永不出现。
          return bindKeyOf(command.cwd)
        case 'assign':
          return 'assign:' + command.name
        case 'renamePack':
          return 'renamePack:' + command.packId
        case 'renameGroup':
          return 'renameGroup:' + command.groupId
        default:
          // 新建、复制与删除没有可覆盖的目标：每条都是独立一次决定。
          return null
      }
    }

    /**
     * 待保存改动（见 ADR 0006）。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链（根术语表「生效视图」）。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     */
    /**
     * 待保存队列的纯部分：只有条目数组与键规则，不碰 React（见 ADR 0006）。
     *
     * `keyOf` 决定「同键后写覆盖」：键不为 null 时先删掉同键的旧条目再追加；新建与
     * 删除这类没有可覆盖目标的命令键为 null，每条都独立存在。
     *
     * 每次变更都换一个新数组：试算 effect 靠引用变化重跑。
     */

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

    /** 内置 pack 的显示名。数据里仍是 `default`，不写盘，也不参与重名校验。 */

    function packItemOf(pack, name) {
      if (pack === null || pack === undefined || !pack.items) return null
      // hasOwn：`items['toString']` 会拿到原型上的函数，被当成「用户设过这个键」。
      if (!Object.hasOwn(pack.items, name)) return null
      const value = pack.items[name]
      return typeof value === 'boolean' ? value : null
    }

    /** 选中 pack 里这一组的显式值；没有键返回 null（跟随）。 */
    function packGroupOf(pack, groupId) {
      if (pack === null || pack === undefined || !pack.groups || groupId === null || groupId === undefined) return null
      if (!Object.hasOwn(pack.groups, groupId)) return null
      const value = pack.groups[groupId]
      return typeof value === 'boolean' ? value : null
    }

    /**
     * 这一项在选中 pack 里「跟随」时会落到哪。
     *
     * 与 `effective.ts` 的 `landing` 同一条规则，只是把「工作区绑定的 pack」换成
     * 「选中的 pack」：先看这张 pack 的组记录，再走 default 层的项、组，最后内置缺省开。
     */
    function landingOf(pack, defaultPack, name, groupId) {
      const byGroup = packGroupOf(pack, groupId)
      if (byGroup !== null) return byGroup
      const byItem = packItemOf(defaultPack, name)
      if (byItem !== null) return byItem
      const defaultGroup = packGroupOf(defaultPack, groupId)
      if (defaultGroup !== null) return defaultGroup
      return true
    }

    /**
     * 分包页的排序档位。
     *
     * 与 core 的 `rankOf` 同一条规则，输入换成「选中 pack 的显式记录」。名字带 `pack`
     * 前缀是为了与工作区那条链区分：`scripts/check-panels.mjs` 禁止客户端再写一遍
     * `rankOf`，挡的是工作区求值链回潮，不是这里。
     */

    function uiOf(view) {
      if (!view) return null
      if (view.ui) return view.ui
      return { [SHOW_OFFICIAL_FIELD]: false, ...UI_DEFAULTS }
    }

    /**
     * 工作区清单的比较键：归一化后的路径。大小写不敏感、数字按自然序
     * （`proj2` 在 `proj10` 前），中文目录按拼音。
     *
     * 清单是全局的：排序与当前会话、当前目录无关，同一批目录每次排成同一个序。
     */


/**
 * 本包的面板业务面：三页的内容、chip 的内容、以及 `apply` 的装配。
 *
 * 它不是可直接加载的文件——构建器把 `client/prelude.js` 与
 * `scripts/client-shared/panel-base.js` 拼在它前面，再套上 `window.__ModuleLoader__.load`
 * 的外壳，产出 `client/client.js`（见 ADR-0017）。
 */

    const PANEL_ID = 'plugin-pack'
    const CHIP_ID = 'plugin-pack-chip'
    const MODAL_ID = 'plugin-pack-chip-modal'
    const TITLE = 'Plugin Pack'
    /** 外壳注册设置页分区时读它；组件本身留在本域闭包里。 */
    let __settingsView = null
    /** 外壳渲染合并弹层时把本域的 host 交出去（只有 model 的弹层用它）。 */
    let __chipHost = null

    const SECTION_TITLE = { official: '官方', profile: '第三方' }

    function ConfirmDialog(props) {
      if (!props.open) return null
      const names = Array.isArray(props.names) ? props.names : []
      const shown = names.slice(0, 40)
      const accept = () => {
        const run = props.onConfirm
        props.onCancel()
        if (run) run()
      }
      return h(
        'div',
        { style: S.modalBack, onClick: props.onCancel },
        h(
          'div',
          { style: S.modal, onClick: (event) => event.stopPropagation() },
          h('div', { style: S.title }, props.title || '请确认'),
          props.message ? h('div', { style: { ...S.hint, marginTop: '6px' } }, props.message) : null,
          names.length > 0 ? h('div', { style: S.confirmNames }, shown.join('\n')) : null,
          names.length > 40
            ? h('div', { style: { ...S.hint, marginTop: '4px' } }, '…等 ' + names.length + ' 项')
            : null,
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' } },
            h('button', { type: 'button', style: S.button(false), onClick: props.onCancel }, '取消'),
            h('button', { type: 'button', style: S.button(true), onClick: accept }, props.confirmLabel || '确认'),
          ),
        ),
      )
    }

    /** 残留键的种类标签。键空间不同，混着显示用户分不清是包还是组。 */

    /**
     * 残留键的提示与清理入口。
     *
     * 默认折叠：包名本来就长（@dreanzy/dsh-plugin-pack 一条就 30 字），十条平铺会把
     * 面板撑满。展开后每个键一行，带种类与「出现在哪些 pack 里」，并给清理按钮。
     *
     * 清理走待保存改动而不是当场写盘：它和开关一样是「攒着一起保存」的语义，
     * 用户能先试算看到要删多少条，再决定要不要落盘。
     */
    function StaleKeysNotice(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (entries.length === 0) return null

      /** 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。 */
      const commandsFor = (entry) => {
        if (entry.kind === 'assignment') return [{ op: 'assign', name: entry.key, groupId: null }]
        if (entry.kind === 'group') {
          return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
        }
        return (entry.packs || []).map((packId) => ({ op: 'packItem', packId: packId, name: entry.key, value: null }))
      }

      const clearOne = (entry) => props.onClear(commandsFor(entry))
      const clearAll = () => props.onClear(entries.flatMap(commandsFor))

      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)

      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          entries.length + ' 个键在策略里、当前名册里没有。已保留不删（重新装回来时决定还在），也可以现在清掉：',
        ),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry) =>
            h(
              'div',
              {
                key: entry.kind + ':' + entry.key,
                style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, STALE_KIND_LABEL[entry.kind] || entry.kind),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.key,
              ),
              h(
                'span',
                { style: { ...S.hint, flex: '0 0 auto' } },
                Array.isArray(entry.packs) && entry.packs.length > 0 ? entry.packs.join('、') : '全局',
              ),
              h(
                'button',
                { type: 'button', style: S.action, onClick: () => clearOne(entry) },
                '清理',
              ),
            ),
          ),
        ),
        h(
          'div',
          { style: { marginTop: '6px', display: 'flex', gap: '8px' } },
          collapsed
            ? h(
                'button',
                { type: 'button', style: S.action, onClick: () => setOpen(!open) },
                open ? '收起' : '展开全部 ' + entries.length + ' 个',
              )
            : null,
          h('button', { type: 'button', style: S.action, onClick: clearAll }, '清理全部 ' + entries.length + ' 个'),
        ),
      )
    }

    /**
     * 策略文件告警：读侧降级（坏文件、缺字段）与写侧拒写（读不出来、内容坏、命令被拒）都在这一处，默认折叠。
     *
     * 首要信息只是「有几条」，但写失败的原因必须能展开看到：只显示一句摘要时，
     * 「点了保存却没生效」在界面上找不到任何解释。样式沿用 probeWarn + hint + badge。
     */
    function WarningsNotice(props) {
      const [open, setOpen] = useState(false)
      const all = (Array.isArray(props.warnings) ? props.warnings : []).filter(
        (line) => typeof line === 'string' && line !== '',
      )
      if (all.length === 0) return null
      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          '策略文件有告警 ',
          h('span', { style: S.badge }, all.length + ' 条'),
        ),
        open
          ? h(
              'div',
              { style: { marginTop: '4px' } },
              all.map((line, index) =>
                h(
                  'div',
                  { key: 'warn-' + index, style: { ...S.hint, marginTop: '2px', wordBreak: 'break-word' } },
                  line,
                ),
              ),
            )
          : h('div', { style: { ...S.hint, marginTop: '4px', wordBreak: 'break-word' } }, all[0] + (all.length > 1 ? ' …' : '')),
        all.length > 1
          ? h(
              'button',
              { type: 'button', style: { ...S.action, marginTop: '6px' }, onClick: () => setOpen(!open) },
              open ? '收起' : '展开全部 ' + all.length + ' 条',
            )
          : null,
      )
    }


    function itemKey(row) {
      return row && typeof row.pkg === 'string' ? row.pkg : ''
    }

    /**
     * 「开关没完全达到预期」的提示：已拦截但仍可见、真正关不掉、认不出归属。
     *
     * 已拦截的工具安全上不可调用，只余 schema 占位；真正关不掉的连调用也拦不住，
     * 必须用更重的告警区分。孤儿则是任何插件开关都管不到。
     */
    function OwnershipNotices(props) {
      const stuck = Array.isArray(props.stuck) ? props.stuck : []
      const guarded = Array.isArray(props.guarded) ? props.guarded : []
      const orphans = Array.isArray(props.orphanTools) ? props.orphanTools : []
      if (stuck.length === 0 && guarded.length === 0 && orphans.length === 0) return null
      return h(
        'div',
        null,
        stuck.length > 0
          ? h(
              'div',
              { style: S.probeWarn },
              stuck.length +
                ' 个工具关不掉：掩码覆盖不到它们，本会话也没有可用的执行守卫，模型此刻仍可调用。',
              h(
                'div',
                { style: { ...S.hint, marginTop: '4px', wordBreak: 'break-word' } },
                stuck.join('、'),
              ),
            )
          : null,
        guarded.length > 0
          ? h(
              'div',
              { style: { ...S.probeWarn, marginTop: stuck.length > 0 ? '6px' : '0' } },
              guarded.length +
                ' 个工具仍会出现在模型清单里，但调用已被执行守卫（guard）拦截，实际不可用：',
              h(
                'div',
                { style: { ...S.hint, marginTop: '4px', wordBreak: 'break-word' } },
                guarded.join('、'),
              ),
            )
          : null,
        orphans.length > 0
          ? h(
              'div',
              { style: { ...S.probeWarn, marginTop: stuck.length > 0 || guarded.length > 0 ? '6px' : '0' } },
              orphans.length + ' 个工具认不出归属，任何插件开关都管不到它们：',
              h(
                'div',
                { style: { ...S.hint, marginTop: '4px', wordBreak: 'break-word' } },
                orphans.join('、'),
              ),
            )
          : null,
      )
    }

    /** 行上的「N 个关不掉」角标；该插件没有关不掉的工具时返回 null。 */
    function StuckBadge(props) {
      const names = Array.isArray(props.names) ? props.names : []
      if (names.length === 0) return null
      return h(
        'span',
        { style: S.badgeWarn, title: '这些工具关不掉，仍对模型可见：' + names.join('、') },
        names.length + ' 个关不掉',
      )
    }

    /** 行上的「N 个已拦截」中性角标：仍可见但调用会被 guard 拒绝。 */
    function GuardedBadge(props) {
      const names = Array.isArray(props.names) ? props.names : []
      if (names.length === 0) return null
      return h(
        'span',
        { style: S.badge, title: '这些工具仍对模型可见，但调用会被执行守卫拦截：' + names.join('、') },
        names.length + ' 个已拦截',
      )
    }

    /** 工具通道能力提示：restrict 缺失时再按 guard 是否可用区分「仍可调用」与「仅拦截」。 */
    function ToolSupportNotice(props) {
      const support = props.support || {}
      if (support.restrict !== false) return null
      if (support.guard === false) {
        return h(
          'div',
          { style: S.probeFail },
          '当前宿主不支持工具限制与执行守卫：关掉插件只影响提示词段，它的工具仍对模型可见且可调用。',
        )
      }
      return h(
        'div',
        { style: S.probeWarn },
        '当前宿主不支持从清单隐藏工具：停用目标仍会出现在模型清单里，但调用会被执行守卫拦截。',
      )
    }

    /** 官方包：服务端按发布作用域判定，前端只用来上徽章。 */
    function isOfficial(row) {
      return Boolean(row) && row.origin === 'official'
    }

    function sectionTitleOf(row) {
      return isOfficial(row) ? SECTION_TITLE.official : SECTION_TITLE.profile
    }

    /**
     * 这一项属于哪个组：只读组注册表的 `assignments`。
     *
     * 指向未知组时按未分组处理（那是悬空引用，不是分组）。
     */
    function groupOfRow(groups, row) {
      const registry = (groups && groups.groups) || []
      const assignments = (groups && groups.assignments) || {}
      const gid = assignments[itemKey(row)] || null
      if (gid === null) return null
      for (const group of registry) {
        if (group.id === gid) return gid
      }
      return null
    }




    function weightOf(row) {
      if (!row) return 0
      return Math.round((row.toolVolume || 0) + (row.sectionChars || 0) / 4)
    }

    function formatTokens(value) {
      const n = Math.max(0, Math.round(Number(value) || 0))
      if (n >= 10000) return Math.round(n / 1000) + 'k'
      if (n >= 1000) return (n / 1000).toFixed(1) + 'k'
      return String(n)
    }

    /**
     * 行的第二行：工具数、段数与估算 token。字段缺失的按 0 算，不把 undefined 画到界面上。
     *
     * 工具数写「可见/归属」：停用生效后被隐藏的工具不再出现在清单里，只报可见数会让一个
     * 已经关干净的插件看起来像归属没扫到。两个数相同时只写一个。
     */
    function metaOf(row) {
      const tools = row && typeof row.tools === 'number' ? row.tools : 0
      const owned = row && typeof row.owned === 'number' && row.owned > tools ? row.owned : tools
      const sections = row && typeof row.sections === 'number' ? row.sections : 0
      const count = owned === tools ? String(tools) : tools + '/' + owned
      return count + ' 工具 · ' + sections + ' 段 · ≈' + formatTokens(weightOf(row)) + ' token'
    }

    /** `ui` 段兼容读：新服务端给 `ui`，缺字段时按内置缺省。 */

    // ---------- 面板 ----------

    function useGlobalView() {
      const [state, setState] = useState({ loading: true, error: null, data: null })
      // 单调序号：连点时多个请求同时在途，旧响应可能后到；只认最后一次。
      const seq = useRef(0)

      const load = useCallback(async () => {
        const mine = (seq.current += 1)
        try {
          // 带当前会话：服务端用它的 scope 读清单，否则会退回到 list() 的第一个。
          const data = await api.global(env.sessionId)
          if (mine === seq.current) setState({ loading: false, error: null, data: data })
          return data
        } catch (error) {
          if (mine === seq.current) {
            setState({ loading: false, error: String(error.message || error), data: null })
          }
          return null
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      const run = useCallback(
        async (commands) => {
          const mine = (seq.current += 1)
          try {
            const data = await api.apply(commands)
            if (mine === seq.current) {
              setState({ loading: false, error: null, data: data })
              // 绑定改了要把 chip 上的 pack 名一起更新：chip 直接读当前会话的工作区视图，
              // 与设置页之间没有通道，只能在这里主动重读一次。
              if (commands.some((command) => command.op === 'bind')) refreshChipName(env.sessionId)
            }
            return true
          } catch (error) {
            if (mine === seq.current) {
              setState((prev) => ({ ...prev, error: String(error.message || error) }))
            }
            await load()
            return false
          }
        },
        [load],
      )

      return {
        state: state,
        run: run,
        reload: load,
        /** 把一次写盘返回的视图直接装进去：保存与试算返回的是同一种视图，不必再读一遍。 */
        accept: useCallback((data) => {
          seq.current += 1
          setState({ loading: false, error: null, data: data })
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
     * chip 的弹层：这张 pack 与默认差在哪，就地切换。
     *
     * 选「默认」发 `packId: null`（解除绑定），不是写一个 default 的 id——
     * 未绑定与悬空引用在服务端是同一种状态。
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
      /*
       * 平铺全部 pack 而不是「当前值 + 下拉」：下拉要先展开才看得全，
       * 而这里的选择本来就是「挨个看看别人是什么样」。
       *
       * 内置 `default` 与「未绑定」是同一件事（服务端把 bind default 当解绑），
       * 所以它单独排在最前、叫「默认」，其余按名册原序跟上——它不能在同一行里出现两次。
       */
      const packs = data !== null && Array.isArray(data.packs) ? data.packs : []
      const packRows = [{ id: DEFAULT_PACK_ID, name: '默认' }].concat(
        packs.filter((pack) => pack.id !== DEFAULT_PACK_ID),
      )
      /** 试算后的绑定：点一行就会变成它，但还没保存。 */
      const bound =
        data !== null && data.binding !== null && hasPack(packs, data.binding) ? data.binding : DEFAULT_PACK_ID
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
          h(WarningsNotice, { warnings: data === null ? null : data.warnings }),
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
                packRows.map((entry) =>
                  h(
                    'div',
                    {
                      key: entry.id,
                      className: 'dsh-space-pack-plugin-row dsh-plugin-pack-row',
                      'data-state':
                        entry.id === committed ? 'current' : entry.id === bound ? 'pending' : undefined,
                      style: {
                        ...S.packRow,
                        borderColor: entry.id === bound || entry.id === committed ? T.borderStrong : T.border,
                      },
                      onClick: () => bindTo(entry.id),
                    },
                    h('span', { style: S.groupName }, entry.name),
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

    /**
     * 插件用的宫格图标：2×2，右下实心。
     *
     * 与其余几个插件区分开——输入的右侧一排 chip 只靠图标辨认，用同一组三条横线
     * 会把「找插件设置」变成逐个读文字。
     */
    function GridIcon(props) {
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
        h('rect', {
          x: 2.5,
          y: 2.5,
          width: 4.5,
          height: 4.5,
          rx: 1,
          stroke: 'currentColor',
          strokeWidth: 1.4,
          fill: 'none',
        }),
        h('rect', {
          x: 9,
          y: 2.5,
          width: 4.5,
          height: 4.5,
          rx: 1,
          stroke: 'currentColor',
          strokeWidth: 1.4,
          fill: 'none',
        }),
        h('rect', {
          x: 2.5,
          y: 9,
          width: 4.5,
          height: 4.5,
          rx: 1,
          stroke: 'currentColor',
          strokeWidth: 1.4,
          fill: 'none',
        }),
        h('rect', { x: 9, y: 9, width: 4.5, height: 4.5, rx: 1, fill: 'currentColor' }),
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

    /** 设置页的三页，顺序固定：分组 → 分包 → 工作区。 */
    const TABS = [
      { value: 'groups', label: '分组' },
      { value: 'packs', label: '分包' },
      { value: 'workspace', label: '工作区' },
    ]

    /**
     * 设置 → Plugin Pack。
     *
     * 三页：分组管结构（插件与分组），分包管 pack 名册与包内开关，工作区管目录到
     * pack 的绑定。「当前页」与「默认页」是两件事：切页只改当前页，打开设置时落在
     * 哪一页由顶部那组选项写盘（`ui.defaultTab`）——两者混成一个状态时，
     * 「临时看一眼分包」会顺手改掉用户的默认页。
     */
    function SettingsPanel(props) {
      const host = props.host
      const view = useGlobalView()
      const { state, run, accept } = view
      // 当前页只由分页按钮切；初值取 `ui.defaultTab`，之后不再跟随任何外部请求。
      const [tab, setTab] = useState(null)
      const [busy, setBusy] = useState(false)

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

      /** 引用某个分组的待保存命令：改它的名、给它设组级开关、把插件归到它。 */
      const groupDeps = (groupId) => (command) => {
        if (command.op === 'packGroup' || command.op === 'renameGroup') return command.groupId === groupId
        if (command.op === 'assign') return command.groupId === groupId
        return false
      }

      /**
       * 引用某张 pack 的待保存命令：改名、项级/组级开关、绑定到它。
       *
       * `duplicatePack` 的 packId 是**源**，不是目标：副本一旦生成就与原 pack 无关，
       * 删掉源不该顺手取消「复制它」这条命令。
       */
      const packDeps = (packId) => (command) => command.op !== 'duplicatePack' && command.packId === packId

      const base = state.data
      // 有待保存改动时，面板按「试算视图」渲染；否则就是真实视图。
      const data = pending.preview.data !== null ? pending.preview.data : base
      const ui = uiOf(data)
      const defaultTab = ui ? ui.defaultTab : 'groups'
      const current = tab !== null ? tab : defaultTab

      if (state.loading) return h('div', { style: S.hint }, '加载中…')
      if (!data) return h('div', { style: S.error }, state.error || '读取失败')

      const support = data.support || {}
      // 用服务端给的过滤前计数：拿当前可见行数判断的话，关掉「显示官方插件」
      // 会把自己的选择误报成「扫描没定位到官方包目录」。
      const officialTotal = typeof data.officialTotal === 'number' ? data.officialTotal : null
      const noOfficial = data.pending !== true && officialTotal === 0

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

        // 失效语义必须比任何开关都先被看见：关掉一个插件省的是两边之和，
        // 但不会是「插件不再装入」。
        h(
          'div',
          { style: { ...S.hint, marginTop: '4px' } },
          '一张 pack 是一套具名策略：工作区绑到哪个 pack，就按哪套开关生效；未绑定按默认。关掉一个插件是「从模型清单摘掉它注册的工具（摘不掉的同作用域工具改由执行守卫拦截）+ 从装配里剔除它注入的提示词段」，插件进程不会被卸载。改动先攒着，点「保存」才写盘。',
        ),
        h(ToolSupportNotice, { support }),
        support.promptFilter === false
          ? h('div', { style: S.probeWarn }, '当前宿主不支持提示词段过滤：关掉插件只摘掉它注册的工具，它注入的段仍进装配。')
          : null,
        noOfficial
          ? h(
              'div',
              { style: S.probeWarn },
              '没识别到任何官方插件：既没找到 app.asar（桌面端），也没在宿主包的 node_modules 下找到官方包。此时官方插件不会出现在列表里，相关开关会显示成残留键。',
            )
          : null,
        data.pending === true
          ? h('div', { style: S.hint }, '正在识别插件归属（首次约 1 秒，之后读缓存）…')
          : null,
        h(StaleKeysNotice, {
          entries: Array.isArray(data.stale) ? data.stale : [],
          onClear: (commands) => enqueue(commands),
        }),
        h(WarningsNotice, { warnings: data.warnings }),
        h(OwnershipNotices, { stuck: data.stuck, guarded: data.guarded, orphanTools: data.orphanTools }),

        h(
          'div',
          { style: { ...S.bar, marginTop: '10px', marginBottom: '0' } },
          h('span', { style: S.hint }, '打开设置时默认显示'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '120px' } },
            h(Picker, {
              value: defaultTab,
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
            hint: '关掉后合并 chip 里不再出现插件那一段；三个域全关掉才隐藏入口。立刻生效。',
            on: ui.showChip,
            onChange: (value) => run([{ op: 'showChip', value: value }]),
          }),
        ),
        h('div', { style: { marginTop: '10px' } }, h(Segmented, { value: current, onChange: setTab, options: TABS })),
        state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,
        // 「显示官方插件」只影响列表：分组页要它才看得见官方插件，分包页要靠它
        // 才能给官方插件设开关。工作区页是绑定表，与列不列官方包无关，因此不显示。
        current === 'workspace'
          ? null
          : h(SettingRow, {
              label: '显示官方插件',
              hint: '官方 @deepseek-ai 插件默认不列出：它们基本不是要调的对象。打开后可逐个关闭。',
              on: ui.showOfficialPlugins,
              onChange: (value) => run([{ op: 'showOfficialPlugins', value: value }]),
            }),
        current === 'groups'
          ? h(
              'div',
              null,
              h(GroupsPage, {
                data: data,
                base: base,
                run: run,
                queue: enqueue,
                pending: pending,
                notify: notify,
                onDeleteGroup: (groupId, name) =>
                  deleteWith(name, groupDeps(groupId), [{ op: 'deleteGroup', groupId: groupId }]),
              }),
            )
          : null,
        current === 'packs'
          ? h(PackSettings, {
              data: data,
              base: base,
              run: run,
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
              run: run,
              queue: enqueue,
              host: host,
            })
          : null,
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

    /**
     * 「分组」页：只做结构，不做策略。
     *
     * 按分组折叠展示成员，展开后在行内直接改归属；开关不在这里——它属于 pack，
     * 由「分包」页按 pack 设置。一页只做一件事，否则同一个开关会有两个入口。
     *
     * 顺序是「新建 → 搜索 → 列表」：新建入口在列表底下时，用户要滚到最底才看得见。
     * 搜索同时匹配分组名——搜「三维」多半是想找那一组，而不是名字里恰好含这两个
     * 字的项，所以组名命中时整组保留。
     */
    function GroupsPage(props) {
      const data = props.data
      const base = props.base || props.data
      const queue = props.queue
      const plugins = Array.isArray(data.plugins) ? data.plugins : []
      const groups = data.groups && Array.isArray(data.groups.groups) ? data.groups : { groups: [], assignments: {} }
      const frozen = props.pending ? props.pending.count > 0 : false
      const [query, setQuery] = useState('')
      const [collapsed, setCollapsed] = useState({})
      const [editing, setEditing] = useState(null)
      /** 批量归组的目标分组；`''` 表示未分组。 */
      const [bulkGroup, setBulkGroup] = useState('')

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
        const matchRow = (row) => needle === '' || itemKey(row).toLowerCase().indexOf(needle) >= 0
        const byId = new Map()
        const loose = []
        for (const row of plugins) {
          const gid = groupOfRow(groups, row)
          if (gid === null) {
            if (matchRow(row)) loose.push(row)
            continue
          }
          if (!byId.has(gid)) byId.set(gid, [])
          byId.get(gid).push(row)
        }
        /*
         * 待保存期间冻结排序：分组按**改动前**的名字排。
         *
         * 不能直接按新名字排：改完名的那一组会立刻跳到新位置，下一次点击就落在别的组上。
         * 也不能按 `base` 数组的原始位置排——列表平时是按名字排的，两者顺序本来就不同，
         * 那样一进入待保存状态反而会重排一次（第一版就是这么错的）。
         * 正确的冻结是「沿用改动前的排序键」：组 id 与插件包名都不变，只有分组名要回溯。
         */
        const baseGroupName = new Map()
        for (const group of base.groups ? base.groups.groups : []) baseGroupName.set(group.id, group.name)
        const byName = (a, b) => itemKey(a).localeCompare(itemKey(b), 'zh')
        // 包名不可改，组内成员按名字排在任何状态下都稳定。
        const sortRows = (rows) => rows.slice().sort(byName)
        const sortGroups = (list) =>
          list.slice().sort((a, b) => {
            const left = frozen && baseGroupName.has(a.id) ? baseGroupName.get(a.id) : a.name
            const right = frozen && baseGroupName.has(b.id) ? baseGroupName.get(b.id) : b.name
            return String(left).localeCompare(String(right), 'zh')
          })
        // 未分组恒在最上：新装的项先落这里，用户第一眼要看到的就是它。
        const out = [{ id: null, name: '未分组', rows: sortRows(loose) }]
        for (const group of sortGroups([...registry])) {
          const members = byId.get(group.id) || []
          const groupHit = needle !== '' && group.name.toLowerCase().indexOf(needle) >= 0
          out.push({
            id: group.id,
            name: group.name,
            rows: sortRows(groupHit ? members : members.filter(matchRow)),
          })
        }
        return out
      }, [plugins, registry, needle, base, frozen])

      const searching = needle !== ''
      const total = buckets.reduce((sum, bucket) => sum + bucket.rows.length, 0)
      /** 当前筛选命中的项（跨分组拍平），批量归组的对象。 */
      const matched = buckets.reduce((list, bucket) => list.concat(bucket.rows), [])
      const assignTo = (row, groupId) =>
        queue([{ op: 'assign', name: itemKey(row), groupId: groupId === '' ? null : groupId }])

      /**
       * 改分组名：撞上已有名字时当场说一句，不入队。
       *
       * 交给服务端拒也行，但那一步会让整份 groups.json 这次不应用——保存后队列清空、
       * 名字悄悄没改，用户只会觉得「点了没反应」。
       */
      const renameGroupOf = (groupId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        const clash = registry.some((group) => group.id !== groupId && group.name === trimmed)
        if (clash) {
          if (props.notify) props.notify('已存在同名分组：' + trimmed)
          return
        }
        queue([{ op: 'renameGroup', groupId: groupId, name: trimmed }])
      }
      // 一批 assign 走同一次入队：逐个发在几十项时会被乱序返回的响应来回覆盖。
      // 每条 assign 命中各自的 `assign:<包名>`，所以计数就是 N，「撤销」一次只退一条。
      const assignAll = () => {
        if (matched.length === 0) return
        queue(
          matched.map((row) => ({
            op: 'assign',
            name: itemKey(row),
            groupId: bulkGroup === '' ? null : bulkGroup,
          })),
        )
      }

      return h(
        'div',
        { style: { marginTop: '12px' } },
        h(
          'div',
          { style: { ...S.hint, marginBottom: '6px' } },
          '点分组展开成员，在行内直接改归属。开关不在这里——去「分包」页按 pack 设置。',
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
            placeholder: '搜索包名或分组名',
            value: query,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: stopEscape,
          }),
          h('span', { style: S.hint }, total + ' 项'),
        ),
        h(
          'div',
          { style: { ...S.bar, marginTop: '0' } },
          h('span', { style: S.hint }, '把当前 ' + matched.length + ' 项归到'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '130px' } },
            h(Picker, {
              value: bulkGroup,
              options: [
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
              disabled: matched.length === 0,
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
                className: 'dsh-space-pack-plugin-row dsh-plugin-pack-row',
                'data-state':
                  bucket.id !== null && props.pending && props.pending.keys.has('renameGroup:' + bucket.id)
                    ? 'pending'
                    : undefined,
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
                      setEditing(null)
                      renameGroupOf(bucket.id, bucket.name, event.target.value)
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
              h('span', { style: S.badge }, bucket.rows.length + ' 项'),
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
                      { key: itemKey(row), style: S.row },
                      h(
                        'div',
                        { style: S.rowMain },
                        h(
                          'div',
                          { style: S.rowName },
                          itemKey(row),
                          h('span', { style: S.badge }, sectionTitleOf(row)),
                          row.protected ? h('span', { style: S.badgeWarn }, '受保护') : null,
                          row.open === null
                            ? h(
                                'span',
                                { style: S.badge, title: '插件目录没扫全，这一行的生效状态此刻判断不了' },
                                '未生效',
                              )
                            : null,
                          h(StuckBadge, { names: row.stuckTools }),
                          h(GuardedBadge, { names: row.guardedTools }),
                        ),
                        h('div', { style: S.rowDesc, title: metaOf(row) }, metaOf(row)),
                      ),
                      h(
                        'div',
                        { style: { flex: '0 0 auto', minWidth: '128px' } },
                        h(Picker, {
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

    /** 「分包」页：包名册 → 包内开关，自上而下两块。工作区绑定已独立成一页。 */
    function PackSettings(props) {
      const data = props.data
      const base = props.base || props.data
      const run = props.run
      const queue = props.queue
      const pending = props.pending || { count: 0, keys: new Set() }
      const frozen = pending.count > 0
      const packs = orderPacks(Array.isArray(data.packs) ? data.packs : [], base.packs, frozen)
      /** 磁盘上真实存在的 pack id；刚新建还没保存的那些不在里面。 */
      const realPackIds = new Set((base.packs || []).map((entry) => entry.id))
      const groups = data.groups && Array.isArray(data.groups.groups) ? data.groups : { groups: [], assignments: {} }
      const plugins = Array.isArray(data.plugins) ? data.plugins : []
      const defaultPack = defaultPackOf(packs)
      const [selected, setSelected] = useState(DEFAULT_PACK_ID)
      const [query, setQuery] = useState('')
      const [newName, setNewName] = useState('')
      const [editing, setEditing] = useState(null)
      const [confirm, setConfirm] = useState(null)
      /**
       * 刚复制、等着选中的那张 pack。
       *
       * 记的是「复制前那份视图的 id 集合」：试算视图里多出来的 id 就是它。按 id 差集
       * 而不是按名字反查——名字由服务端生成（还要按序号避让），客户端算一遍必然漂移。
       */
      const wanted = useRef(null)
      const pack = packById(packs, selected)
      /** `default` 没有上一层，未记录直接显示成「开」，排序也按开算。 */
      const isDefault = pack === null || pack.id === DEFAULT_PACK_ID

      /*
       * 排序键的来源：待保存期间用改动前的 pack（`sortPack`），位置因此不会跟着
       * 未保存的值乱跳；保存之后才按新值重排。
       */
      const basePack = frozen ? packById(base.packs, selected) : pack
      const sortPack = basePack !== null ? basePack : pack
      const sortDefault = frozen ? defaultPackOf(base.packs) : defaultPack

      /** 分组在改动前的名字：冻结排序时用它当键，否则改名的组会立刻跳位。 */
      const baseGroupName = useMemo(() => frozenGroupNames(base, frozen), [base, frozen])
      /** 这张 pack 有没有未保存的改动：改名、项级或组级开关任一命中即算。 */
      const dirtyOf = (packId) => {
        const itemPrefix = 'packItem:' + packId + ':'
        const groupPrefix = 'packGroup:' + packId + ':'
        for (const key of pending.keys) {
          if (key === 'renamePack:' + packId) return true
          if (key.indexOf(itemPrefix) === 0 || key.indexOf(groupPrefix) === 0) return true
        }
        return false
      }

      const items = useMemo(() => {
        const needle = query.trim().toLowerCase()
        // 命中组名等于命中整组：在分包页搜「前端」应该把该组的所有项都筛出来，
        // 而不是因为包名里没有「前端」两个字就报没结果。
        const hitGroups = new Set()
        if (needle !== '') {
          for (const group of groups.groups) {
            if (group.name.toLowerCase().indexOf(needle) >= 0) hitGroups.add(group.id)
          }
        }
        const visible =
          needle === ''
            ? [...plugins]
            : plugins.filter((row) => {
                if (itemKey(row).toLowerCase().indexOf(needle) >= 0) return true
                const gid = groupOfRow(groups, row)
                return gid !== null && hitGroups.has(gid)
              })
        // 顺序是「开 > 关 > 跟随(开) > 跟随(关)」：显式决定过的排在前面，
        // 跟随项再按它实际会落到开还是关分档。同档按包名排。
        //
        // 档位按**选中那张 pack** 算，不按工作区绑定的那张：分包页编辑的是前者。
        const rankOfRow = (row) => {
          const name = itemKey(row)
          const gid = groupOfRow(groups, row)
          return RANK_ORDER[
            packRankOf(packItemOf(sortPack, name), isDefault, landingOf(sortPack, sortDefault, name, gid))
          ]
        }
        return visible.sort((a, b) => {
          const left = rankOfRow(a)
          const right = rankOfRow(b)
          if (left !== right) return left - right
          return itemKey(a).localeCompare(itemKey(b), 'zh')
        })
      }, [plugins, groups, query, sortPack, sortDefault, isDefault])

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
        for (const row of plugins) {
          const gid = groupOfRow(groups, row)
          if (gid === null) continue
          counts[gid] = (counts[gid] || 0) + 1
        }
        return counts
      }, [plugins, groups])

      /**
       * 组内不跟随组决定的成员数。
       *
       * 组行画的是组自己的落点，成员行画的是链的答案；default 层可能留着与组相反的
       * 项级记录，于是组显示「关」、成员却亮在「开」。链里唯一能压过组级的就是项级，
       * 所以「组有显式记录且成员答案与它不同」就是项级覆盖。只提示，不改写任何记录。
       */
      const groupOverrides = useMemo(() => {
        const counts = {}
        for (const row of plugins) {
          const gid = groupOfRow(groups, row)
          if (gid === null) continue
          // 按选中那张 pack 算：分包页画的是它，不是工作区绑定的那张。
          const groupEffective = packGroupOf(pack, gid) ?? packGroupOf(defaultPack, gid)
          if (groupEffective === null) continue
          const name = itemKey(row)
          const effective = packItemOf(pack, name) ?? landingOf(pack, defaultPack, name, gid)
          if (effective !== groupEffective) {
            counts[gid] = (counts[gid] || 0) + 1
          }
        }
        return counts
      }, [plugins, groups, pack, defaultPack])

      /**
       * 这张 pack 生效时的代价：绑到它的工作区里，有 N 个插件不可见，省多少 token。
       *
       * 口径是**生效值**（含 default 兜底），不是「这张 pack 单独关了几个」：
       * 用户要看的是「绑上它以后省多少」，而不是一张覆盖计分表。
       */
      const stats = useMemo(() => {
        let count = 0
        let volume = 0
        if (pack === null) return { count: 0, volume: 0 }
        for (const row of plugins) {
          const name = itemKey(row)
          if (name === '') continue
          // 按选中那张 pack 求值：这张 pack 绑上去以后，哪些插件不可见。
          const gid = groupOfRow(groups, row)
          if ((packItemOf(pack, name) ?? landingOf(pack, defaultPack, name, gid)) !== false) continue
          count += 1
          volume += weightOf(row)
        }
        return { count: count, volume: Math.round(volume) }
      }, [plugins, pack, defaultPack, groups])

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

      if (pack === null) return h('div', { style: S.hint }, '没有可用的 pack')

      /** 改 pack 名：与新建同样先在本地查重，别让服务端拒掉整份 packs.json。 */
      const renamePackOf = (packId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        if (packs.some((entry) => entry.id !== packId && entry.name === trimmed)) {
          if (props.notify) props.notify('已存在同名 pack：' + trimmed)
          return
        }
        queue([{ op: 'renamePack', packId: packId, name: trimmed }])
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

      const overrides = (entry) => Object.keys(entry.items || {}).length + Object.keys(entry.groups || {}).length
      /**
       * 受保护插件关掉前要二次确认：关掉之后模型基本失去工作能力，或者本插件
       * 自己会失效。只做确认，不做禁止——纯聊天的目录确实想把读写与执行都关掉。
       *
       * 这是本包独有的弹窗：它列得出包名，行内两段确认列不出。确认之后同样只是入队，
       * 与其它开关一样等「保存」。
       */
      const setItem = (row, next) => {
        const name = itemKey(row)
        if (next === false && row.protected) {
          setConfirm({
            title: '停用受保护插件',
            message:
              '这个插件关掉之后模型基本失去工作能力，或者本插件自己会失效。停用只影响模型侧（工具与提示词段），不会卸载插件进程。',
            names: [name],
            confirmLabel: '确认停用',
            onConfirm: () => queue([{ op: 'packItem', packId: pack.id, name: name, value: false }]),
          })
          return
        }
        queue([{ op: 'packItem', packId: pack.id, name: name, value: next }])
      }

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
                className: 'dsh-space-pack-plugin-row dsh-plugin-pack-row',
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
                      setEditing(null)
                      renamePackOf(entry.id, entry.name, event.target.value)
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
                      // 双击即改名：改名的常见入口就是「看见名字想改」，不必先去点按钮。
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
                      title: '删除 pack（指向它的绑定会变成悬空引用，按默认求值；不可撤销）',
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
            { style: { display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' } },
            h('input', {
              style: { ...S.input, flex: '0 0 200px' },
              placeholder: '新 pack 名',
              value: newName,
              onChange: (event) => setNewName(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') createPack()
                // 不拦住冒泡，宿主的设置弹层会把这次 Esc 当成「关闭面板」，用户刚输入的名字一起没了。
                stopEscape(event)
              },
            }),
            h(Button, { onClick: createPack }, '新建 pack'),
          ),
        ),

        // 2. 包内开关
        h(
          'div',
          { style: S.block },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('div', { style: S.blockTitleSticky }, '包内开关：' + pack.name),
            h(
              'span',
              { style: S.stat },
              '生效时 ' + stats.count + ' 个插件不可见，约省 ' + formatTokens(stats.volume) + ' token',
            ),
          ),
          h(
            'div',
            { style: { ...S.hint, marginBottom: '8px' } },
            '每个开关三态：开 / 关 / 跟随。「跟随」是独立的第三个选项——显式关掉与「这张 pack 不表态」是两件事。关掉的插件，它注册的工具被摘掉，注入的提示词段不进装配。',
          ),
          groups.groups.length === 0
            ? h('div', { style: S.hint }, '还没有分组。到「分组」页新建，或直接在下面逐项设置。')
            : orderedGroups.map((group) => {
                // 显示值读**试算后**的 pack（`pack`），不读冻结的 `sortPack`：
                // 后者只用来定排序位置，拿它渲染会让未保存的改动看不见。
                const value = packGroupOf(pack, group.id)
                // 组的落点：这张 pack 没记录时看 default 的组记录，再退到内置缺省（开）。
                const inherited = packGroupOf(defaultPack, group.id) ?? true
                return h(
                  'div',
                  {
                    key: group.id,
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '4px 8px',
                      borderTop: '1px solid ' + T.border,
                      background: pending.keys.has('packGroup:' + pack.id + ':' + group.id) ? T.pendingBg : undefined,
                    },
                  },
                  h('span', { style: { ...S.groupName, flex: '1 1 auto' } }, group.name),
                  h('span', { style: S.badge }, (groupCounts[group.id] || 0) + ' 项'),
                  (groupOverrides[group.id] || 0) > 0
                    ? h(
                        'span',
                        {
                          style: S.badgeWarn,
                          title:
                            '组内 ' +
                            groupOverrides[group.id] +
                            ' 项有与组相反的项级开关，组开关对它们无效。到下方把那些项改成「跟随」，组开关才会生效。',
                        },
                        '项级覆盖 ' + groupOverrides[group.id],
                      )
                    : null,
                  value === null && !isDefault
                    ? h(
                        'span',
                        { style: { ...S.hint, whiteSpace: 'nowrap' } },
                        inherited ? '跟随（开）' : '跟随（关）',
                      )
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
              placeholder: '搜索包名',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              onKeyDown: stopEscape,
            }),
            h('span', { style: S.hint }, items.length + ' 项'),
          ),
          items.length === 0
            ? h('div', { style: S.empty }, plugins.length === 0 ? '还没有识别到任何插件。' : '没有匹配的插件')
            : items.map((row) => {
                const name = itemKey(row)
                // 读选中那张 pack 的原始记录：`row.itemWorkspace` 是工作区绑定的那张。
                const value = packItemOf(pack, name)
                const gid = groupOfRow(groups, row)
                const inherited = landingOf(pack, defaultPack, name, gid)
                const followLabel = inherited ? '跟随（开）' : '跟随（关）'
                return h(
                  'div',
                  {
                    key: name,
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '4px 8px',
                      borderTop: '1px solid ' + T.border,
                      background: pending.keys.has('packItem:' + pack.id + ':' + name) ? T.pendingBg : undefined,
                    },
                  },
                  h(
                    'div',
                    { style: S.rowMain },
                    h(
                      'div',
                      { style: S.rowName },
                      name,
                      h('span', { style: S.badge }, sectionTitleOf(row)),
                      row.protected ? h('span', { style: S.badgeWarn }, '受保护') : null,
                      row.open === null
                        ? h(
                            'span',
                            { style: S.badge, title: '插件目录没扫全，这一行的生效状态此刻判断不了' },
                            '未生效',
                          )
                        : null,
                      row.sectionKnown === false
                        ? h(
                            'span',
                            { style: S.badgeWarn, title: '段归属没扫全，省下的提示词 token 只是下界' },
                            '提示词占用未知',
                          )
                        : null,
                      h(StuckBadge, { names: row.stuckTools }),
                      h(GuardedBadge, { names: row.guardedTools }),
                    ),
                    h('div', { style: S.rowMeta }, metaOf(row)),
                  ),
                  h('span', { style: S.badge }, gid === null ? '未分组' : groupNameOf(groups.groups, gid)),
                  value === null && !isDefault
                    ? h('span', { style: { ...S.hint, whiteSpace: 'nowrap' } }, followLabel)
                    : null,
                  h(TriState, {
                    value: value,
                    allowInherit: !isDefault,
                    onChange: (next) => setItem(row, next),
                  }),
                )
              }),
        ),

        h(ConfirmDialog, {
          open: confirm !== null,
          title: confirm ? confirm.title : '',
          message: confirm ? confirm.message : '',
          names: confirm ? confirm.names : [],
          confirmLabel: confirm ? confirm.confirmLabel : '确认',
          onConfirm: confirm ? confirm.onConfirm : null,
          onCancel: () => setConfirm(null),
        }),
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
     * 绑定保存后就会对所有 live 会话重新求值（`reapply`），不是只影响新会话：
     * 每个 Agent 按自己的 cwd 重新读绑定，改动落在下一个回合边界。
     */
    function WorkspacePage(props) {
      const data = props.data
      const run = props.run
      const queue = props.queue
      const host = props.host
      const packs = Array.isArray(data.packs) ? data.packs : []
      const bindings = data.bindings && typeof data.bindings === 'object' ? data.bindings : { bindings: {} }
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
        !settled
          ? h('div', { style: S.hint }, '读取会话列表…')
          : paths.length === 0
            ? h('div', { style: S.empty }, '还没有开过会话的目录。开一个会话后这里就会出现。')
            : paths.map((cwd) => {
                const bound = bindingOf(bindings, cwd)
                // 内置 default 与「未绑定」等价（服务端把 bind default 当解绑）：两者都显示成
                // 「默认」，否则下拉里会出现两个同名的默认项。悬空引用同样落到「默认」。
                const value =
                  bound === null || bound === DEFAULT_PACK_ID || !hasPack(packs, bound) ? '' : bound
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
                    h(Picker, {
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
     * chip 上的 pack 名：绑到哪个 pack 就显示哪个，未绑定是 null（由 `CHIP_LABEL` 补字）。
     *
     * 判据用 `packId` 而不是 `binding`：`binding` 是原始记录，用户显式绑 `default`
     * 时它是 `'default'` 而非 null，拿它判断会把「显式绑默认」误认成「绑了别的 pack」。
     */
    /** chip 的请求序号：快速切会话时丢弃旧响应，避免显示上一个会话的 pack 名。 */
    let chipSeq = 0

    function refreshChipName(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        chipName.set(null)
        return
      }
      const id = ++chipSeq
      api.workspace(sessionId).then(
        (view) => {
          if (id !== chipSeq) return
          chipName.set(view && view.packId !== DEFAULT_PACK_ID ? view.packName : null)
        },
        () => {
          if (id !== chipSeq) return
          // 读不到就退回默认：chip 本身不能因此消失。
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
      __internals: { pendingKey, createQueue, frozenGroupNames, usePending, orderPacks, listWorkspaceCwds, TABS, GroupsPage, PackSettings, WorkspacePage, PendingBar, OwnershipNotices, StuckBadge, GuardedBadge, ToolSupportNotice, SettingsPanel },
      // `remote` 与 `remote.session` 都是独立服务名：只声明 `remote` 拿不到 session。
      // 声明是「服务在不在 ctx 上」的唯一开关；取用仍要 try/catch（ctx.get 对取不到的
      // 已声明服务会抛错）。缺了这两个，工作区页读不到任何目录。
      inject: ['slots', 'remote', 'remote.session'],
      apply(ctx) {
        // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
        // 任何意外都只降级成「面板不出来」，绝不连坐宿主。
        try {
          onWriteCommitted = () => ctx.__spacePack?.refreshChip?.()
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
          __settingsView = { section: SettingsSection, title: TITLE, order: 61 }
          __chipHost = host
          // 设置页侧栏的图标：宿主给 `settings.section.icon` 留了槽位，按 section 的 id
          // 匹配。不注册就落到 `navIcon(id)` 的通用齿轮上，那一排分不清谁是谁。
          const SettingsIcon = (props) => h(GridIcon, { size: props && props.size ? props.size : 16 })

          // chip 与弹层已由外壳统一注册（见 shell.js 的 `space-pack-chip`）：本域只交出
          // `chipModal` / `chipHost` 两个出口，不再自己挂槽位、不再维护一份开关状态。
          // 2026-12-12 删掉的是 `PluginChip`、`ChipOverlay`、`notifyChip` 那套订阅，以及
          // 只为算 `ui.showChip` 而多发的一次 `api.global()`——它已经没有消费者。
        } catch (error) {
          console.error('dsh-plugin-pack: 客户端初始化失败', error)
        }
      },
    }

    })()

    const __D_skill = (() => {
/**
 * 本包给共享层的取值。
 *
 * 四个包的骨架同构，但有几处值必须不同：chip 上的缩写、残留键的种类名、承载
 * 「显示官方项」的字段名，以及各包在 `T` / `S` 上追加的样式键。这些不进共享层，
 * 因为它们是各包对外的口径（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → panel-base.js → panel.js。这里只声明共享层要读的常量，
 * 不放业务代码。
 */

/** 残留键里「能力项」这一类的名字：skill 叫技能、plugin 叫插件、mcp 叫行。 */
const STALE_ITEM_LABEL = '技能'

/**
 * `ui` 段里「显示官方项」的字段名，以及 `ui` 段缺席时的缺省值。
 *
 * 两个都是**真参数**，不是占位：协议层用 `{ [SHOW_OFFICIAL_FIELD]: false, ...UI_DEFAULTS }`
 * 拼默认 UI，而各域的历史键名不同（skill 用 `showOfficialSkills`、plugin 用
 * `showOfficialPlugins`），`defaultTab` 也不一致（model 是 `packs`）。
 */
const SHOW_OFFICIAL_FIELD = 'showOfficialSkills'

const UI_DEFAULTS = { showChip: true, defaultTab: 'groups' }


/**
 * 面板的基础层：React、样式、基础组件、以及不依赖条目形状的工具。
 *
 * 这些在四个域里真的相同（`Switch` 不会因为管的是 MCP 行而变形）。协议相关的部分
 * （路径、传输、待保存键、求值对象）在 `panel-protocol.js` 或各包的 `client/protocol.js`。
 *
 * 拼接顺序：`client/prelude.js` → 本文件 → 协议层 → `client/panel.js`。
 */
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    /** 内置 pack 的 id。未绑定的工作区按它求值。 */
    const DEFAULT_PACK_ID = 'default'

/**
 * 排序档位的序。与 core 的 `RANK_ORDER` 逐字一致——浏览器半边走不了服务端模块，
 * 只能复制；`test/client.test.js` 逐档比对两边，漂移立刻红。
 */
const RANK_ORDER = {
  'explicit-on': 0,
  'explicit-off': 1,
  'follow-on': 2,
  'follow-off': 3,
}
    /**
     * 等 `workspaces` 快照到达的上限。
     *
     * 面板打开时宿主的 follow 流可能还没吐 baseline（`phase: 'pending'`）。等不到就
     * 按旧行为列全部目录：多列一个已删工作区是可撤销的观感问题，把整页绑定的目录
     * 清空会让用户以为配置丢了。
     */
    const WORKSPACE_SNAPSHOT_WAIT_MS = 1500
    /**
     * chip 的容器查询断点与两态交互样式。
     *
     * 宿主输入框底栏 `.row` 声明了 `container-type: inline-size`，并用
     * `@container (width <= 560px)` 控制这一带按钮的间距。chip 的字号与图标
     * 对齐官方控件后整体变宽，断点相应上调到 640px，仍与官方同步折叠。
     *
     * 用 CSS 容器查询而不是 JS 量宽：插槽把 chip 包在一个与它等宽的容器里，
     * 量父级永远偏小；往上找祖先又依赖具体层级，两种做法都会误判。
     *
     * hover 与 focus 只能写在 CSS 里：内联 style 表达不了伪类。两态各抄官方
     * 对应控件——默认态用 ModelSelect trigger 的 hover，绑定态用 PlanChip 的。
     *
     * **space-pack 的四域不再用它**（合并 chip 归外壳，用 `shell.js` 的 `SPACE_CSS`）；
     * 仍然在用它的包（`dsh-attachment-cleanup` 的浮层关闭按钮）走同一条共享层。
     * 删之前先看清楚谁在消费——这份 CSS 跨越了「四域」的边界。
     */
    const CHIP_CSS =
      '.dsh-space-pack-skill-chip { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background: transparent; color: var(--dsw-alias-label-secondary, GrayText); font-weight: 400 }' +
      '.dsh-space-pack-skill-chip[data-bound="true"] { border-color: transparent; background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); font-weight: 500 }' +
      '.dsh-space-pack-skill-chip:hover { background: var(--dsw-alias-interactive-bg-hover) }' +
      '.dsh-space-pack-skill-chip[data-bound="true"]:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.dsh-space-pack-skill-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      '@container (max-width: 640px) { .dsh-space-pack-skill-chip-text { display: none } }'

    /**
     * 面板按钮与待保存标记的样式。
     *
     * 尺寸抄官方设置页的行内操作按钮（`ModelsSection.module.css` 的
     * `.rowActions .secondaryButton`）：高 28px、左右 10px、12px 字、`--dsw-radius-sm`。
     * 颜色一律留在类里：内联写 `background` / `color` 会压掉 `:hover`（ui-baseline 红线 7）。
     *
     * 删除确认态抄官方的危险按钮：浅红底 + 红字，hover 用
     * `--dsw-alias-interactive-bg-hover-danger`。官方二次确认是弹窗，这里压成行内两段，
     * 所以只换底色与字重、不加描边；加重靠底色，靠描边会像被框住的一块错误。
     */
    /**
     * 待保存行的底色。
     *
     * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
     * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
     * 做法（pack 行就是浅底），也不会和任何文字抢位置。
     */
    const PENDING_BG =
      'color-mix(in srgb, var(--dsw-alias-state-business-tertiary, rgba(65,118,230,0.16)) 55%, transparent)'

    const PANEL_CSS =
      '.dsh-space-pack-skill-btn { transition: background 120ms ease, border-color 120ms ease, color 120ms ease }' +
      '.dsh-space-pack-skill-btn-secondary { border-color: var(--dsw-alias-border-l1, rgba(127,127,127,0.3)); background: transparent; color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-skill-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }' +
      // 确认条上的次要按钮：无边框、浅灰底。照官方弹窗的「取消」——透明底 + 描边在浅色面板上
      // 会读成一条黑框，有底色才显得是按钮而不是一个框。
      '.dsh-space-pack-skill-btn-quiet { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12)); color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-space-pack-skill-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-interactive-bg-hover)) }' +
      // 主操作：实心。官方弹窗的「保存」就是这个范式（`button-primary-fill` + `label-primary-foreground`）。
      '.dsh-space-pack-skill-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff) }' +
      '.dsh-space-pack-skill-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #33383f) }' +
      '.dsh-space-pack-skill-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #c0392b) }' +
      '.dsh-space-pack-skill-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.12)) }' +
      // 确认态照官方的 dangerButton：无边框，只换底色与字重。
      // 官方没有任何"加红描边"的危险按钮，那是我自己发明的，观感上像被框住的一块错误。
      '.dsh-space-pack-skill-btn-danger[data-armed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.14)); color: var(--dsw-alias-state-error-primary, #c0392b); font-weight: 500 }' +
      '.dsh-space-pack-skill-btn-danger[data-armed="true"]:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.22)) }' +
      '.dsh-space-pack-skill-btn:disabled { opacity: 0.4; cursor: default }' +
      '.dsh-space-pack-skill-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      /*
       * 可点行的底色与 hover 全走类。
       *
       * 这几行的底色原本是内联写的（当前项灰底 / 待保存浅蓝），内联会压掉 `:hover`
       * ——红线 7 那条坑。改成 `data-state` 交给 CSS，两种状态与 hover 才能共存。
       */
      '.dsh-space-pack-skill-row { transition: background 120ms ease; cursor: pointer }' +
      '.dsh-space-pack-skill-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)) }' +
      // 「当前」用一块**实心浅填充**，不是加深边框：边框只差一档，用户看不出哪一行是当前
      // （官方设置页左栏的选中项也是整块底色）。
      //
      // 20% 中灰——与官方「跟随系统」那张卡片的选中底同一个量级。别往深里调：这条规则
      // 很长一段时间没命中（选择器 `.dsh-space-pack-skill-row` 与三域硬编码的 `dsh-<域>-pack-row`
      // 对不上），于是「看着不够明显」被误判成颜色太浅，一度加到 40%，整行发黑。
      // 2026-12-12 给那些行补了 `dsh-space-pack-skill-row` 类之后，浅色就够看了。
      '.dsh-space-pack-skill-row[data-state="current"] { background: rgba(127,127,127,0.2) }' +
      '.dsh-space-pack-skill-row[data-state="pending"] { background: ' + PENDING_BG + ' }'

    const T = {
      text: 'var(--dsw-alias-label-primary, CanvasText)',
      dim: 'var(--dsw-alias-label-secondary, GrayText)',
      faint: 'var(--dsw-alias-label-tertiary, GrayText)',
      surface:
        'var(--dsw-alias-bg-layer-1, Canvas)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.35))',
      borderStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      // 不用 --dsw-alias-state-idle-primary：暗色主题下它解析成接近白色，
      // 与白色圆点叠成一条纯白胶囊，开/关完全看不出来。这里用固定的半透明灰，
      // 再给轨道加一圈内描边，暗色与亮色下都有轮廓。
      idle: 'rgba(127, 127, 127, 0.38)',
      error: 'var(--dsw-alias-state-error-primary, #c0392b)',
      warn: 'var(--dsw-alias-state-warning-primary, #b7791f)',
      onAccent: '#ffffff',
      /*
       * 开关配色照官方「反色」风格：开态轨道取前景色（暗色主题下是亮白），圆点取底色
       * （近黑）；关态轨道是中灰、圆点是浅圆点。反色在亮暗两套主题里都成立，
       * 也不依赖品牌色——品牌色在主题里存在与否不确定，撞色时开关就废了。
       */
      track: 'var(--dsw-alias-label-primary, #e6e6e6)',
      trackOff: 'rgba(127, 127, 127, 0.30)',
      knob: 'var(--dsw-alias-bg-layer-1, #111111)',
      knobOff: 'rgba(255, 255, 255, 0.92)',
      /*
       * 待保存行的底色。
       *
       * 原先用左侧 `inset` 竖条，真机上它紧贴行首的箭头与文字，`inset` 阴影又没法
       * 给文字让出间距，压字比不标更糟。改成整行浅底：与官方标记「当前项」同一套
       * 做法（pack 行就是浅底），也不会和任何文字抢位置。
       */
      pendingBg: PENDING_BG,
      // 各包追加的样式键（见 client/prelude.js 的 T_EXTRA）。多数域没有，可省略。
      ...(typeof T_EXTRA === 'function' ? T_EXTRA() : {}),
    }

    const S = {
      title: { fontSize: '15px', fontWeight: 600, color: T.text },
      hint: { color: T.dim, fontSize: '12px', lineHeight: 1.6 },
      bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '14px 0 10px' },
      input: {
        flex: '1 1 200px',
        minWidth: '160px',
        padding: '6px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '6px',
        background: 'transparent',
        color: T.text,
        fontSize: '13px',
      },
      // 分段控件照官方：容器不画整条外框，每个选项是各自独立的小按钮；
      // 选中项用浅底 + 更亮的文字，而不是整块品牌色——官方设置页就是这个观感，
      // 品牌色实心块在暗色主题下会盖掉周围所有信息。
      segment: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      segItem: (active) => ({
        padding: '4px 10px',
        cursor: 'pointer',
        borderRadius: '6px',
        // 选中态照官方设置页的分段控件，与外壳的域 tab（`SPACE_TAB_ACTIVE`）**同一套取值**：
        // 浅品牌底 + 品牌色文字 + 加粗。不用品牌色实心块（ui-baseline 红线 3）。
        //
        // 原先选中只表现为「深一点的灰边 + 22% 灰底」，而顶部域 tab 是浅蓝底——同一屏上
        // 两种写法，用户看不出分页按钮哪个是当前页。边框留 `transparent` 而不是去掉，
        // 否则选中/未选中差 1px，切换时整行会抖。
        border: '1px solid ' + (active ? 'transparent' : T.border),
        background: active ? 'var(--dsw-alias-state-business-tertiary)' : 'transparent',
        color: active ? 'var(--dsw-alias-state-business-primary)' : T.dim,
        fontWeight: active ? 500 : 400,
        fontSize: '12px',
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        transition: 'background 120ms ease, color 120ms ease, border-color 120ms ease',
      }),
      group: { borderRadius: '8px', border: '1px solid ' + T.border, marginBottom: '8px' },
      groupHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', cursor: 'pointer' },
      groupName: { fontWeight: 600, flex: '1 1 auto', color: T.text },
      badge: {
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '999px',
        background: 'transparent',
        border: '1px solid ' + T.border,
        color: T.dim,
        whiteSpace: 'nowrap',
      },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '6px 10px 6px 22px',
        borderTop: '1px solid ' + T.border,
      },
      rowMain: { flex: '1 1 auto', minWidth: 0 },
      rowName: { fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: T.text },
      origin: {
        marginLeft: '6px',
        padding: '0 4px',
        fontSize: '10px',
        fontFamily: 'inherit',
        color: T.dim,
        border: '1px solid ' + T.border,
        borderRadius: '3px',
        whiteSpace: 'nowrap',
      },
      groupInput: {
        flex: '1 1 auto',
        minWidth: '80px',
        fontWeight: 600,
        fontSize: '13px',
        color: T.text,
        background: 'transparent',
        border: '1px solid ' + T.border,
        borderRadius: '4px',
        padding: '2px 6px',
      },
      rowDesc: { color: T.dim, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sw: (on, disabled) => ({
        width: '36px',
        height: '20px',
        borderRadius: '999px',
        border: 0,
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        background: on ? T.track : T.trackOff,
        position: 'relative',
        flex: '0 0 auto',
        transition: 'background 140ms ease',
      }),
      knob: (on) => ({
        position: 'absolute',
        top: '2px',
        left: on ? '18px' : '2px',
        width: '16px',
        height: '16px',
        borderRadius: '999px',
        background: on ? T.knob : T.knobOff,
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.28)',
        transition: 'left 140ms ease, background 140ms ease',
      }),
      /**
       * 行内操作按钮的尺寸与排布。颜色、hover、危险态全部在 `PANEL_CSS` 里——
       * 内联写 `background` / `color` 会压掉 CSS 的 `:hover`（ui-baseline 红线 7）。
       * 尺寸对齐官方设置页行内按钮：高 28px、左右 10px、12px 字、radius-sm。
       */
      btn: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 10px',
        borderWidth: '.5px',
        borderStyle: 'solid',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      /**
       * 底部停靠区：提示行 + 待保存条。贴住面板底边，内容再长也一直看得见。
       * 分隔线只在停靠区顶沿画一条，内部两行之间不再加线。
       */
      dock: {
        position: 'sticky',
        bottom: 0,
        zIndex: 20,
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /** 提示行：警告色浅底，右侧一个关闭。 */
      noticeBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-state-warn-tertiary, rgba(245,158,11,0.14))',
      },
      /** 待保存条：不贴边，位置由 `dock` 决定。 */
      pendingBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 12px',
      },
      /** 弹层里的同一条：不贴边、不画分隔线，交给外层的 `bottomBar`。 */
      pendingInline: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flex: '1 1 auto',
        minWidth: 0,
      },
      /**
       * 弹层的底栏：左「关闭」右「待保存 + 撤销/保存」。
       * 「关闭」位置固定在最左：它一会儿在左一会儿在右，只会让人重新找一次按钮。
       */
      bottomBar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginTop: '14px',
        paddingTop: '10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.55))',
      },
      /*
       * 自绘下拉。原生 <select> 的弹出层由系统绘制，不跟主题：暗色下一点开是一块
       * 蓝底浮层，与官方设置页的语言选择器完全不是一个观感。这里改成按钮 + 浮层。
       */
      pickerTrigger: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        width: '100%',
        padding: '5px 8px',
        border: '1px solid ' + T.border,
        borderRadius: '8px',
        background: 'transparent',
        color: T.text,
        fontSize: '12px',
        lineHeight: 1.5,
        cursor: 'pointer',
        textAlign: 'left',
      },
      pickerLabel: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      pickerMenu: {
        position: 'absolute',
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 30,
        padding: '4px',
        borderRadius: '10px',
        border: '1px solid ' + T.border,
        background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, Canvas))',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
        maxHeight: '260px',
        overflowY: 'auto',
      },
      pickerItem: (active, hover) => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '6px 8px',
        borderRadius: '6px',
        fontSize: '12px',
        color: T.text,
        cursor: 'pointer',
        background: active || hover ? 'rgba(127, 127, 127, 0.18)' : 'transparent',
      }),
      error: { color: T.error, fontSize: '12px', marginBottom: '8px' },
      empty: { color: T.faint, padding: '12px 4px', fontSize: '12px' },
      /**
       * 需要用户注意但不阻断的提示（残留键、宿主能力缺失）。
       *
       * 与另外两包同形：浅黄底 + 黄字 + 描边。用 `S.hint` 代替它会让这类提示
       * 与普通说明文字长得一样，用户扫过去不会停。
       */
      probeWarn: {
        marginTop: '8px',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid ' + T.warn,
        background: 'rgba(183,121,31,0.10)',
        color: T.warn,
        fontSize: '12px',
        lineHeight: 1.6,
      },
      modalBack: {
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
      },
      modal: {
        width: 'min(560px, 92vw)',
        maxHeight: '78vh',
        // 下拉浮层要溢出弹层边缘，裁切会把它切掉一半；内容本来就短，不需要滚动。
        overflow: 'visible',
        background: T.surface,
        color: T.text,
        border: '1px solid ' + T.borderStrong,
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
        fontSize: '13px',
      },
      /**
       * 吸顶的区块标题。
       *
       * 分包页第二块有几百行，滚到中段时「包内开关：哪张 pack」早就滚出视口了，
       * 而这一块每一行都在往这张 pack 里写决定。标题跟着滚走等于让人盲改。
       * `top: 0` 相对最近的滚动祖先（宿主的设置弹层内容区）；要是宿主自己也吸顶，
       * 这里会被压住——那就只能退回不吸顶，别硬加偏移量去猜。
       */
      blockTitleSticky: {
        position: 'sticky',
        top: 0,
        zIndex: 5,
        padding: '6px 0',
        marginBottom: '6px',
        background: 'var(--dsw-alias-bg-layer-1, Canvas)',
        fontSize: '12px',
        fontWeight: 600,
        color: T.text,
      },
      block: { marginTop: '16px', paddingTop: '12px', borderTop: '1px solid ' + T.border },
      blockTitle: { fontSize: '12px', fontWeight: 600, color: T.text, marginBottom: '6px' },
      packRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '6px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid ' + T.border,
        marginBottom: '6px',
      },
      path: { fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: T.dim, wordBreak: 'break-all' },
      /**
       * chip 的尺寸与排布。颜色、字重、hover、focus 全部在 `CHIP_CSS` 里。
       *
       * 尺寸对齐官方输入框右侧控件（ModelSelect trigger / PlanChip）：高 28px、
       * 字号 13px、圆角 `--dsw-radius-sm`（8px）。两态尺寸必须一致，否则绑定与
       * 解绑时 chip 会横向跳动。
       *
       * **space-pack 的四域不再用它**；`dsh-attachment-cleanup` 的浮层关闭按钮仍在用。
       */
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        boxSizing: 'border-box',
        height: '28px',
        padding: '0 8px',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: '13px',
        lineHeight: '20px',
        cursor: 'pointer',
        maxWidth: '140px',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      },
      /**
       * 文字要能缩：`text-overflow` 在内联的 button 上不生效，
       * 必须落在真正被裁的那个 flex item 上，且 `min-width: 0` 才肯缩。
       */
      chipText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      // 各包追加的样式键（见 client/prelude.js 的 S_EXTRA）。多数域没有，可省略。
      ...(typeof S_EXTRA === 'function' ? S_EXTRA() : {}),
    }

    /**
     * 极小的可观测量。
     *
     * 设置页改的是持久化配置，槽位注册却发生在 `apply` 里，两者在 React 上没有
     * 父子关系，改完不会自动重挂；chip 在会话页、设置页在设置弹层里，同理。
     * 一个 set/subscribe 就够了，不引任何状态库。
     */
    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      return {
        read: () => value,
        set: (next) => {
          if (value === next) return
          value = next
          for (const listener of listeners) listener()
        },
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    /**
     * 跨组件共享的界面状态。
     *
     * `showChip` 由 `apply` 订阅：设置页拨动后立刻挂上或摘下槽位。
     * `chipName` 是 chip 上显示的 pack 名。
     */
    const env = {
      onChipChange: null,
      sessionId: undefined,
    }
    const chipName = createSignal(null)

    // CHIP_LABEL 来自 `client/prelude.js`：chip 上的缩写是各包对外的口径。

    // ---------- 基础组件 ----------

    /**
     * 策略文件的告警。
     *
     * 写入失败不再是错误信封：它和既有的读告警一样，跟着视图的 `warnings` 回来，
     * 所以面板得有一处能看见。默认折起只显示条数——正常情况一条都没有，出现时才
     * 占位置；展开才列出全文。
     */
    function Warnings(props) {
      const [open, setOpen] = useState(false)
      const list = Array.isArray(props.warnings) ? props.warnings : []
      if (list.length === 0) return null
      return h(
        'div',
        { style: { marginTop: '8px' } },
        h(
          'button',
          {
            type: 'button',
            'aria-expanded': open,
            style: { ...S.badge, cursor: 'pointer' },
            onClick: () => setOpen(!open),
          },
          (open ? '▾ ' : '▸ ') + list.length + ' 条告警',
        ),
        open
          ? h(
              'div',
              { style: { ...S.hint, marginTop: '4px' } },
              list.map((warning, index) => h('div', { key: index }, warning)),
            )
          : null,
      )
    }

    /** 残留键的种类标签。键空间不同，混着显示用户分不清是能力项还是组。 */
    // 残留键的种类名由各域给；没有残留键概念的域（model）可以不定义。
  const STALE_KIND_LABEL = {
    item: typeof STALE_ITEM_LABEL === 'string' ? STALE_ITEM_LABEL : '条目',
    group: '分组',
    assignment: '归属',
  }

    /**
     * 残留键的提示与清理入口。
     *
     * 与 plugin-pack 同形：默认折叠，展开后每个键一行，带种类与「出现在哪些 pack 里」，
     * 并给清理按钮。清理走待保存改动，用户能先试算看到要删多少条再决定落盘。
     */
    function StaleKeys(props) {
      const [open, setOpen] = useState(false)
      const entries = Array.isArray(props.entries) ? props.entries : []
      if (entries.length === 0) return null

      /** 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。 */
      const commandsFor = (entry) => {
        if (entry.kind === 'assignment') return [{ op: 'assign', name: entry.key, groupId: null }]
        if (entry.kind === 'group') {
          return (entry.packs || []).map((packId) => ({ op: 'packGroup', packId: packId, groupId: entry.key, value: null }))
        }
        return (entry.packs || []).map((packId) => ({ op: 'packItem', packId: packId, name: entry.key, value: null }))
      }

      const collapsed = entries.length > 6
      const shown = open || !collapsed ? entries : entries.slice(0, 6)

      return h(
        'div',
        { style: S.probeWarn },
        h(
          'div',
          null,
          entries.length + ' 个键在策略里、当前名册里没有。已保留不删（重新装回来时决定还在），也可以现在清掉：',
        ),
        h(
          'div',
          { style: { marginTop: '6px' } },
          shown.map((entry) =>
            h(
              'div',
              {
                key: entry.kind + ':' + entry.key,
                style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' },
              },
              h('span', { style: S.badge }, STALE_KIND_LABEL[entry.kind] || entry.kind),
              h(
                'span',
                { style: { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word', flex: '1 1 auto' } },
                entry.key,
              ),
              h(
                'span',
                { style: { ...S.hint, flex: '0 0 auto' } },
                Array.isArray(entry.packs) && entry.packs.length > 0 ? entry.packs.join('、') : '全局',
              ),
              h(Button, { variant: 'secondary', onClick: () => props.onClear(commandsFor(entry)) }, '清理'),
            ),
          ),
        ),
        h(
          'div',
          { style: { marginTop: '6px', display: 'flex', gap: '8px' } },
          collapsed
            ? h(Button, { variant: 'quiet', onClick: () => setOpen(!open) }, open ? '收起' : '展开全部 ' + entries.length + ' 个')
            : null,
          h(Button, { variant: 'quiet', onClick: () => props.onClear(entries.flatMap(commandsFor)) }, '清理全部 ' + entries.length + ' 个'),
        ),
      )
    }

    function Switch(props) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': props.on,
          title: props.title || (props.on ? '已开启' : '已关闭'),
          disabled: props.disabled,
          style: S.sw(props.on, props.disabled),
          onClick: props.disabled ? undefined : () => props.onChange(!props.on),
        },
        h('span', { style: S.knob(props.on) }),
      )
    }

    function Segmented(props) {
      return h(
        'div',
        { style: S.segment },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              style: S.segItem(props.value === option.value),
              onClick: () => props.onChange(option.value),
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 三态开关：开 / 关 / 跟随。
     *
     * 「跟随」必须是独立可点的第三个选项：显式关掉与「不表态」是两件事，
     * 用「点两次循环」或和「开」共用一个按钮都表达不出来。选中态沿用分段控件的
     * 浅底样式，不引新样式。
     */
    const TRI_STATE = [
      { value: 'on', label: '开', title: '显式打开（压过组）' },
      { value: 'off', label: '关', title: '显式关闭（压过组）' },
      { value: 'follow', label: '跟随', title: '不记录，按组与默认求值' },
    ]

    function triStateOf(value, allowInherit) {
      if (value === true) return 'on'
      if (value === false) return 'off'
      // default pack 没有上一层：未记录就是取内置缺省（开），显示成「开」而不是「跟随」。
      return allowInherit === false ? 'on' : 'follow'
    }

    function TriState(props) {
      // `default` 是求值链的终点，没有「跟随」可言；两态就够，多一个按钮反而让人
      // 以为还能往上找。
      const allowInherit = props.allowInherit !== false
      const active = triStateOf(props.value, allowInherit)
      const options = allowInherit ? TRI_STATE : TRI_STATE.filter((option) => option.value !== 'follow')
      return h(
        'div',
        { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', flex: '0 0 auto' } },
        options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              title: option.title,
              'aria-pressed': active === option.value,
              disabled: props.disabled,
              style: {
                ...S.segItem(active === option.value),
                /*
                 * 三态是这个面板里点得最多的控件。原来是 11px 字 + 2px 7px 内距，
                 * 热区只有 19px 高——比被抱怨"太小"的删除按钮还小一截。
                 * 高度按官方控件档位取 24px（一排三个，28 会显得笨重）。
                 */
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                height: '24px',
                padding: '0 10px',
                fontSize: '12px',
                lineHeight: '18px',
                opacity: props.disabled ? 0.45 : 1,
                cursor: props.disabled ? 'not-allowed' : 'pointer',
              },
              onClick: () => {
                if (props.disabled) return
                props.onChange(option.value === 'on' ? true : option.value === 'off' ? false : null)
              },
            },
            option.label,
          ),
        ),
      )
    }

    /**
     * 面板按钮。颜色全部在 `PANEL_CSS` 里，这里只给尺寸与语义。
     *
     * 尺寸抄官方设置页的行内操作按钮（28px 高、左右 10px、12px 字、radius-sm），
     * 比原来的裸文字热区大一倍以上——裸文字只有字号那么高，指针要精确压住才点得中。
     */
    function Button(props) {
      const variant = props.variant || (props.danger === true ? 'danger' : 'secondary')
      const className = 'dsh-space-pack-skill-btn dsh-space-pack-skill-btn-' + variant
      return h(
        'button',
        {
          type: 'button',
          disabled: props.disabled === true,
          className: className,
          style: { ...S.btn, ...(props.style || {}) },
          title: props.title || '',
          ref: props.innerRef,
          'data-armed': variant === 'danger' && props.armed === true ? 'true' : undefined,
          onClick: props.onClick,
        },
        props.children,
      )
    }

    /**
     * 删除的二次确认：第一次点变成「确认」（浅红底 + 红字），再点一次才执行。
     *
     * 不用弹窗：这类删除都发生在列表行里，弹窗要额外一次「关闭」动作；
     * 行内二次确认把成本压到一次点击，误点的代价只是多看一眼。
     * 进入确认态后 4 秒自动撤销，点别处也撤销，避免一直停在危险状态。
     *
     * 删除是唯一「点了就没了」的动作（不进待保存队列，见 ADR 0006），
     * 所以确认态必须比常态明显：文案换成「确认」、红字、浅红底。
     */
    function ConfirmButton(props) {
      const [armed, setArmed] = useState(false)
      const boxRef = useRef(null)
      const disabled = props.disabled === true
      useEffect(() => {
        if (!armed) return undefined
        const timer = setTimeout(() => setArmed(false), 4000)
        return () => clearTimeout(timer)
      }, [armed])
      useEffect(() => {
        if (!armed) return undefined
        const onDown = (event) => {
          const node = boxRef.current
          if (node && node.contains(event.target)) return
          setArmed(false)
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [armed])
      return h(
        Button,
        {
          danger: true,
          armed: armed,
          disabled: disabled,
          innerRef: boxRef,
          style: props.style,
          title: armed ? '再点一次确认删除' : props.title || '',
          onClick: (event) => {
            event.stopPropagation()
            if (disabled) return
            if (!armed) {
              setArmed(true)
              return
            }
            setArmed(false)
            props.onConfirm()
          },
        },
        armed ? props.confirmLabel || '确认' : props.label || '删除',
      )
    }

    /**
     * 面板内输入框的 Esc 只作用于输入框自己，不冒泡。
     *
     * 宿主的设置弹层把 Esc 当「关闭面板」：改名途中按 Esc 想反悔，
     * 结果整个面板关掉，改了一半的名字也一起没了。
     */
    function stopEscape(event) {
      if (event.key === 'Escape') event.stopPropagation()
    }

    /** 每条命令命中哪一格状态。同键后写覆盖，队列里永远只有最后一次取值。 */
    /**
     * 待保存期间的组名回溯表：组 id → 改动前的名字。
     *
     * 冻结的是「排序键」，不是视图。组 id 与行键都不变，只有分组名要回溯——否则改完名
     * 的那一组会立刻跳到新位置，下一次点击就落在别的组上。也不能用 `base` 的数组位置
     * 当序：列表平时按名字排，两者顺序本来就不同，那样一进待保存状态反而会重排一次。
     *
     * `frozen` 为 false 时返回空表，调用方按当前名字排即可。
     */
    function frozenGroupNames(base, frozen) {
      const map = new Map()
      if (!frozen) return map
      const groups = base && base.groups && Array.isArray(base.groups.groups) ? base.groups.groups : []
      for (const group of groups) {
        if (group && typeof group.id === 'string') map.set(group.id, group.name)
      }
      return map
    }

    function createQueue(keyOf) {
      let entries = []
      let uid = 0

      const set = (next) => {
        entries = next
        return next
      }

      return {
        get entries() {
          return entries
        },
        get count() {
          return entries.length
        },
        /** 被改动命中的键，供行渲染标出「这一行还没保存」。 */
        keys() {
          const set = new Set()
          for (const entry of entries) if (entry.key !== null) set.add(entry.key)
          return set
        },
        commands() {
          return entries.map((entry) => entry.command)
        },
        push(commands) {
          const list = Array.isArray(commands) ? commands : [commands]
          const next = entries.slice()
          for (const command of list) {
            const key = keyOf(command)
            if (key !== null) {
              for (let index = next.length - 1; index >= 0; index -= 1) {
                if (next[index].key === key) next.splice(index, 1)
              }
            }
            uid += 1
            next.push({ id: uid, key: key, command: command })
          }
          return set(next)
        },
        undo() {
          return set(entries.slice(0, -1))
        },
        discard() {
          return set([])
        },
        /** 换一个新引用但内容不变：删除是另一条写盘路径，队列没变也要重算一次试算。 */
        touch() {
          return set(entries.slice())
        },
        /** 丢掉命中 predicate 的命令，返回丢掉的条数。 */
        drop(predicate) {
          const victims = entries.filter((entry) => predicate(entry.command))
          if (victims.length === 0) return 0
          set(entries.filter((entry) => !predicate(entry.command)))
          return victims.length
        },
      }
    }

    /**
     * 待保存改动。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     *
     * 这里只剩两件需要 React 的事：试算的世代号与提交。队列规则全在 `createQueue`，
     * 因此可以脱离渲染直接测。
     */
    function usePending(options) {
      const queueRef = useRef(null)
      if (queueRef.current === null) queueRef.current = createQueue(pendingKey)
      const queue = queueRef.current
      const [entries, setEntries] = useState(queue.entries)
      const [preview, setPreview] = useState({ data: null, loading: false, error: null })
      const seq = useRef(0)
      const latest = useRef(options)
      latest.current = options

      useEffect(() => {
        if (entries.length === 0) {
          // 队列空了就让上一次在途的试算作废，避免它的响应把视图改回「有改动」。
          seq.current += 1
          setPreview({ data: null, loading: false, error: null })
          return
        }
        const mine = (seq.current += 1)
        setPreview((prev) => ({ data: prev.data, loading: true, error: null }))
        latest.current.preview(queue.commands()).then(
          (data) => {
            if (mine === seq.current) setPreview({ data: data, loading: false, error: null })
          },
          (error) => {
            if (mine === seq.current) {
              setPreview((prev) => ({ data: prev.data, loading: false, error: String(error.message || error) }))
            }
          },
        )
      }, [entries])

      /** 把队列的新数组交给 React：队列自己同步持有同一份，事件回调里读到的永远是最新。 */
      const apply = useCallback((next) => {
        setEntries(next)
        return next
      }, [])

      const push = useCallback((commands) => apply(queue.push(commands)), [apply, queue])
      const undo = useCallback(() => apply(queue.undo()), [apply, queue])
      const discard = useCallback(() => apply(queue.discard()), [apply, queue])
      const refresh = useCallback(() => apply(queue.touch()), [apply, queue])

      const resetPreview = useCallback(() => {
        seq.current += 1
        setPreview({ data: null, loading: false, error: null })
      }, [])

      const drop = useCallback(
        (predicate) => {
          const dropped = queue.drop(predicate)
          if (dropped > 0) apply(queue.entries)
          return dropped
        },
        [apply, queue],
      )

      const commit = useCallback(async () => {
        const commands = queue.commands()
        if (commands.length === 0) return true
        try {
          const data = await latest.current.apply(commands)
          apply(queue.discard())
          latest.current.onApplied(data)
          return true
        } catch (error) {
          setPreview((prev) => ({ ...prev, error: String(error.message || error) }))
          return false
        }
      }, [apply, queue])

      const keys = useMemo(() => queue.keys(), [entries, queue])

      return {
        entries: entries,
        keys: keys,
        preview: preview,
        push: push,
        undo: undo,
        discard: discard,
        drop: drop,
        refresh: refresh,
        resetPreview: resetPreview,
        commit: commit,
        count: entries.length,
      }
    }

    /** 停靠区上方那一行提示：说清楚发生了什么，给一个关掉它的入口。 */
    function NoticeBar(props) {
      return h(
        'div',
        { style: S.noticeBar },
        h(
          'span',
          {
            style: {
              ...S.hint,
              flex: '1 1 auto',
              minWidth: 0,
              color: 'var(--dsw-alias-state-warn-label, #b7791f)',
            },
          },
          props.text,
        ),
        h(Button, { variant: 'quiet', onClick: props.onClose, title: '关闭提示' }, '关闭'),
      )
    }

    /** 底部待保存条：左计数与错误，右「撤销 / 放弃全部 / 保存」。 */
    function PendingBar(props) {
      if (props.count === 0) return null
      const busy = props.busy === true
      // 设置页里贴住底边（内容很长，要一直看得见）；弹层里不贴，由外层底栏排布。
      const inline = props.inline === true
      const style = inline ? S.pendingInline : S.pendingBar
      return h(
        'div',
        { style: style },
        // 弹层里「关闭」占住最左，这里先把空位弹开，让文字与按钮一起靠右。
        inline ? h('span', { key: 'spacer', style: { flex: '1 1 auto' } }) : null,
        h(
          'span',
          {
            style: { ...S.hint, flex: inline ? '0 0 auto' : '1 1 auto', color: props.error ? T.error : undefined },
          },
          props.error ? '未保存：' + props.error : '已改 ' + props.count + ' 项，尚未保存',
        ),
        h(Button, { variant: 'quiet', onClick: props.onUndo, disabled: busy }, '撤销'),
        // 只有一项时「撤销」与「放弃全部」做的是同一件事，多一个按钮只是多一次选择。
        props.count > 1
          ? h(Button, { variant: 'quiet', onClick: props.onDiscard, disabled: busy }, '放弃全部')
          : null,
        h(Button, { variant: 'primary', onClick: props.onCommit, disabled: busy }, busy ? '保存中…' : '保存'),
      )
    }

    function Chevron() {
      return h(
        'svg',
        {
          width: 10,
          height: 10,
          viewBox: '0 0 10 10',
          'aria-hidden': true,
          style: { flex: '0 0 auto', opacity: 0.65 },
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
     * `options` 是 `[{ value, label }]`。点外部或按 Esc 关闭：监听挂在文档上，
     * 不依赖父级的点击处理，所以嵌在可点击的列表行里也不会误触。
     */
    function Picker(props) {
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
          h(Chevron),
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
                    style: S.pickerItem(option.value === props.value, hover === option.value),
                    onMouseEnter: () => setHover(option.value),
                    onMouseLeave: () => setHover(null),
                    onClick: (event) => {
                      event.stopPropagation()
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

    // ---------- 宿主与求值 ----------

    /**
     * 取 `ctx.remote`。
     *
     * 服务是否在 `ctx` 上由 `inject` 决定：声明了才可能有值。但 `ctx.get` 对取不到
     * 的已声明服务是**抛错**而不是返回 undefined，所以探测必须包 try/catch——
     * 这一行漏了会让整个 client 模块加载失败，桌面端直接起不来。
     * 取不到就退化成 `remote: null`：工作区页会空着（目录清单就来自 `remote`），
     * 其它页照常工作。
     */
    function createHost(ctx) {
      let remote = null
      try {
        remote = (ctx && ctx.remote) || null
      } catch {
        remote = null
      }
      if (remote === null || !remote.session) {
        try {
          const session = typeof ctx.get === 'function' ? ctx.get('remote.session') : undefined
          if (session) remote = { session: session }
        } catch {
          // 取不到就保持 null。
        }
      }
      return { ctx: ctx, remote: remote, workspaces: workspacesServiceOf(ctx) }
    }

    /**
     * 取宿主的 `workspaces` 服务（`dsh-api-workspace-controller` 注册的那个）。
     *
     * 不进 `inject`：声明了它，没有这个服务的宿主就永远不调用 `apply`，整个面板跟着
     * 消失。Cordis 的 `ctx.get` 明说不要求 inject（「Read a service from the store
     * without the inject requirement」），取不到返回 undefined。因此这里是可选能力，
     * 降级方向是「按旧行为多列几个目录」，不是「清空整页」。
     */
    function workspacesServiceOf(ctx) {
      let service = null
      try {
        service = (ctx && ctx.workspaces) || null
      } catch {
        service = null
      }
      if (service === null || !service.list) {
        try {
          const found = typeof ctx.get === 'function' ? ctx.get('workspaces') : undefined
          if (found) service = found
        } catch {
          // 取不到就当宿主没有这个服务。
        }
      }
      return service && service.list ? service : null
    }

    /**
     * 工作区键归一，必须与服务端 `normalizeCwd` 逐字节一致：
     * 反斜杠转正斜杠、去尾斜杠、Windows 下转小写、盘符根保留尾斜杠（`c:/`）。
     * 这里只用它回读 `bindings`；发出去的 cwd 保持原样，由服务端自己归一。
     */
    function normalizeCwd(cwd) {
      if (typeof cwd !== 'string') return null
      const trimmed = cwd.trim()
      if (trimmed === '') return null
      let unified = trimmed.replace(/\\/gu, '/')
      if (isWindows()) unified = unified.toLowerCase()
      if (unified.length > 1) {
        const stripped = unified.replace(/\/+$/u, '')
        if (stripped === '') return '/'
        return /^[a-z]:$/iu.test(stripped) ? stripped + '/' : stripped
      }
      return unified
    }

    /**
     * 绑定命令的待保存键。
     *
     * 服务端按归一化后的 cwd 落盘，所以「这一行有没有未保存改动」也必须按归一化后的
     * cwd 查。两边各写一遍时 Windows 上必然不等（`C:\\x` vs `c:/x`），
     * 待保存标记永不出现。
     */
    function bindKeyOf(cwd) {
      const key = normalizeCwd(cwd)
      return 'bind:' + (key === null ? cwd : key)
    }

    function isWindows() {
      try {
        if (typeof process !== 'undefined' && process && typeof process.platform === 'string') {
          return process.platform === 'win32'
        }
      } catch {
        // 浏览器里没有 process。
      }
      try {
        return typeof navigator !== 'undefined' && /windows/i.test(String(navigator.userAgent || ''))
      } catch {
        return false
      }
    }

    /** 读绑定：先精确匹配；历史键大小写不同时再比一次小写。 */
    function bindingOf(bindings, cwd) {
      if (!bindings || !bindings.bindings) return null
      const key = normalizeCwd(cwd)
      if (key === null) return null
      const exact = bindings.bindings[key]
      if (typeof exact === 'string') return exact
      const lower = key.toLowerCase()
      for (const candidate of Object.keys(bindings.bindings)) {
        if (candidate.toLowerCase() === lower) return bindings.bindings[candidate]
      }
      return null
    }

    function hasPack(packs, id) {
      if (typeof id !== 'string') return false
      for (const pack of packs || []) {
        if (pack.id === id) return true
      }
      return false
    }

    function packById(packs, id) {
      if (!Array.isArray(packs)) return null
      for (const pack of packs) {
        if (pack.id === id) return pack
      }
      return packs.length > 0 ? packs[0] : null
    }

    function defaultPackOf(packs) {
      for (const pack of packs || []) {
        if (pack.id === DEFAULT_PACK_ID) return pack
      }
      return null
    }

    /**
     * 名册的显示序。
     *
     * 服务端已按名字排好（`default` 恒置顶），这里只在待保存期间覆盖成改动前的 id 序：
     * 改名会让那张 pack 立刻跳到新位置，下一次点击就落在别的 pack 上——与分组、行
     * 同一条规则。新建的 pack 不在改动前的序里，落到末尾，同档沿用服务端的名字序
     * （`Array.prototype.sort` 稳定）。
     */
    function packLabel(pack) {
      if (pack === null || pack === undefined) return ''
      return pack.builtin === true || pack.id === DEFAULT_PACK_ID ? '默认' : pack.name
    }

    /**
     * 分包页读的是**选中那张 pack 的原始记录**，不是工作区求值链。
     *
     * 两者不是一回事：服务端行上的 `itemWorkspace` / `rank` 按**工作区绑定的** pack
     * 算，而分包页让用户逐张编辑 pack——选中哪张由本地状态决定，服务端不知道。
     * 拿绑定 pack 的结论渲染分包页，结果是每张 pack 都显示成同一份值：默认 pack 里
     * 显式关掉的项显示成「开」，其余 pack 全部显示成「跟随」，排序也退化成按名字。
     *
     * 这里只做「读原始记录 + 算档位」，不碰求值链：链（`pack.items ?? pack.groups ??
     * default.items ?? default.groups ?? true`）仍由服务端算，行上的 `open` 就是它。
     */
    function packRankOf(explicit, isDefault, landing) {
      if (explicit === true) return 'explicit-on'
      if (explicit === false) return 'explicit-off'
      if (isDefault) return 'explicit-on'
      return landing ? 'follow-on' : 'follow-off'
    }

    function groupIdOf(row) {
      return row.groupId || null
    }

    function groupNameOf(groups, groupId) {
      for (const group of groups || []) {
        if (group.id === groupId) return group.name
      }
      return '未分组'
    }

    /**
     * `ui` 段。
     *
     * 服务端一定有 `ui`；旧面板靠 `policy` 投影兜底的那条分支随兼容层一起删掉了。
     */
    function compareCwd(left, right) {
      const order = left.localeCompare(right, 'zh', { numeric: true, sensitivity: 'base' })
      return order !== 0 ? order : left < right ? -1 : left > right ? 1 : 0
    }

    /**
     * 仍注册的工作区路径（归一化后）；`null` 表示拿不到权威来源。
     *
     * 权威来源是宿主的 `workspaces` 服务。删除工作区只删注册，目录与 Session 都留着
     * （上游 `dsh-api-workspace-controller` 的 `delete` 注释原文：Delete one
     * Workspace registration without deleting its directory or Sessions），所以会话列表
     * 里仍然带着它的 cwd。只看会话列表，工作区页就会把已删的工作区一直列着。
     *
     * 返回 `null` 表示拿不到权威来源，调用方据此退回「不过滤」：宿主没有这个服务、
     * 快照报错、或等不到首帧（见 WORKSPACE_SNAPSHOT_WAIT_MS）。报错不跟着等——
     * 那种情况不会再来一封「好了」，等满超时只会让面板白白卡住。
     */
    async function registeredWorkspacePaths(host) {
      const service = host && host.workspaces ? host.workspaces : workspacesServiceOf(host && host.ctx)
      const source = service && service.list ? service.list : null
      if (source === null) return null
      const immediate = workspaceSnapshotOf(source)
      if (!immediate.pending) return immediate.paths
      if (typeof source.subscribe !== 'function' || typeof setTimeout !== 'function') return null
      return await new Promise((resolve) => {
        let settled = false
        let unsubscribe = () => {}
        let timer = null
        const finish = (value) => {
          if (settled) return
          settled = true
          try {
            unsubscribe()
          } catch {
            // 退订失败不影响结论。
          }
          if (timer !== null) clearTimeout(timer)
          resolve(value)
        }
        timer = setTimeout(() => finish(null), WORKSPACE_SNAPSHOT_WAIT_MS)
        try {
          const off = source.subscribe(() => {
            const next = workspaceSnapshotOf(source)
            if (!next.pending) finish(next.paths)
          })
          if (typeof off === 'function') unsubscribe = off
        } catch {
          finish(null)
          return
        }
        // subscribe 可能同步把快照推到就绪；也可能在订阅前就已经到了。
        const after = workspaceSnapshotOf(source)
        if (!after.pending) finish(after.paths)
      })
    }

    /**
     * 一份快照的读法：`{ pending: true }` 表示还没到、值得等；
     * 否则 `{ pending: false, paths }`，`paths` 为 `null` 说明这个来源没法用。
     */
    function workspaceSnapshotOf(source) {
      let snapshot = null
      try {
        snapshot = typeof source.getSnapshot === 'function' ? source.getSnapshot() : null
      } catch {
        return { pending: false, paths: null }
      }
      if (!snapshot || snapshot.state === 'error') return { pending: false, paths: null }
      if (snapshot.state !== 'idle' || snapshot.phase !== 'ready') return { pending: true, paths: null }
      const paths = new Set()
      for (const item of Array.isArray(snapshot.items) ? snapshot.items : []) {
        const key = normalizeCwd(item && item.path)
        if (key !== null) paths.add(key)
      }
      return { pending: false, paths: paths }
    }

    /**
     * 已知工作区：从会话列表里取 cwd，排除子代理会话，只留仍注册的工作区，按路径去重排序。
     *
     * 不截断：工作区页要能管理全部绑定，第 31 个目录不能从管理页消失。同一目录的
     * 多种写法按 `updatedAt` 取最近更新的那条，展示序只由路径决定。取不到会话时
     * 返回空列表——面板仍能编辑 pack，只是工作区清单读不到，其它页照常。
     *
     * 「仍注册」这一步不能省：删掉一个工作区之后，它的 Session 仍在磁盘上，
     * 于是它的 cwd 每次都会作为一行冒出来（见 `registeredWorkspacePaths`）。
     * 绑定表里残留的键不进清单，见 ADR-0026。
     */
    async function listWorkspaceCwds(host) {
      const session = host && host.remote ? host.remote.session : null
      if (!session || typeof session.list !== 'function') return []
      let result
      try {
        result = await session.list({})
      } catch {
        return []
      }
      if (!result || result.ok !== true) return []
      const registered = await registeredWorkspacePaths(host)
      const items = result.value && Array.isArray(result.value.items) ? result.value.items : []
      const roots = items.filter(
        (item) => item && typeof item.cwd === 'string' && item.cwd !== '' && item.origin !== 'subagent',
      )
      roots.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      const cwds = []
      const seen = {}
      for (const item of roots) {
        const key = normalizeCwd(item.cwd)
        if (key === null || seen[key] === true) continue
        if (registered !== null && !registered.has(key)) continue
        seen[key] = true
        cwds.push(item.cwd)
      }
      return cwds.sort((a, b) => compareCwd(normalizeCwd(a), normalizeCwd(b)))
    }


/**
 * 面板的协议层：路径、传输、待保存键、求值对象。
 *
 * 这一层是各包**本来就不一样**的地方——API 路径、命令集、被管理的条目形状。
 * 四个域真正相同的是组件与展示逻辑，那在 `panel-base.js` 里（见 ADR-0017）。
 *
 * 包可以提供自己的 `client/protocol.js` 覆盖这一份；构建器优先用它。
 */

    /**
     * 写盘成功（非 dryRun）后调用一次的钩子；由面板在自己的 `apply(ctx)` 里接线，
     * 例如 space-pack 的四域用它通知外壳重读摘要。不赋值即无操作。
     */
    let onWriteCommitted = null

    const PATHS = {
      global: '/api/skill-pack/global',
      workspace: '/api/skill-pack/workspace',
      apply: '/api/skill-pack/apply',
    }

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
    }

    // ---------- 样式 ----------

    /**
     * 颜色一律取宿主主题 token。
     *
     * 宿主的真实前缀是 `--dsw-`（不是 `--dsh-`），且全部 token 都要求浅色与深色两套取值，
     * 底色用 `--dsw-alias-bg-layer-1`，不用 `--dsw-alias-bg-overlay`：后者在暗色主题下
 * 绑定的是 neutral-bluish-700（中灰），弹窗会比页面亮一大截；后者是给「半透明浮层」
 * 用的，语义也不是卡片底。layer-1 与页面同色，界线交给边框与阴影。
     * 弹窗优先用它，弹层才与它自绘的浮层同色。
     */

    function pendingKey(command) {
      switch (command.op) {
        case 'packItem':
          return 'packItem:' + command.packId + ':' + command.name
        case 'packGroup':
          return 'packGroup:' + command.packId + ':' + command.groupId
        case 'bind':
          // 与渲染处的查询键同源：服务端按归一化后的 cwd 落盘，渲染也按归一化后的
          // cwd 查。两边各写一遍时 Windows 上必然不等，待保存标记永不出现。
          return bindKeyOf(command.cwd)
        case 'assign':
          return 'assign:' + command.name
        case 'renamePack':
          return 'renamePack:' + command.packId
        case 'renameGroup':
          return 'renameGroup:' + command.groupId
        default:
          // 新建、复制与删除没有可覆盖的目标：每条都是独立一次决定。
          return null
      }
    }

    /**
     * 待保存改动（见 ADR 0006）。
     *
     * 点一下只入队，不发写请求；队列非空时每次变化都用 `dryRun` 试算一次，
     * 拿服务端算好的视图来渲染——浏览器不复制求值链（根术语表「生效视图」）。
     * 点「保存」才把整批命令写盘。
     *
     * 队列活在这一次挂载里：关闭面板即丢。跨面板保留会被「我到底存了没」拖住，
     * 而用户关掉面板再回来时通常已经不记得点过什么了。
     */
    /**
     * 待保存队列的纯部分：只有条目数组与键规则，不碰 React（见 ADR 0006）。
     *
     * `keyOf` 决定「同键后写覆盖」：键不为 null 时先删掉同键的旧条目再追加；新建与
     * 删除这类没有可覆盖目标的命令键为 null，每条都独立存在。
     *
     * 每次变更都换一个新数组：试算 effect 靠引用变化重跑。
     */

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

    /** 内置 pack 的显示名。数据里仍是 `default`，不写盘，也不参与重名校验。 */

    function packItemOf(pack, name) {
      if (pack === null || pack === undefined || !pack.items) return null
      // hasOwn：`items['toString']` 会拿到原型上的函数，被当成「用户设过这个键」。
      if (!Object.hasOwn(pack.items, name)) return null
      const value = pack.items[name]
      return typeof value === 'boolean' ? value : null
    }

    /** 选中 pack 里这一组的显式值；没有键返回 null（跟随）。 */
    function packGroupOf(pack, groupId) {
      if (pack === null || pack === undefined || !pack.groups || groupId === null || groupId === undefined) return null
      if (!Object.hasOwn(pack.groups, groupId)) return null
      const value = pack.groups[groupId]
      return typeof value === 'boolean' ? value : null
    }

    /**
     * 这一项在选中 pack 里「跟随」时会落到哪。
     *
     * 与 `effective.ts` 的 `landing` 同一条规则，只是把「工作区绑定的 pack」换成
     * 「选中的 pack」：先看这张 pack 的组记录，再走 default 层的项、组，最后内置缺省开。
     */
    function landingOf(pack, defaultPack, name, groupId) {
      const byGroup = packGroupOf(pack, groupId)
      if (byGroup !== null) return byGroup
      const byItem = packItemOf(defaultPack, name)
      if (byItem !== null) return byItem
      const defaultGroup = packGroupOf(defaultPack, groupId)
      if (defaultGroup !== null) return defaultGroup
      return true
    }

    /**
     * 分包页的排序档位。
     *
     * 与 core 的 `rankOf` 同一条规则，输入换成「选中 pack 的显式记录」。名字带 `pack`
     * 前缀是为了与工作区那条链区分：`scripts/check-panels.mjs` 禁止客户端再写一遍
     * `rankOf`，挡的是工作区求值链回潮，不是这里。
     */

    function uiOf(view) {
      if (!view) return null
      if (view.ui) return view.ui
      return { [SHOW_OFFICIAL_FIELD]: false, ...UI_DEFAULTS }
    }

    /**
     * 工作区清单的比较键：归一化后的路径。大小写不敏感、数字按自然序
     * （`proj2` 在 `proj10` 前），中文目录按拼音。
     *
     * 清单是全局的：排序与当前会话、当前目录无关，同一批目录每次排成同一个序。
     */


/**
 * 本包的面板业务面：三页的内容、chip 的内容、以及 `apply` 的装配。
 *
 * 它不是可直接加载的文件——构建器把 `scripts/client-shared/panel-base.js` 拼在它前面，
 * 再套上 `window.__ModuleLoader__.load` 的外壳，产出 `client/client.js`（见 ADR-0017）。
 */

    const PANEL_ID = 'skill-pack'
    const CHIP_ID = 'skill-pack-chip'
    const MODAL_ID = 'skill-pack-chip-modal'
    const TITLE = 'Skill Pack'
    /** 外壳注册设置页分区时读它；组件本身留在本域闭包里。 */
    let __settingsView = null
    /** 外壳渲染合并弹层时把本域的 host 交出去（只有 model 的弹层用它）。 */
    let __chipHost = null

    // ---------- 面板 ----------

    function useGlobalView() {
      const [state, setState] = useState({ loading: true, error: null, data: null })
      // 单调序号：连点时多个请求同时在途，旧响应可能后到；只认最后一次。
      const seq = useRef(0)

      const load = useCallback(async () => {
        const mine = (seq.current += 1)
        try {
          // 带当前会话：服务端用它的 scope 读清单，否则会退回到 list() 的第一个。
          const data = await api.global(env.sessionId)
          if (mine === seq.current) setState({ loading: false, error: null, data: data })
          return data
        } catch (error) {
          if (mine === seq.current) {
            setState({ loading: false, error: String(error.message || error), data: null })
          }
          return null
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      const run = useCallback(
        async (commands) => {
          const mine = (seq.current += 1)
          try {
            const data = await api.apply(commands)
            if (mine === seq.current) {
              setState({ loading: false, error: null, data: data })
              // 绑定改了要把 chip 上的 pack 名一起更新：chip 直接读当前会话的工作区视图，
              // 与设置页之间没有通道，只能在这里主动重读一次。
              if (commands.some((command) => command.op === 'bind')) refreshChipName(env.sessionId)
            }
            return true
          } catch (error) {
            if (mine === seq.current) {
              setState((prev) => ({ ...prev, error: String(error.message || error) }))
            }
            await load()
            return false
          }
        },
        [load],
      )

      return {
        state: state,
        run: run,
        reload: load,
        /** 把一次写盘返回的视图直接装进去：保存与试算返回的是同一种视图，不必再读一遍。 */
        accept: useCallback((data) => {
          seq.current += 1
          setState({ loading: false, error: null, data: data })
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
     * chip 的弹层：这张 pack 与默认差在哪，就地切换。
     *
     * 选「默认」发 `packId: null`（解除绑定），不是写一个 default 的 id——
     * 未绑定与悬空引用在服务端是同一种状态。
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
                      className: 'dsh-space-pack-skill-row dsh-skill-pack-row',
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
    /** chip 与设置页共用的图标；`size` 缺省 14（对齐官方 glyph），设置页会传 16。 */
    function ChipIcon(props) {
      const size = props && props.size ? props.size : 14
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', {
          d: 'M3 4h10M3 8h6M3 12h8',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          fill: 'none',
        }),
      )
    }

    // ---------- 设置页 ----------

    function SettingRow(props) {
      return h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '10px 0',
            borderTop: '1px solid ' + T.border,
          },
        },
        h(
          'div',
          { style: { flex: '1 1 auto', minWidth: 0 } },
          h('div', { style: { color: T.text, fontSize: '13px' } }, props.label),
          props.hint ? h('div', { style: { color: T.dim, fontSize: '11px', marginTop: '2px' } }, props.hint) : null,
        ),
        h(Switch, { on: props.on, onChange: props.onChange }),
      )
    }

    /** 设置页的三页，顺序固定：分组 → 分包 → 工作区。 */
    const TABS = [
      { value: 'groups', label: '分组' },
      { value: 'packs', label: '分包' },
      { value: 'workspace', label: '工作区' },
    ]

    /**
     * 设置 → Skill Pack。
     *
     * 三页：分组管结构（项与分组），分包管 pack 名册与包内开关，工作区管目录到
     * pack 的绑定。「当前页」与「默认页」是两件事：切页只改当前页，打开设置时落在
     * 哪一页由顶部那组单选写盘（`ui.defaultTab`）——两者混成一个状态时，
     * 「临时看一眼分包」会顺手改掉用户的默认页。
     */
    function SettingsPanel(props) {
      const host = props.host
      const view = useGlobalView()
      const { state, run, accept } = view
      // 当前页只由分页按钮切；初值取 `ui.defaultTab`，之后不再跟随任何外部请求。
      const [tab, setTab] = useState(null)
      const [busy, setBusy] = useState(false)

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
      /**
       * 删除：当场写盘，并把队列里引用它的命令剔掉。
       *
       * 只对**磁盘上真实存在**的对象调用——刚新建还没保存的那些，行上不给删除按钮：
       * 它们在磁盘上没有实体，删掉没有意义，真发一条 delete 过去服务端只会回
       * 「不存在，已忽略」，一条用户看不懂的告警，而那条「新建」命令还留在队列里，
       * 对象过一会儿又冒出来。想反悔，用「撤销」。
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

      /** 引用某个分组的待保存命令：改它的名、给它设组级开关、把项归到它。 */
      const groupDeps = (groupId) => (command) => {
        if (command.op === 'packGroup' || command.op === 'renameGroup') return command.groupId === groupId
        if (command.op === 'assign') return command.groupId === groupId
        return false
      }

      /**
       * 引用某张 pack 的待保存命令：改名、项级/组级开关、绑定到它。
       *
       * `duplicatePack` 的 packId 是**源**，不是目标：副本一旦生成就与原 pack 无关，
       * 删掉源不该顺手取消「复制它」这条命令。
       */
      const packDeps = (packId) => (command) => command.op !== 'duplicatePack' && command.packId === packId

      const base = state.data
      // 有待保存改动时，面板按「试算视图」渲染；否则就是真实视图。
      const data = pending.preview.data !== null ? pending.preview.data : base
      const ui = uiOf(data)
      const defaultTab = ui ? ui.defaultTab : 'groups'
      const current = tab !== null ? tab : defaultTab

      if (state.loading) return h('div', { style: S.hint }, '加载中…')
      if (!data) return h('div', { style: S.error }, state.error || '读取失败')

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
          { style: { ...S.hint, marginTop: '4px' } },
          '一张 pack 是一套具名策略：工作区绑到哪个 pack，就按哪套开关生效；未绑定按默认。改动先攒着，点「保存」才写盘。',
        ),
        // 提示放在分页按钮之前：与 model / plugin 两域同一位置，切换分页时不会
        // 因为提示跟着某一页走而「消失」。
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
            h(Picker, {
              value: defaultTab,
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
            hint: '关掉后合并 chip 里不再出现技能那一段；三个域全关掉才隐藏入口。立刻生效。',
            on: ui.showChip !== false,
            onChange: (value) => run([{ op: 'showChip', value: value }]),
          }),
        ),
        h(
          'div',
          { style: { marginTop: '10px' } },
          h(Segmented, { value: current, onChange: setTab, options: TABS }),
        ),
        state.error ? h('div', { style: { ...S.error, marginTop: '8px' } }, state.error) : null,
        // 「显示官方技能」只影响列表：分组页要它才看得见官方技能，分包页要靠它
        // 才能给官方技能设开关。工作区页是绑定表，与列不列官方项无关，因此不显示。
        current === 'workspace'
          ? null
          : h(SettingRow, {
              label: '显示官方技能',
              hint: '官方 @deepseek-ai 技能默认不上面板，但模型仍可调用；打开后可逐项关闭。',
              on: ui.showOfficialSkills === true,
              onChange: (value) => run([{ op: 'showOfficialSkills', value: value }]),
            }),
        current === 'groups'
          ? h(
              'div',
              null,
              h(GroupsPage, {
                data: data,
                base: base,
                run: run,
                queue: enqueue,
                pending: pending,
                notify: notify,
                onDeleteGroup: (groupId, name) =>
                  deleteWith(name, groupDeps(groupId), [{ op: 'deleteGroup', groupId: groupId }]),
              }),
            )
          : null,
        current === 'packs'
          ? h(PackSettings, {
              data: data,
              base: base,
              run: run,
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
              run: run,
              queue: enqueue,
              pending: pending,
              host: host,
            })
          : null,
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

    /**
     * 「分组」页：只做结构，不做策略。
     *
     * 按分组折叠展示成员，展开后在行内直接改归属；开关不在这里——它属于 pack，
     * 由「分包」页按 pack 设置。一页只做一件事，否则同一个开关会有两个入口。
     *
     * 顺序是「新建 → 搜索 → 列表」：新建入口在列表底下时，用户要滚到最底才看得见。
     * 搜索同时匹配分组名——搜「三维」多半是想找那一组，而不是名字里恰好含这两个
     * 字的项，所以组名命中时整组保留。
     */
    function GroupsPage(props) {
      const data = props.data
      const base = props.base || props.data
      const run = props.run
      const queue = props.queue
      const frozen = props.pending ? props.pending.count > 0 : false
      const [query, setQuery] = useState('')
      const [collapsed, setCollapsed] = useState({})
      const [editing, setEditing] = useState(null)
      /** 批量归组的目标分组；`''` 表示未分组。 */
      const [bulkGroup, setBulkGroup] = useState('')

      const groups = data.groups.groups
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
          needle === '' ? true : (row.name + ' ' + row.description).toLowerCase().indexOf(needle) >= 0
        const byId = new Map()
        const loose = []
        for (const row of data.skills) {
          const gid = row.groupId
          if (gid === null || gid === undefined || gid === '' || !groups.some((group) => group.id === gid)) {
            if (matchRow(row)) loose.push(row)
            continue
          }
          if (!byId.has(gid)) byId.set(gid, [])
          byId.get(gid).push(row)
        }
        /*
         * 待保存期间冻结排序：分组按**改动前**的名字排。
         *
         * 不能直接按新名字排：改完名的那一组会立刻跳到新位置，下一次点击就落在别的组上。
         * 也不能按 `base` 数组的原始位置排——列表平时是按名字排的，两者顺序本来就不同，
         * 那样一进入待保存状态反而会重排一次（第一版就是这么错的）。
         * 正确的冻结是「沿用改动前的排序键」：组 id 与技能名都不变，只有分组名要回溯。
         */
        const baseGroupName = frozenGroupNames(base, frozen)
        const byName = (a, b) => a.name.localeCompare(b.name, 'zh')
        // 技能名不可改，组内成员按名字排在任何状态下都稳定。
        const sortRows = (rows) => rows.slice().sort(byName)
        const sortGroups = (list) =>
          list.slice().sort((a, b) => {
            const left = frozen && baseGroupName.has(a.id) ? baseGroupName.get(a.id) : a.name
            const right = frozen && baseGroupName.has(b.id) ? baseGroupName.get(b.id) : b.name
            return String(left).localeCompare(String(right), 'zh')
          })
        // 未分组恒在最上：新装的项先落这里，用户第一眼要看到的就是它。
        const out = [{ id: null, name: '未分组', rows: sortRows(loose) }]
        for (const group of sortGroups([...groups])) {
          const members = byId.get(group.id) || []
          const groupHit = needle !== '' && group.name.toLowerCase().indexOf(needle) >= 0
          out.push({
            id: group.id,
            name: group.name,
            rows: sortRows(groupHit ? members : members.filter(matchRow)),
          })
        }
        return out
      }, [data.skills, groups, needle, base, frozen])

      const searching = needle !== ''
      const total = buckets.reduce((sum, bucket) => sum + bucket.rows.length, 0)
      /** 当前筛选命中的项（跨分组拍平），批量归组的对象。 */
      const matched = buckets.reduce((list, bucket) => list.concat(bucket.rows), [])
      const assignTo = (row, groupId) =>
        queue([{ op: 'assign', name: row.name, groupId: groupId === '' ? null : groupId }])

      /**
       * 改名：撞上已有名字时当场说一句，不入队。
       *
       * 交给服务端拒也行，但那一步会让整份 groups.json 这次不应用——保存后队列清空、
       * 名字悄悄没改，用户只会觉得「点了没反应」。
       */
      const renameGroup = (groupId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        if (groups.some((group) => group.id !== groupId && group.name === trimmed)) {
          if (props.notify) props.notify('已存在同名分组：' + trimmed)
          return
        }
        queue([{ op: 'renameGroup', groupId: groupId, name: trimmed }])
      }
      // 一批 assign 走同一次请求：逐个发在几十项时会被乱序返回的响应来回覆盖。
      const assignAll = () => {
        if (matched.length === 0) return
        queue(
          matched.map((row) => ({
            op: 'assign',
            name: row.name,
            groupId: bulkGroup === '' ? null : bulkGroup,
          })),
        )
      }

      return h(
        'div',
        { style: { marginTop: '12px' } },
        h(
          'div',
          { style: { ...S.hint, marginBottom: '6px' } },
          '点分组展开成员，在行内直接改归属。开关不在这里——去「分包」页按 pack 设置。',
        ),
        h(GroupCreator, {
          onCreate: (name) => queue([{ op: 'createGroup', name: name }]),
          existing: groups.map((group) => group.name),
          onReject: props.notify,
        }),
        h(
          'div',
          { style: S.bar },
          h('input', {
            style: S.input,
            placeholder: '搜索名字、描述或分组名',
            value: query,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: stopEscape,
          }),
          h('span', { style: S.hint }, total + ' 项'),
        ),
        h(
          'div',
          { style: { ...S.bar, marginTop: '0' } },
          h('span', { style: S.hint }, '把当前 ' + matched.length + ' 项归到'),
          h(
            'div',
            { style: { flex: '0 0 auto', minWidth: '130px' } },
            h(Picker, {
              value: bulkGroup,
              options: [
                { value: '', label: '未分组' },
                ...groups.map((group) => ({ value: group.id, label: group.name })),
              ],
              onChange: (next) => setBulkGroup(next),
            }),
          ),
          h(
            Button,
            {
              onClick: assignAll,
              disabled: matched.length === 0,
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
                className: 'dsh-space-pack-skill-row dsh-skill-pack-row',
                'data-state':
                  bucket.id !== null && props.pending && props.pending.keys.has('renameGroup:' + bucket.id)
                    ? 'pending'
                    : undefined,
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
                      setEditing(null)
                      renameGroup(bucket.id, bucket.name, event.target.value)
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
              h('span', { style: S.badge }, bucket.rows.length + ' 项'),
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
                      { key: row.name, style: S.row },
                      h(
                        'div',
                        { style: S.rowMain },
                        h(
                          'div',
                          { style: S.rowName },
                          row.name,
                          row.origin ? h('span', { style: S.origin }, row.origin) : null,
                        ),
                        h('div', { style: S.rowDesc, title: row.description }, row.description),
                      ),
                      row.official ? h('span', { style: S.badge }, '官方') : null,
                      h(
                        'div',
                        { style: { flex: '0 0 auto', minWidth: '128px' } },
                        h(Picker, {
                          value: bucket.id === null ? '' : bucket.id,
                          options: [
                            { value: '', label: '未分组' },
                            ...groups.map((group) => ({ value: group.id, label: group.name })),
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

    /** 「分包」页：包名册 → 包内开关，自上而下两块。工作区绑定已独立成一页。 */
    function PackSettings(props) {
      const data = props.data
      const base = props.base || props.data
      const run = props.run
      const queue = props.queue
      const pending = props.pending || { count: 0, keys: new Set() }
      const frozen = pending.count > 0
      const packs = orderPacks(data.packs, base.packs, frozen)
      /** 磁盘上真实存在的 pack id；刚新建还没保存的那些不在里面。 */
      const realPackIds = new Set((base.packs || []).map((entry) => entry.id))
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
      /** `default` 没有上一层，未记录直接显示成「开」，排序也按开算。 */
      const isDefault = pack === null || pack.id === DEFAULT_PACK_ID
      /** 已注册遮蔽但复验仍可见：同层被别的插件先占了，这条关不掉。 */
      const stuck = new Set(Array.isArray(data.stuck) ? data.stuck : [])

      /*
       * 排序键的来源：待保存期间用改动前的 pack（`sortPack`），位置因此不会跟着
       * 未保存的值乱跳；保存之后才按新值重排。
       */
      const basePack = frozen ? packById(base.packs, selected) : pack
      const sortPack = basePack !== null ? basePack : pack
      const sortDefault = frozen ? defaultPackOf(base.packs) : defaultPack

      /** 分组在改动前的名字：冻结排序时用它当键，否则改名的组会立刻跳位。 */
      const baseGroupName = useMemo(() => {
        const map = new Map()
        for (const group of base.groups ? base.groups.groups : []) map.set(group.id, group.name)
        return map
      }, [base])
      /**
       * 新建或复制后选中新出现的那一张。
       *
       * 两者都要选中：不选中的话，用户接着改开关时改的是**上一张** pack，新包保存
       * 下来是空的——看起来就是「新建的包丢了」。
       */
      useEffect(() => {
        const before = wanted.current
        if (before === null) return
        const found = packs.find((entry) => before.has(entry.id) === false)
        if (found === undefined) return
        wanted.current = null
        setSelected(found.id)
      }, [packs])

      /** 这张 pack 有没有未保存的改动：改名、项级或组级开关任一命中即算。 */      const dirtyOf = (packId) => {
        const itemPrefix = 'packItem:' + packId + ':'
        const groupPrefix = 'packGroup:' + packId + ':'
        for (const key of pending.keys) {
          if (key === 'renamePack:' + packId) return true
          if (key.indexOf(itemPrefix) === 0 || key.indexOf(groupPrefix) === 0) return true
        }
        return false
      }

      const items = useMemo(() => {
        const needle = query.trim().toLowerCase()
        // 命中组名等于命中整组：在分包页搜「前端」应该把该组的所有项都筛出来，
        // 而不是因为项名里没有「前端」两个字就报没结果。
        const hitGroups = new Set()
        if (needle !== '') {
          for (const group of data.groups.groups) {
            if (group.name.toLowerCase().indexOf(needle) >= 0) hitGroups.add(group.id)
          }
        }
        const visible =
          needle === ''
            ? [...data.skills]
            : data.skills.filter((row) => {
                if ((row.name + ' ' + row.description).toLowerCase().indexOf(needle) >= 0) return true
                const gid = groupIdOf(row)
                return gid !== null && hitGroups.has(gid)
              })
        // 顺序是「开 > 关 > 跟随(开) > 跟随(关)」：显式决定过的排在前面，
        // 跟随项再按它实际会落到开还是关分档。同档按名字排。
        //
        // 档位按**选中那张 pack** 算，不按工作区绑定的那张：分包页编辑的是前者。
        // 待保存期间用改动前那份视图（`sortPack`）：否则拨一个开关就把行挪到另一档，
        // 下一次点击会落在别的行上。
        const rankOfRow = (row) => {
          const gid = groupIdOf(row)
          return RANK_ORDER[
            packRankOf(packItemOf(sortPack, row.name), isDefault, landingOf(sortPack, sortDefault, row.name, gid))
          ]
        }
        return visible.sort((a, b) => {
          const left = rankOfRow(a)
          const right = rankOfRow(b)
          if (left !== right) return left - right
          return a.name.localeCompare(b.name, 'zh')
        })
      }, [data.skills, data.groups.groups, data.groups.assignments, query, pack, defaultPack, isDefault, sortPack, sortDefault])

      /** 分组同样「开 > 关 > 跟随(开) > 跟随(关)」，同样按选中那张 pack 算。 */
      const groupRanks = useMemo(() => {
        const out = {}
        for (const group of data.groups.groups) {
          const own = packGroupOf(sortPack, group.id)
          const landing = packGroupOf(sortDefault, group.id) ?? true
          out[group.id] = packRankOf(own, isDefault, landing)
        }
        return out
      }, [data.groups.groups, sortPack, sortDefault])
      const orderedGroups = useMemo(() => {
        return [...data.groups.groups].sort((a, b) => {
          // 组级档位与行的档位用同一条规则，同样按选中那张 pack 算。
          const left = RANK_ORDER[groupRanks[a.id]] ?? RANK_ORDER['follow-on']
          const right = RANK_ORDER[groupRanks[b.id]] ?? RANK_ORDER['follow-on']
          if (left !== right) return left - right
          // 兜底按「改动前」的名字：否则改个组名，这一组就跳到新位置。
          const leftName = frozen && baseGroupName.has(a.id) ? baseGroupName.get(a.id) : a.name
          const rightName = frozen && baseGroupName.has(b.id) ? baseGroupName.get(b.id) : b.name
          return String(leftName).localeCompare(String(rightName), 'zh')
        })
      }, [data.groups.groups, sortPack, isDefault, sortDefault, frozen, baseGroupName])

      const groupCounts = useMemo(() => {
        const counts = {}
        for (const row of data.skills) {
          const gid = groupIdOf(row)
          if (gid === null) continue
          counts[gid] = (counts[gid] || 0) + 1
        }
        return counts
      }, [data.skills])

      if (pack === null) return h('div', { style: S.hint }, '没有可用的 pack')

      /** 改名：与新建同样先在本地查重，别让服务端拒掉整份 packs.json。 */
      const renamePack = (packId, current, next) => {
        const trimmed = String(next || '').trim()
        if (trimmed === '' || trimmed === current) return
        if (packs.some((entry) => entry.id !== packId && entry.name === trimmed)) {
          if (props.notify) props.notify('已存在同名 pack：' + trimmed)
          return
        }
        queue([{ op: 'renamePack', packId: packId, name: trimmed }])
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
      const overrides = (entry) => Object.keys(entry.items).length + Object.keys(entry.groups).length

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
                className: 'dsh-space-pack-skill-row dsh-skill-pack-row',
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
                      setEditing(null)
                      renamePack(entry.id, entry.name, event.target.value)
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
                      title: entry.builtin ? '' : '双击改名',
                      onDoubleClick: entry.builtin
                        ? undefined
                        : (event) => {
                            event.stopPropagation()
                            setEditing(entry.id)
                          },
                    },
                    packLabel(entry),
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
                      title: '删除 pack（指向它的绑定会变成悬空引用，按默认求值；不可撤销）',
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
            { style: { display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' } },
            h('input', {
              style: { ...S.input, flex: '0 0 200px' },
              placeholder: '新 pack 名',
              value: newName,
              onChange: (event) => setNewName(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') createPack()
                // 不拦住冒泡，宿主的设置弹层会把这次 Esc 当成「关闭面板」，用户刚输入的名字一起没了。
                stopEscape(event)
              },
            }),
            h(Button, { onClick: createPack }, '新建 pack'),
          ),
        ),

        // 2. 包内开关
        h(
          'div',
          { style: S.block },
          h('div', { style: S.blockTitleSticky }, '包内开关：' + packLabel(pack)),
          h(
            'div',
            { style: { ...S.hint, marginBottom: '8px' } },
            '每个开关三态：开 / 关 / 跟随。「跟随」是独立的第三个选项——显式关掉与「这张 pack 不表态」是两件事。',
          ),
          data.groups.groups.length === 0
            ? h('div', { style: S.hint }, '还没有分组。到「分组」页新建，或直接在下面逐项设置。')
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
                      padding: '4px 8px',
                      borderTop: '1px solid ' + T.border,
                      background: pending.keys.has('packGroup:' + pack.id + ':' + group.id)
                        ? T.pendingBg
                        : undefined,
                    },
                  },
                  h('span', { style: { ...S.groupName, flex: '1 1 auto' } }, group.name),
                  h('span', { style: S.badge }, (groupCounts[group.id] || 0) + ' 项'),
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
          h('div', { style: { ...S.bar, marginTop: '10px' } },
            h('input', {
              style: S.input,
              placeholder: '搜索名字或描述',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              onKeyDown: stopEscape,
            }),
            h('span', { style: S.hint }, items.length + ' 项'),
          ),
          items.length === 0
            ? h('div', { style: S.empty }, '没有匹配的项')
            : items.map((row) => {
                // 读选中那张 pack 的原始记录：`row.itemWorkspace` 是工作区绑定的那张。
                const value = packItemOf(pack, row.name)
                const gid = groupIdOf(row)
                const inherited = landingOf(pack, defaultPack, row.name, gid)
                return h(
                  'div',
                  {
                    key: row.name,
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '4px 8px',
                      borderTop: '1px solid ' + T.border,
                      background: pending.keys.has('packItem:' + pack.id + ':' + row.name)
                        ? T.pendingBg
                        : undefined,
                    },
                  },
                  h(
                    'div',
                    { style: S.rowMain },
                    h('div', { style: S.rowName }, row.name, row.origin
                      ? h('span', { style: S.origin }, row.origin)
                      : null),
                    h('div', { style: S.rowDesc, title: row.description }, row.description),
                  ),
                  h('span', { style: S.badge }, gid === null ? '未分组' : groupNameOf(data.groups.groups, gid)),
                  stuck.has(row.name)
                    ? h(
                        'span',
                        {
                          style: { ...S.badge, color: T.error, borderColor: T.error },
                          title: '同层已被别的插件先注册，关闭不生效',
                        },
                        '关不掉',
                      )
                    : null,
                  row.open === null
                    ? h(
                        'span',
                        {
                          style: { ...S.badge, color: T.dim },
                          title: '清单不完整：这一行此刻没有生效状态，改动会在清单补齐后生效',
                        },
                        '未生效',
                      )
                    : null,
                  value === null && !isDefault
                    ? h('span', { style: { ...S.hint, whiteSpace: 'nowrap' } }, inherited ? '跟随（开）' : '跟随（关）')
                    : null,
                  h(TriState, {
                    value: value,
                    allowInherit: !isDefault,
                    onChange: (next) => queue([{ op: 'packItem', packId: pack.id, name: row.name, value: next }]),
                  }),
                )
              }),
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
     * 绑定保存时会对所有 live 会话重新求值（`reapply`），不是只影响新会话：
     * 每个 Agent 按自己的 cwd 重新读绑定，改动落在下一个回合边界。
     */
    function WorkspacePage(props) {
      const data = props.data
      const run = props.run
      const queue = props.queue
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
          '切换会话或重新启用插件后，输入框的 / 候选可能还是旧的：宿主按会话缓存 skill 清单。刷新页面即可。',
        ),
        !settled
          ? h('div', { style: S.hint }, '读取会话列表…')
          : paths.length === 0
            ? h('div', { style: S.empty }, '还没有开过会话的目录。开一个会话后这里就会出现。')
            : paths.map((cwd) => {
                const bound = bindingOf(data.bindings, cwd)
                // 内置 default 与「未绑定」等价（服务端把 bind default 当解绑）：两者都显示成
                // 「默认」，否则下拉里会出现两个同名的默认项。悬空引用同样落到「默认」。
                const value =
                  bound === null || bound === DEFAULT_PACK_ID || !hasPack(data.packs, bound) ? '' : bound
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
                    h(Picker, {
                      value: value === '' ? '' : value,
                      options: [
                        { value: '', label: '默认' },
                        // 内置 default 与「默认」等价（服务端把 bind default 当解绑），
                        // 列出来只会让人以为有两个不同的选择。
                        ...data.packs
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
    /** chip 的请求序号：快速切会话时丢弃旧响应，避免显示上一个会话的 pack 名。 */
    let chipSeq = 0

    function refreshChipName(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        chipName.set(null)
        return
      }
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
      __internals: { pendingKey, createQueue, frozenGroupNames, usePending, orderPacks, listWorkspaceCwds, TABS, GroupsPage, PackSettings, WorkspacePage, PendingBar },
      // `remote` 与 `remote.session` 都是独立服务名：只声明 `remote` 拿不到 session。
      // 声明是「服务在不在 ctx 上」的唯一开关；取用仍要 try/catch（ctx.get 对取不到的
      // 已声明服务会抛错）。缺了这两个，工作区页会空着。
      inject: ['slots', 'remote', 'remote.session'],
      apply(ctx) {
        // 兜底：client 模块的 apply 抛错会把 web boot 判成 entry failed，桌面端整个起不来。
        // 任何意外都只降级成「面板不出来」，绝不连坐宿主。
        try {
          onWriteCommitted = () => ctx.__spacePack?.refreshChip?.()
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
          __settingsView = { section: SettingsSection, title: TITLE, order: 60 }
          __chipHost = host
          // 设置页侧栏的图标：宿主给 `settings.section.icon` 留了槽位，按 section 的 id
          // 匹配。不注册就落到 `navIcon(id)` 的通用齿轮上，那一排分不清谁是谁。
          const SettingsIcon = (props) => h(ChipIcon, { size: props && props.size ? props.size : 16 })

          // chip 与弹层已由外壳统一注册（见 shell.js 的 `space-pack-chip`）：本域只交出
          // `chipModal` / `chipHost` 两个出口，不再自己挂槽位、不再维护一份开关状态。
          // 2026-12-12 删掉的是 `SkillChip`、`ChipOverlay`、`notifyChip` 那套订阅，以及
          // 只为算 `ui.showChip` 而多发的一次 `api.global()`——它已经没有消费者。
        } catch (error) {
          console.error('dsh-skill-pack: 客户端初始化失败', error)
        }
      },
    }

    })()

    // ---------- Space Pack 外壳 ----------
    //
    // 四份业务面各自是一个 IIFE，返回 panel.js 末尾那个 `{ __internals, inject, apply }`。
    // 外壳做四件事：合并 inject、按序调用四个 apply、统一注册设置页分区与入口图标、
    // 注册 chip 与弹层（ADR-0023）。
    //
    // 设置页的四个域现在是一个 section 里的四个 tab：各域把自己的 SettingsSection 通过
    // `settingsView()` 交出来，外壳负责 tab 行、选中态与「启用优先」的排序。
    // chip 与弹层也由外壳统一注册（见下方 SpaceChip / SpaceChipOverlay）。

    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useSyncExternalStore } = React

    const SPACE_SECTION_ID = 'space-pack'
    const SPACE_TITLE = 'Space Pack'

    /**
     * POST 一个信封路由，返回 `value`。
     *
     * 与协议层 `post`（`panel-protocol.js`）同一个约定：HTTP 恒 200，结论在信封里；
     * `ok === false` **抛错**，调用方只写成功分支，失败落到 `.catch`。
     *
     * 原先这里直接 `response.json()`、把整个信封交出去，四个调用点各自解包
     * `payload?.value?.x`——`ok: false` 时静默拿到 `undefined`，界面停在「加载中…」
     * 或「没有可用的域」，而错误被吞掉。同一个 IIFE 里两套传输约定，调用者必须
     * 记住自己站在哪一边。
     */
    async function spacePost(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        cache: 'no-store',
      })
      const payload = await response.json()
      if (payload === null || typeof payload !== 'object' || payload.ok !== true) {
        throw new Error((payload && payload.error && payload.error.message) || '请求失败')
      }
      return payload.value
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
      const rebuild = (value) => {
        const enabled = value?.settings?.domains ?? {}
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
          .then((value) => {
            if (alive) rebuild(value)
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
          .then((value) => {
            rebuild(value)
            refreshChipNow()
          })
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

    /** 回退态的短标签：读不到状态、或非默认覆盖全被「显示入口」隐藏时显示。 */
    const SPACE_FALLBACK_LABEL = 'SP'
    /** 全默认态的文本；前面配四宫格图标。 */
    const SPACE_DEFAULT_LABEL = '默认'

    /** 四宫格图标：与包图标 icon.svg 同一副路径，颜色随 currentColor。 */
    function SpaceGlyph(size = 16) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('rect', { key: 'tl', x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.8 }),
        h('rect', { key: 'tr', x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.8 }),
        h('rect', { key: 'bl', x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.8 }),
        h('rect', { key: 'br', x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.8 }),
      )
    }

    /** 设置页侧栏的入口图标：尺寸随 slot 传入，颜色随宿主导航文字。 */
    function SpaceNavIcon(props) {
      return SpaceGlyph(props && typeof props.size === 'number' ? props.size : 16)
    }

    const SPACE_CSS =
      '.space-pack-chip { height:28px; box-sizing:border-box; font-size:13px; line-height:20px; border-radius:var(--dsw-radius-sm,8px); gap:4px; display:inline-flex; align-items:center; padding:0 8px; border:none; background:transparent; color:var(--dsw-alias-label-secondary, GrayText); cursor:pointer }' +
      '.space-pack-chip[data-bound="true"] { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); font-weight:500 }' +
      '.space-pack-chip:hover { background:var(--dsw-alias-interactive-bg-hover) }' +
      '.space-pack-chip[data-bound="true"]:hover { background:color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.space-pack-chip:focus-visible { outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset:2px }' +
      '.space-pack-chip-icon { display:inline-flex; flex:0 0 auto; align-items:center }' +
      '.space-pack-chip-icon svg { display:block; width:16px; height:16px }' +
      // 宽屏只有全默认态带四宫格；强调态延续 emoji 分段。窄容器整枚折叠成四宫格，
      // 强调态靠浅底蓝字区分；回退态 SP 不折叠，照常显示文本。
      '.space-pack-chip[data-bound="true"] .space-pack-chip-icon { display:none }' +
      '@container (max-width: 640px) { .space-pack-chip[data-tone="default"] .space-pack-chip-text { display:none } .space-pack-chip[data-bound="true"] .space-pack-chip-icon { display:inline-flex } .space-pack-chip[data-bound="true"] .space-pack-chip-text { display:none } }'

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

    /**
     * 外壳持有的四域摘要快照：chip 与弹层的 tab 行都读它。
     *
     * 读取时机：会话变化（SpaceChip 的 sessionId effect），以及四域面板写盘成功、
     * 设置页切换域开关后经 `__spacePack.refreshChip()` 触发。`null` 表示还没读到
     * 或首次读取失败；刷新失败保留上一次已知快照，不把已显示的状态抹成 SP。
     */
    let spaceDomains = null
    const spaceDomainsListeners = new Set()
    let spaceDomainsSeq = 0
    function subscribeSpaceDomains(listener) {
      spaceDomainsListeners.add(listener)
      return () => spaceDomainsListeners.delete(listener)
    }
    function readSpaceDomains() {
      return spaceDomains
    }
    function setSpaceDomains(next) {
      spaceDomains = next
      for (const listener of spaceDomainsListeners) listener()
      // 四域全关时弹层不能独自留在屏幕上：入口没了就没有开关能关它。
      if (spaceChipOpen && spaceChipOf(spaceDomains, spaceChipMuted).tone === 'hidden') setSpaceChip(false)
    }
    /** 拉一次四域摘要；旧请求晚到不覆盖新快照。成功后 resolve 域列表，失败 resolve 上一次快照。 */
    function refreshSpaceDomains() {
      const sessionId = spaceSessionId
      if (sessionId === '') {
        spaceDomainsSeq += 1
        setSpaceDomains(null)
        return Promise.resolve(null)
      }
      const seq = ++spaceDomainsSeq
      return spacePost('/api/space-pack/state', { sessionId }).then(
        (value) => {
          if (seq !== spaceDomainsSeq) return spaceDomains
          const list = Array.isArray(value?.domains) ? value.domains : []
          setSpaceDomains(list)
          return list
        },
        () => spaceDomains,
      )
    }

    /** 有「在输入框右侧显示入口」开关的域。model 没有这个开关，只受域开关控制。 */
    const CHIP_SWITCH_DOMAINS = ['skill', 'mcp', 'plugin']

    /**
     * 哪些域的这个开关被关掉了（`ui.showChip === false`）。
     *
     * 三个开关**各管各的**：关掉一个，chip 文案里就少它那一段，不牵连另外两个。
     * 三个都关掉才隐藏 chip——那时没有域还想要入口了。
     */
    let spaceChipMuted = new Set()
    const spaceChipMutedListeners = new Set()
    function subscribeSpaceChipMuted(listener) {
      spaceChipMutedListeners.add(listener)
      return () => spaceChipMutedListeners.delete(listener)
    }
    function readSpaceChipMuted() {
      return spaceChipMuted
    }
    function allChipSwitchesOff() {
      return CHIP_SWITCH_DOMAINS.every((id) => spaceChipMuted.has(id))
    }
    function setSpaceChipMuted(next) {
      const same = next.size === spaceChipMuted.size && [...next].every((id) => spaceChipMuted.has(id))
      if (same) return
      spaceChipMuted = next
      if (allChipSwitchesOff()) {
        // 藏掉入口时顺手关掉已经打开的弹层：它会停在屏幕上，而没有开关能点。
        spaceChipOpen = false
        for (const listener of spaceChipListeners) listener()
      }
      for (const listener of spaceChipMutedListeners) listener()
    }

    /**
     * chip 的显示态与文案。
     *
     * - hidden：四域全关（状态已读到），或三域入口开关全关——不渲染入口。
     * - default：启用的域全在 default pack → 四宫格图标 + 「默认」，中性灰。
     * - configured：至少一个启用的域有非 default pack，且它的段没被 showChip 隐藏 →
     *   `🅢 标准 | 🅿 前端`，浅底蓝字；宽屏不带前导图标。
     * - fallback：加载中、读失败、或非默认覆盖全被入口开关隐藏 → 中性灰 `SP`，
     *   不带图标。不能拿它当「默认」，否则会谎报。
     *
     * 关闭的域不参与「是否全默认」：它此刻没有生效的 pack。分隔符 `|` 只连接实际显示的项。
     */
    function spaceChipOf(domains, muted) {
      if (CHIP_SWITCH_DOMAINS.every((id) => muted.has(id))) return { tone: 'hidden', text: '' }
      const list = Array.isArray(domains) ? domains.filter((domain) => domain !== null && typeof domain === 'object') : []
      const enabled = list.filter((domain) => domain.enabled === true)
      if (list.length > 0 && enabled.length === 0) return { tone: 'hidden', text: '' }
      const parts = []
      let hasOverride = false
      for (const domain of enabled) {
        if (domain.packId === 'default') continue
        hasOverride = true
        if (muted.has(domain.id)) continue
        parts.push((SPACE_EMOJI[domain.id] || '') + ' ' + domain.packName)
      }
      if (parts.length > 0) return { tone: 'configured', text: parts.join(' | ') }
      if (list.length > 0 && !hasOverride) return { tone: 'default', text: SPACE_DEFAULT_LABEL }
      return { tone: 'fallback', text: SPACE_FALLBACK_LABEL }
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
      const muted = useSyncExternalStore(subscribeSpaceChipMuted, readSpaceChipMuted, readSpaceChipMuted)
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const open = useSyncExternalStore(subscribeSpaceChip, readSpaceChip, readSpaceChip)
      const domains = useSyncExternalStore(subscribeSpaceDomains, readSpaceDomains, readSpaceDomains)

      useEffect(() => {
        spaceSessionId = sessionId
        void refreshSpaceDomains()
      }, [sessionId])

      const chip = spaceChipOf(domains, muted)
      if (chip.tone === 'hidden') return null
      const configured = chip.tone === 'configured'
      return h(
        'button',
        {
          type: 'button',
          className: 'space-pack-chip',
          'data-tone': chip.tone,
          'data-bound': configured ? 'true' : 'false',
          title: 'Space Pack：' + chip.text,
          onClick: () => setSpaceChip(!open),
        },
        h('style', { key: 'css' }, SPACE_CSS),
        ...(chip.tone === 'fallback'
          ? []
          : [h('span', { key: 'icon', className: 'space-pack-chip-icon', 'aria-hidden': 'true' }, SpaceGlyph())]),
        h('span', { key: 'text', className: 'space-pack-chip-text' }, chip.text),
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
      const muted = useSyncExternalStore(subscribeSpaceChipMuted, readSpaceChipMuted, readSpaceChipMuted)
      const open = useSyncExternalStore(subscribeSpaceChip, readSpaceChip, readSpaceChip)
      const storedDomains = useSyncExternalStore(subscribeSpaceDomains, readSpaceDomains, readSpaceDomains)
      const domains = Array.isArray(storedDomains) ? storedDomains : []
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
        refreshSpaceDomains().then((list) => {
          if (!alive || list === null) return
          setActive(initialTabOf(list))
        })
        return () => {
          alive = false
        }
      }, [open])

      if (!open || spaceChipOf(domains, muted).tone === 'hidden') return null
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

    /**
     * 读三域自己的「显示入口」开关。
     *
     * `ui.showChip` 是各域 policy 里的字段，只有全局视图带它。读不到或读失败一律
     * 按「开着」处理：宁可多一段文案，也不要让面板整个少一块。
     */
    async function readChipMuted() {
      const muted = new Set()
      await Promise.all(
        CHIP_SWITCH_DOMAINS.map(async (id) => {
          try {
            const value = await spacePost('/api/' + id + '-pack/global', {})
            const ui = value !== null && typeof value === 'object' ? value.ui : null
            if (ui !== null && ui !== undefined && ui.showChip === false) muted.add(id)
          } catch {
            // 读不到就当开着。
          }
        }),
      )
      return muted
    }

    /** 重读入口开关与四域摘要：四域写盘成功或设置页切换域开关后调用。 */
    function refreshChipNow() {
      void refreshSpaceDomains()
      void readChipMuted().then(setSpaceChipMuted, () => setSpaceChipMuted(new Set()))
    }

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
        // 外壳自己的：chip 的显示态、渲染结果与「哪些域的入口被关了」的读取。
        // 见 test/shell.test.js——这几段在闭包里，不给出口就只能靠人眼看 chip。
        shell: { spaceChipOf, SpaceChip, CHIP_SWITCH_DOMAINS, readChipMuted },
      },
      apply(ctx) {
        try {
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

          // 四域拿到的是同一个 `ctx`，那是外壳与它们之间唯一现成的通道——各域是独立 IIFE，
          // 共享层传不过去。四域面板写盘成功（protocol 的 onWriteCommitted 钩子）与
          // 设置页切换域开关后都调它：重读入口开关与四域摘要，chip 不用刷新页面即可更新。
          // ctx 不可扩展或属性被拒时只丢刷新，不连坐后面几段注册与外层 apply。
          try {
            ctx.__spacePack = { refreshChip: refreshChipNow }
          } catch (error) {
            try {
              console.error('[space-pack] 登记外壳刷新通道失败：', error)
            } catch {
              // 同上。
            }
          }
          // 装配时也读一次：插件重载后 chip 该显示哪几段，取决于盘上那三个开关。
          void readChipMuted().then(setSpaceChipMuted, () => undefined)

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

          // 设置页侧栏标签的四宫格图标：`settings.section.icon` 按同名 id 匹配（见上游 SettingsRoot）。
          try {
            ctx.slots.inject('settings.section.icon', () =>
              ctx.slots.register({ name: 'settings.section.icon', id: SPACE_SECTION_ID, order: 60 }, SpaceNavIcon),
            )
          } catch (error) {
            try {
              console.error('[space-pack] 设置页图标注册失败：', error)
            } catch {
              // 同上。
            }
          }
        } catch (error) {
          try {
            console.error('[space-pack] 外壳挂载失败：', error)
          } catch {
            // console 也不可用时无计可施。
          }
        }
      },
    }

  },
})
