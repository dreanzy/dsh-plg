import { join } from 'node:path'
import { homedir } from 'node:os'
import { readSettingsLang } from './session/listing.js'

/** dst 的界面语言就这两种；`/lang` 切了之后新开 scene 立即跟着变。 */
export type Lang = 'zh' | 'en'

/**
 * 面向用户的文案一律用日常说法，不用内部术语：
 * - 「图片」而不是「附件对象」；「清理空会话」而不是「清空会话」（后者两种断句都通）；
 * - 「可删」而不是「候选」；「还在用」「只在文字里提过」而不是「引用」「仅提及」。
 * 术语表（GLOSSARY.md）里仍用正式名，两者不冲突。
 */
const dict = {
  // ── 命令与域 ─────────────────────────────────────────────
  'cmd-description': {
    zh: '清理不用的会话和图片：会话、空会话、图片三样都能清',
    en: 'Clean up unused sessions and images: sessions, blank sessions and images',
  },
  'cmd-description-short': {
    zh: '短名：和 /{{cmd}} 完全一样',
    en: 'Short name: exactly the same as /{{cmd}}',
  },
  'usage-head': { zh: '用法：', en: 'Usage:' },
  'usage-session': {
    zh: '/{{cmd}} session              清理会话：一次选一个或多个，按两次 Ctrl+D 确认',
    en: '/{{cmd}} session              clean sessions: one or many, confirm with Ctrl+D twice',
  },
  'usage-blank': {
    zh: '/{{cmd}} blank-session        清理空会话：满 {{days}} 天，所有工作区',
    en: '/{{cmd}} blank-session        clean blank sessions: {{days}}+ days old, all workspaces',
  },
  'usage-attachment': {
    zh: '/{{cmd}} attachment           清理图片：先检查，再挑要清的',
    en: '/{{cmd}} attachment           clean images: scan first, then pick what to clean',
  },
  'usage-status': {
    zh: '/{{cmd}} status               查看状态：只显示，什么都不改',
    en: '/{{cmd}} status               show the current state, change nothing',
  },
  'usage-hint': {
    zh: '短名 /{{short}} 和上面完全一样；四个设置项在 /settings 里改。',
    en: 'Short name /{{short}} is exactly the same; the four settings live in /settings.',
  },
  'tree-session': { zh: '清理会话：一次选一个或多个', en: 'Clean sessions: one or many' },
  'tree-blank-session': { zh: '清理空会话：打开后一直没聊过的', en: 'Clean blank sessions: opened but never used' },
  'tree-attachment': { zh: '清理图片：没有任何会话在用的', en: 'Clean images: nothing uses them' },
  'tree-status': { zh: '查看状态：只显示，什么都不改', en: 'Show the current state, change nothing' },
  'bad-unknown': { zh: '没有这个选项：{{name}}', en: 'No such option: {{name}}' },
  'bad-no-args': { zh: '{{domain}} 后面不用再写东西', en: '{{domain}} takes nothing after it' },
  'bad-legacy-now': {
    zh: 'now 这个写法没有了：用 attachment 打开清理界面',
    en: 'now is gone: use attachment to open the cleanup screen',
  },
  'bad-legacy-set': {
    zh: 'set 这个写法没有了：四个设置项在 /settings 里改',
    en: 'set is gone: the four settings live in /settings',
  },
  'bad-legacy-settings': {
    zh: 'settings 不是这里的选项：四个设置项在 /settings 里改',
    en: 'settings is not an option here: the four settings live in /settings',
  },

  // ── status ──────────────────────────────────────────────
  'status-block-session': { zh: '会话', en: 'Sessions' },
  'status-session-total': { zh: '共 {{count}} 个', en: '{{count}} in total' },
  'status-block-blank': { zh: '空会话', en: 'Blank sessions' },
  'status-block-image': { zh: '图片', en: 'Images' },
  'status-blank-candidates': { zh: '可删 {{count}} 个 · 最久 {{days}} 天', en: '{{count}} deletable · oldest {{days}}d' },
  'status-blank-none': { zh: '没有可删的', en: 'none to delete' },
  'status-image-size': { zh: '{{count}} 个 / {{size}}', en: '{{count}} / {{size}}' },
  'status-since': { zh: '{{days}} 天没清理', en: '{{days}}d since last cleanup' },
  'status-since-never': { zh: '还没清理过', en: 'never cleaned' },
  'status-flags': { zh: '保留 {{days}} 天 · 提醒 {{state}}', en: 'keep {{days}}d · reminders {{state}}' },
  'status-due': { zh: '该清理了', en: 'due' },
  'status-last-run-ok': {
    zh: '上次删了 {{count}} 个 / {{size}}（{{seconds}} 秒）',
    en: 'last deleted {{count}} / {{size}} ({{seconds}}s)',
  },
  'status-last-run-failed': { zh: '上次 {{count}} 个没删掉', en: 'last run: {{count}} could not be deleted' },
  'status-block-hint': { zh: '提示', en: 'Notes' },
  'on': { zh: '开', en: 'on' },
  'off': { zh: '关', en: 'off' },
  'status-warn': { zh: '{{text}}', en: '{{text}}' },
  // ── 图片屏 ──────────────────────────────────────────────
  'attach-title': { zh: '清理图片', en: 'Clean up images' },
  'attach-subtitle': {
    zh: '只删没有任何会话在用的图片 · 删了不能恢复',
    en: 'Only images no session uses · deletion cannot be undone',
  },
  'attach-scanning': { zh: '正在检查 {{files}} 个文件 · {{percent}}%', en: 'Checking {{files}} files · {{percent}}%' },
  'attach-scan-hint': { zh: '按 Esc 取消检查', en: 'Press Esc to stop checking' },
  'attach-summary': {
    zh: '{{total}} 个图片 / {{size}} · 可删 {{count}} 个 / {{candidatesSize}}',
    en: '{{total}} images / {{size}} · {{count}} deletable / {{candidatesSize}}',
  },
  'attach-summary-held': {
    zh: '保留：还在用的 {{held}} · 只在文字里提过 {{mentioned}} · 还没到天数 {{young}}',
    en: 'Kept: {{held}} still in use · {{mentioned}} mentioned in text · {{young}} not old enough',
  },
  'attach-empty': { zh: '没有可删的图片', en: 'No images to delete' },
  'attach-armed': {
    zh: '将删除 {{count}} 个图片（{{size}}），不能恢复',
    en: 'Delete {{count}} images ({{size}}); cannot be undone',
  },
  'attach-armed-hint': {
    zh: '再按 Ctrl+D 就删，按别的键取消',
    en: 'Ctrl+D again to delete, any other key cancels',
  },
  'attach-deleting': { zh: '正在删 {{done}}/{{total}}', en: 'Deleting {{done}}/{{total}}' },
  'attach-deleted': { zh: '已删 {{count}} 个图片（{{size}}）', en: 'Deleted {{count}} images ({{size}})' },
  'attach-deleted-toast': { zh: '已删 {{count}} 个图片', en: 'Deleted {{count}} images' },
  'attach-hint': {
    zh: '↑↓ 选行 · 空格 勾选 · Ctrl+D 删除 · Esc 退出',
    en: '↑↓ move · Space select · Ctrl+D delete · Esc exit',
  },
  'attach-failed': { zh: '{{count}} 个没删掉：', en: '{{count}} could not be deleted:' },
  'attach-aborted': {
    zh: '先不动手：{{count}} 个日志读不出来，没法确认哪些图片没人用',
    en: 'Nothing was deleted: {{count}} logs could not be read, so “in use” is unknown',
  },
  'attach-no-selection': { zh: '还没勾选任何一项', en: 'Nothing selected yet' },

  // ── 提醒与底栏 ────────────────────────────────────────────
  'chip-attach': { zh: '图片 {{days}}d', en: 'images {{days}}d' },
  'chip-blank': { zh: '空会话 {{days}}d', en: 'blanks {{days}}d' },
  'chip-never': { zh: '{{label}} 还没清理', en: '{{label}} never' },
  'remind-attach-off': { zh: '图片：提醒已关闭', en: 'Images: reminders off' },
  'remind-attach-zero': {
    zh: '图片：提醒不生效（保留天数是 0）',
    en: 'Images: reminders inactive (keep days is 0)',
  },
  'remind-attach-never': {
    zh: '图片：还没清理过（保留 {{threshold}} 天）',
    en: 'Images: never cleaned (keep {{threshold}}d)',
  },
  'remind-attach-due': {
    zh: '图片：已经 {{days}} 天没清理了（保留 {{threshold}} 天）',
    en: 'Images: {{days}}d since the last cleanup (keep {{threshold}}d)',
  },
  'remind-attach-since': {
    zh: '图片：{{days}} 天没清理（保留 {{threshold}} 天）',
    en: 'Images: {{days}}d since the last cleanup (keep {{threshold}}d)',
  },
  'remind-blank-off': { zh: '清理空会话：提醒已关闭', en: 'Blank sessions: reminders off' },
  'remind-blank-none': {
    zh: '清理空会话：没有超过 {{days}} 天的',
    en: 'Blank sessions: none older than {{days}}d',
  },
  'remind-blank-never': {
    zh: '清理空会话：有 {{count}} 个可删（{{age}}，还没清理过）',
    en: 'Blank sessions: {{count}} deletable ({{age}}, never cleared)',
  },
  'remind-blank-count': {
    zh: '清理空会话：有 {{count}} 个可删（{{age}}，上次清理是 {{days}} 天前）',
    en: 'Blank sessions: {{count}} deletable ({{age}}, last cleaned {{days}}d ago)',
  },
  'age-oldest': { zh: '最久 {{days}} 天', en: 'oldest {{days}}d' },
  'age-min': { zh: '超过 {{days}} 天', en: 'over {{days}}d' },

  // ── GUI 卡片 ────────────────────────────────────────────
  'card-title': { zh: '该清理了', en: 'Time to clean up' },
  'card-known': { zh: '知道了', en: 'Got it' },
  'card-close': { zh: '关闭', en: 'Close' },
  'card-hint': { zh: '在终端里运行 /sc 处理', en: 'Run /sc in the terminal to handle it' },

  // ── dst 设置节 ──────────────────────────────────────────
  'settings-title': { zh: '会话清理', en: 'Session cleanup' },
  'settings-candidate': { zh: '图片保留天数', en: 'Keep images (days)' },
  'settings-blank': { zh: '空会话保留天数', en: 'Keep blank sessions (days)' },
  'settings-attach-remind': { zh: '提醒我清理图片', en: 'Remind me about images' },
  'settings-blank-remind': { zh: '提醒我清理空会话', en: 'Remind me about clearing blank sessions' },
  'settings-hint-candidate': {
    zh: '超过这么多天没用过的图片，才会出现在可删列表里。',
    en: 'Images unused for longer than this show up in the deletable list.',
  },
  'settings-hint-blank': {
    zh: '打开后一直没聊过的会话（空会话），超过这么多天才算可删。',
    en: 'Sessions opened but never used (blank) become deletable after this many days.',
  },
  'settings-hint-attach-remind': {
    zh: '到了保留天数，在底栏和网页各提示一次。关掉就不再提示。',
    en: 'Hint once in the status bar and on the web when the keep days are up. Turn off to stop.',
  },
  'settings-hint-blank-remind': {
    zh: '有超过保留天数的空会话时，在底栏和网页各提示一次。关掉就不再提示。',
    en: 'Hint once in the status bar and on the web when old blank sessions exist. Turn off to stop.',
  },

  // ── web 设置块 ─────────────────────────────────────────
  'web-title': { zh: '会话清理', en: 'Session cleanup' },
  'web-saved': { zh: '已保存', en: 'Saved' },
  'web-failed': { zh: '保存失败：{{reason}}', en: 'Save failed: {{reason}}' },
  'web-hint': {
    zh: '改完立即生效；终端 /settings 里改的是同一份值',
    en: 'Changes apply immediately; the terminal /settings edits the same values',
  },

  // ── 会话屏 ──────────────────────────────────────────────
  'cmd-blank-description': {
    zh: '清理空会话：打开后没聊过的会话，满 {{days}} 天，所有工作区',
    en: 'Clean blank sessions: opened but never used, {{days}}+ days old, all workspaces',
  },
  'blank-title': { zh: '清理空会话', en: 'Clean blank sessions' },
  'blank-subtitle': {
    zh: '只看超过 {{days}} 天没动过的 · 所有工作区',
    en: 'Only untouched for {{days}}+ days · all workspaces',
  },
  'blank-summary': {
    zh: '{{groups}} 个工作区 · {{count}} 个 · {{size}}',
    en: '{{groups}} workspaces · {{count}} sessions · {{size}}',
  },
  'blank-selected': {
    zh: '已选 {{groups}} 个工作区 · {{count}} 个',
    en: '{{groups}} workspaces, {{count}} sessions selected',
  },
  'blank-no-workspace': { zh: '(未知工作区)', en: '(no workspace)' },
  'blank-count': { zh: '{{count}} 个', en: '{{count}}' },
  'blank-protected': { zh: '{{count}} 个不能删', en: '{{count}} protected' },
  'blank-oldest': { zh: '最久 {{ago}}', en: 'oldest {{ago}}' },
  'blank-empty': {
    zh: '没有超过 {{days}} 天没动过的空会话',
    en: 'No blank session untouched for more than {{days}} days',
  },
  'blank-armed': {
    zh: '将删除 {{count}} 个空会话（{{size}}），涉及 {{groups}} 个工作区',
    en: 'Delete {{count}} blank sessions ({{size}}) across {{groups}} workspaces',
  },
  'blank-done': {
    zh: '已删 {{count}} 个空会话（{{size}}）',
    en: 'Deleted {{count}} blank sessions ({{size}})',
  },
  'blank-remaining': {
    zh: '另有 {{count}} 个空会话还没到 {{days}} 天，这次不动',
    en: '{{count}} more blank sessions are younger than {{days}} days; left alone',
  },
  'blank-hint': {
    zh: '↑↓ 选行 · 空格 勾选/取消 · O 顺带清缓存 · Ctrl+D 删除 · Esc 退出',
    en: '↑↓ move · Space select · O also clean cache · Ctrl+D delete · Esc exit',
  },
  'orphan-title': { zh: '没用的缓存', en: 'Unused cache' },
  'orphan-note': {
    zh: '会话已经不在、缓存还留着（只是缓存，删了只是下次多读一次）',
    en: 'cache rows left behind by sessions that no longer exist (pure cache; a cold read just replays)',
  },
  'orphan-summary': { zh: '{{count}} 条 · {{size}}', en: '{{count}} rows · {{size}}' },
  'orphan-chosen': { zh: '已选', en: 'selected' },
  'orphan-none': { zh: '没有没用的缓存', en: 'no unused cache' },
  'orphan-armed': {
    zh: '顺带清 {{count}} 条没用的缓存（{{size}}）',
    en: 'plus {{count}} unused cache rows ({{size}})',
  },
  'orphan-done': {
    zh: '已清 {{count}} 条没用的缓存（{{size}}）',
    en: 'cleaned {{count}} unused cache rows ({{size}})',
  },
  'title': { zh: '会话清理', en: 'Session cleanup' },
  'subtitle': { zh: '删会话 · 再按一次 Ctrl+D 确认', en: 'Delete sessions · Ctrl+D again to confirm' },
  'session-count': { zh: '共 {{count}}', en: '{{count}} total' },
  'running-count': { zh: '{{count}} 个在跑', en: '{{count}} running' },
  'filter-showing': { zh: '只看：{{query}}', en: 'filter: {{query}}' },
  'selected-count': { zh: '已选 {{count}} 个', en: '{{count}} selected' },
  'empty': { zh: '这个工作区没有可删的会话', en: 'No deletable sessions in this workspace' },
  'empty-filtered': { zh: '没有匹配「{{query}}」的会话', en: 'No session matches "{{query}}"' },
  'loading': { zh: '正在读取会话…', en: 'Loading sessions…' },
  'load-failed': { zh: '读不到会话列表：{{reason}}', en: 'Could not list sessions: {{reason}}' },
  'backend-short': { zh: '删不了', en: 'unavailable' },
  'backend-unavailable': {
    zh: '现在删不了：archive-manager 没有接上，删除功能不可用',
    en: 'Cannot delete now: archive-manager is not mounted, deletion is unavailable',
  },
  'scene-open-failed': {
    zh: '打不开界面：屏幕服务没接上或界面没注册',
    en: 'Could not open the screen: the screen service is missing or the screen is not registered',
  },
  'hint-list': {
    zh: '↑↓ 选行 · 空格 勾选 · Ctrl+D 删除 · 打字筛选 · Esc 退出',
    en: '↑↓ move · Space select · Ctrl+D delete · type to filter · Esc exit',
  },
  'armed-one': { zh: '将删除 1 个会话：{{name}}', en: 'Delete 1 session: {{name}}' },
  'armed-many': { zh: '将删除 {{count}} 个会话：{{names}}', en: 'Delete {{count}} sessions: {{names}}' },
  'armed-hidden': {
    zh: '（另有 {{count}} 个被筛掉了）',
    en: '({{count}} more hidden by the filter)',
  },
  'armed-hint': { zh: '再按 Ctrl+D 就删，按别的键取消', en: 'Ctrl+D again to delete, any other key cancels' },
  'deleting': { zh: '正在删 {{done}}/{{total}}', en: 'Deleting {{done}}/{{total}}' },
  'failed-header': { zh: '{{count}} 个没删掉：', en: '{{count}} could not be deleted:' },
  'skipped-blocked': { zh: '刚被占用或在跑，跳过了', en: 'now held or running, skipped' },
  'skipped-not-blank': { zh: '已经有对话了，跳过了', en: 'now has a conversation, skipped' },
  'deleted-toast': { zh: '已删 {{count}} 个会话', en: 'Deleted {{count}} sessions' },
  'current-badge': { zh: '当前', en: 'current' },
  'running-badge': { zh: '在跑', en: 'running' },
  'occupied-badge': { zh: '另一个终端在用（pid {{pid}}）', en: 'held by pid {{pid}}' },
  'occupancy-unavailable': { zh: '查不到别处是否在用', en: 'occupancy check unavailable' },
  'ago-now': { zh: '刚刚', en: 'just now' },
  'ago-m': { zh: '{{value}} 分钟前', en: '{{value}}m ago' },
  'ago-h': { zh: '{{value}} 小时前', en: '{{value}}h ago' },
  'ago-d': { zh: '{{value}} 天前', en: '{{value}}d ago' },
} as const satisfies Record<string, Record<Lang, string>>

