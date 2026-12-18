/**
 * 由 scripts/build-client.mjs 生成，不要手改。
 * 源码：packages/dsh-session-cleanup/client/prelude.js + scripts/client-shared/panel-base.js
 *      + 协议层 + packages/dsh-session-cleanup/client/panel.js
 */
window.__ModuleLoader__.load({
  id: '@dreanzy/dsh-session-cleanup',
  factory(require) {
/**
 * 本包给共享层的取值（见 ADR-0017）。
 *
 * 拼接顺序：本文件 → scripts/client-shared/panel-base.js
 *          → scripts/client-shared/panel-protocol.js → panel.js。
 *
 * 本包没有设置页、也没有 chip：共享层那一大套面板组件一条都用不上，但拼接形态要求
 * prelude 至少交出共享层在**求值期**就展开的三样：`T_EXTRA()`、`S_EXTRA()`、
 * `STALE_ITEM_LABEL`。少了任何一样，整个 client 模块加载即抛错，web boot 会把 entry
 * 判成 failed —— 桌面端起不来，不是「提醒不出现」。
 */

/** 共享层颜色表 `T` 的追加键。提醒卡片只用共享层已有的颜色，没有本包专属的。 */
const T_EXTRA = () => ({

})

/**
 * 共享层里「残留键」这一类的名字。
 *
 * 本包没有残留键页，这个字串永远不会被渲染；共享层的 `STALE_KIND_LABEL` 在求值期就要它。
 */
const STALE_ITEM_LABEL = '条目'

/**
 * 共享层样式表 `S` 的追加键：提醒卡片自己的排布。
 *
 * 颜色一律取 `--dsw-*` token（见 docs/ui-baseline.md 红线 1）：宿主的深色与浅色主题
 * 都改这一套变量，写死颜色在另一套主题下就是一块不跟主题的补丁。
 * 卡片本身没有 hover 态，所以底色可以内联；卡片里唯一有 hover 的控件是关闭按钮，
 * 它的颜色留在 `CHIP_CSS` 的类里，内联只给尺寸（红线 7）。
 */
const S_EXTRA = () => ({
      /**
       * 右下角的卡片：贴视口右下，宽度跟到 360px 为止，窄屏上留出 16px 边。
       * `z-index` 取 9999，与共享层的弹层同档：它要盖住会话内容，但不必盖住宿主自己的弹窗。
       */
      toast: {
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex: 9999,
        boxSizing: 'border-box',
        width: 'calc(100vw - 32px)',
        maxWidth: '360px',
        padding: '12px 14px',
        borderRadius: '12px',
        // 弹层底色用 bg-layer-1（= T.surface）：与页面同色，界线交给边框与阴影。
        background: T.surface,
        border: '1px solid ' + T.border,
        color: T.text,
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
        fontSize: '13px',
        lineHeight: 1.6,
      },
      /** 主文案让开右上角的关闭按钮，长文案自己折行。 */
      toastText: { paddingRight: '22px', wordBreak: 'break-word' },
      /** 副文案：「输入 /attachment-cleanup 查看」。占住左侧可用宽度，把「知道了」挤到右端。 */
      toastHint: { flex: '1 1 auto', minWidth: 0, color: T.dim, fontSize: '12px' },
      toastFoot: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' },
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
      '.dsh-session-cleanup-chip { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.35)); background: transparent; color: var(--dsw-alias-label-secondary, GrayText); font-weight: 400 }' +
      '.dsh-session-cleanup-chip[data-bound="true"] { border-color: transparent; background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); font-weight: 500 }' +
      '.dsh-session-cleanup-chip:hover { background: var(--dsw-alias-interactive-bg-hover) }' +
      '.dsh-session-cleanup-chip[data-bound="true"]:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }' +
      '.dsh-session-cleanup-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      '@container (max-width: 640px) { .dsh-session-cleanup-chip-text { display: none } }'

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
      '.dsh-session-cleanup-btn { transition: background 120ms ease, border-color 120ms ease, color 120ms ease }' +
      '.dsh-session-cleanup-btn-secondary { border-color: var(--dsw-alias-border-l1, rgba(127,127,127,0.3)); background: transparent; color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-session-cleanup-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }' +
      // 确认条上的次要按钮：无边框、浅灰底。照官方弹窗的「取消」——透明底 + 描边在浅色面板上
      // 会读成一条黑框，有底色才显得是按钮而不是一个框。
      '.dsh-session-cleanup-btn-quiet { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12)); color: var(--dsw-alias-label-primary, inherit) }' +
      '.dsh-session-cleanup-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-interactive-bg-hover)) }' +
      // 主操作：实心。官方弹窗的「保存」就是这个范式（`button-primary-fill` + `label-primary-foreground`）。
      '.dsh-session-cleanup-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff) }' +
      '.dsh-session-cleanup-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #33383f) }' +
      '.dsh-session-cleanup-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #c0392b) }' +
      '.dsh-session-cleanup-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.12)) }' +
      // 确认态照官方的 dangerButton：无边框，只换底色与字重。
      // 官方没有任何"加红描边"的危险按钮，那是我自己发明的，观感上像被框住的一块错误。
      '.dsh-session-cleanup-btn-danger[data-armed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.14)); color: var(--dsw-alias-state-error-primary, #c0392b); font-weight: 500 }' +
      '.dsh-session-cleanup-btn-danger[data-armed="true"]:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(192,57,43,0.22)) }' +
      '.dsh-session-cleanup-btn:disabled { opacity: 0.4; cursor: default }' +
      '.dsh-session-cleanup-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary); outline-offset: 2px }' +
      /*
       * 可点行的底色与 hover 全走类。
       *
       * 这几行的底色原本是内联写的（当前项灰底 / 待保存浅蓝），内联会压掉 `:hover`
       * ——红线 7 那条坑。改成 `data-state` 交给 CSS，两种状态与 hover 才能共存。
       */
      '.dsh-session-cleanup-row { transition: background 120ms ease; cursor: pointer }' +
      '.dsh-session-cleanup-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)) }' +
      // 「当前」用一块**实心浅填充**，不是加深边框：边框只差一档，用户看不出哪一行是当前
      // （官方设置页左栏的选中项也是整块底色）。
      //
      // 20% 中灰——与官方「跟随系统」那张卡片的选中底同一个量级。别往深里调：这条规则
      // 很长一段时间没命中（选择器 `.dsh-session-cleanup-row` 与三域硬编码的 `dsh-<域>-pack-row`
      // 对不上），于是「看着不够明显」被误判成颜色太浅，一度加到 40%，整行发黑。
      // 2026-12-12 给那些行补了 `dsh-session-cleanup-row` 类之后，浅色就够看了。
      '.dsh-session-cleanup-row[data-state="current"] { background: rgba(127,127,127,0.2) }' +
      '.dsh-session-cleanup-row[data-state="pending"] { background: ' + PENDING_BG + ' }'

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

      /**
       * 一个残留键对应的清理命令：按种类发不同的 op，键空间不同不能合并。
       *
       * 默认是 `name` + `packItem` 的老形状；行的字段/op 已迁到 `rowKey` + `packRow`
       * 的域（mcp）在 prelude 里声明 `STALE_CLEAR_COMMANDS` 覆盖，不能默认发老命令。
       */
      const commandsFor = typeof STALE_CLEAR_COMMANDS === 'function' ? STALE_CLEAR_COMMANDS : (entry) => {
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
      const className = 'dsh-session-cleanup-btn dsh-session-cleanup-btn-' + variant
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
     * 绑定操作的待保存键。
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
      global: '/api/session-cleanup/global',
      workspace: '/api/session-cleanup/workspace',
      apply: '/api/session-cleanup/apply',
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

  },
})
