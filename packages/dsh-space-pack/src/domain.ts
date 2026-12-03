/**
 * 各域的装配选项。
 *
 * 只放一个谓词：域开关属于 Space Pack，各域不认识"设置文件"，只回答"我要不要生效"。
 * 缺省视为启用——单独构造某个域（测试、将来的复用）时不需要关心开关。
 */

export interface DomainOptions {
  /** 该域此刻是否应当生效。装配与每次施加前都会问一次。 */
  readonly enabled?: () => boolean
}