export type TextKey = keyof typeof dict

export type T = (key: TextKey, params?: Readonly<Record<string, string | number>>) => string

/** 取一条文案；缺该语言时回退英文——中文漏译不该让界面出现空串。 */
export function makeT(lang: Lang): T {
  return (key, params) => {
    const entry: Record<Lang, string> = dict[key]
    const template = entry[lang] ?? entry.en
    if (params === undefined) return template
    return template.replace(/\{\{(\w+)\}\}/gu, (whole, name: string) => {
      const value: string | number | undefined = params[name]
      return value === undefined ? whole : String(value)
    })
  }
}

/**
 * 语言来源：环境变量覆盖 → dst 的 settings.json → 系统 locale。
 * 读设置是 best-effort：文件不在、没写过 `lang`、形状变了都回退，不报错。
 */
export function detectLang(
  env: NodeJS.ProcessEnv = process.env,
  readSettings: () => 'zh' | 'en' | undefined = () =>
    readSettingsLang(join(env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui'), 'settings.json')),
): Lang {
  for (const key of ['DSH_TUI_SESSION_CLEANUP_LANG', 'DSH_TUI_LANG'] as const) {
    const value = env[key]
    if (value === 'zh' || value === 'en') return value
  }
  const fromSettings = readSettings()
  if (fromSettings !== undefined) return fromSettings
  return /zh/iu.test(env.LC_ALL ?? env.LANG ?? '') ? 'zh' : 'en'
}
