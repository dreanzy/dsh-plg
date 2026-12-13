import { join } from 'node:path'
import { homedir } from 'node:os'
import { readSettingsLang } from './listing.js'

/** dst 的界面语言就这两种；`/lang` 切了之后新开 scene 立即跟着变。 */
export type Lang = 'zh' | 'en'

const dict = {
  'cmd-description': {
    zh: '删除会话：单个或批量，两次 Ctrl+D 确认',
    en: 'Delete sessions: single or batch, confirm with Ctrl+D twice',
  },
  'cmd-blank-description': {
    zh: '清理空会话：从未有过对话的会话，满 {{days}} 天，跨工作区',
    en: 'Clean blank sessions: no conversation ever, {{days}}+ days old, all workspaces',
  },
  'blank-title': { zh: '空会话清理', en: 'Blank session cleanup' },
  'blank-subtitle': {
    zh: '只删满 {{days}} 天没动过的 · 跨工作区',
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
  'blank-protected': { zh: '{{count}} 个受保护', en: '{{count}} protected' },
  'blank-oldest': { zh: '最旧 {{ago}}', en: 'oldest {{ago}}' },
  'blank-empty': {
    zh: '没有满 {{days}} 天的空会话',
    en: 'No blank session older than {{days}} days',
  },
  'blank-armed': {
    zh: '将删除 {{count}} 个空会话（{{size}}），涉及 {{groups}} 个工作区',
    en: 'Delete {{count}} blank sessions ({{size}}) across {{groups}} workspaces',
  },
  'blank-done': {
    zh: '已删除 {{count}} 个空会话（{{size}}）',
    en: 'Deleted {{count}} blank sessions ({{size}})',
  },
  'blank-remaining': {
    zh: '另有 {{count}} 个空会话未满 {{days}} 天，本次不动',
    en: '{{count}} more blank sessions are younger than {{days}} days; left alone',
  },
  'blank-hint': {
    zh: '↑↓ 移动 · 空格 选择/取消 · O 孤儿投影 · Ctrl+D 删除 · Esc 退出',
    en: '↑↓ move · Space select · O orphan cache · Ctrl+D delete · Esc exit',
  },
  'orphan-title': { zh: '孤儿投影', en: 'Orphan projections' },
  'orphan-note': {
    zh: '会话已不在、缓存行还在（纯缓存，删了只多一次冷读重放）',
    en: 'cache rows for sessions that no longer exist (pure cache; a cold read just replays)',
  },
  'orphan-summary': { zh: '{{count}} 条 · {{size}}', en: '{{count}} rows · {{size}}' },
  'orphan-chosen': { zh: '已选', en: 'selected' },
  'orphan-none': { zh: '没有孤儿投影', en: 'no orphan rows' },
  'orphan-armed': {
    zh: '并清理 {{count}} 条孤儿投影（{{size}}）',
    en: 'plus {{count}} orphan cache rows ({{size}})',
  },
  'orphan-done': {
    zh: '已清理 {{count}} 条孤儿投影（{{size}}）',
    en: 'cleaned {{count}} orphan cache rows ({{size}})',
  },
  'title': { zh: '会话清理', en: 'Session cleanup' },
  'subtitle': { zh: '删除会话 · 再次 Ctrl+D 进入确认', en: 'Delete sessions · Ctrl+D again to confirm' },
  'session-count': { zh: '共 {{count}}', en: '{{count}} total' },
  'running-count': { zh: '{{count}} 运行中', en: '{{count}} running' },
  'filter-showing': { zh: '过滤：{{query}}', en: 'filter: {{query}}' },
  'selected-count': { zh: '已选 {{count}} 个', en: '{{count}} selected' },  'empty': { zh: '这个工作区没有可删除的会话', en: 'No deletable sessions in this workspace' },
  'empty-filtered': { zh: '没有匹配「{{query}}」的会话', en: 'No session matches "{{query}}"' },
  'loading': { zh: '正在读取会话列表…', en: 'Loading sessions…' },
  'load-failed': { zh: '读不到会话列表：{{reason}}', en: 'Could not list sessions: {{reason}}' },
  'backend-short': { zh: '后端不可用', en: 'backend unavailable' },
  'backend-unavailable': {
    zh: '后端不可用：archive-manager 的 deleteSession 没有挂到 workspaceRegistry 上，无法删除',
    en: 'Backend unavailable: archive-manager did not mount deleteSession on workspaceRegistry; nothing can be deleted',
  },
  'scene-open-failed': {
    zh: '打不开清理界面：tuiScenes 拒绝了 open（服务没挂上或场景未注册）',
    en: 'Could not open the cleanup screen: tuiScenes refused open (service missing or scene unregistered)',
  },
  'hint-list': {
    zh: '↑↓ 移动 · 空格 选择 · Ctrl+D 删除 · 打字 过滤 · Esc 退出',
    en: '↑↓ move · Space select · Ctrl+D delete · type to filter · Esc exit',
  },
  'armed-one': { zh: '将删除 1 个会话：{{name}}', en: 'Delete 1 session: {{name}}' },
  'armed-many': { zh: '将删除 {{count}} 个会话：{{names}}', en: 'Delete {{count}} sessions: {{names}}' },
  'armed-hidden': {
    zh: '（另有 {{count}} 个被过滤隐藏）',
    en: '({{count}} more hidden by the filter)',
  },
  'armed-hint': { zh: '再按 Ctrl+D 执行，其他任何键取消', en: 'Ctrl+D again to delete, any other key cancels' },
  'deleting': { zh: '删除中 {{done}}/{{total}}', en: 'Deleting {{done}}/{{total}}' },
  'failed-header': { zh: '失败 {{count}} 个：', en: '{{count}} failed:' },
  'skipped-blocked': { zh: '已被占用或正在运行，跳过', en: 'now held or running, skipped' },
  'skipped-not-blank': { zh: '已经有对话了，跳过', en: 'now has a conversation, skipped' },
  'deleted-toast': { zh: '已删除 {{count}} 个会话', en: 'Deleted {{count}} sessions' },
  'current-badge': { zh: '当前', en: 'current' },
  'running-badge': { zh: '运行中', en: 'running' },
  'occupied-badge': { zh: '占用 pid {{pid}}', en: 'held by pid {{pid}}' },
  'occupancy-unavailable': { zh: '占用检测不可用', en: 'occupancy check unavailable' },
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
