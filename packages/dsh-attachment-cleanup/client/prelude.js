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
