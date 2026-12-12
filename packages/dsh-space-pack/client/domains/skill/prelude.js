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
