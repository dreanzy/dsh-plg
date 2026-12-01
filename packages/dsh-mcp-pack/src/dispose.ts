import { releaseOnce } from '@dreanzy/dsh-pack-core'

/**
 * 安静地处置一个可能返回 Promise 的 disposer，且**同一函数只处置一次**。
 *
 * 两件事必须一起做，缺一件都出过问题：
 *
 * 1. **吞掉异步失败。** `try/catch` 只捕同步抛错。Cordis 的 `fiber.dispose()` 断开 MCP
 *    连接时是异步的（内部 `await Promise.race`），子进程 kill 或 stdio 写失败会 reject。
 *    裸 `void dispose()` 让 rejection 无人接管，成为 unhandledRejection；Node 22+ 默认
 *    `--unhandled-rejections=throw`，进程直接退出——DSH 桌面端整个崩掉。
 * 2. **同一 disposer 只调一次。** 本插件有三条出口会碰同一个句柄：`releaseAgent`、
 *    `agent/disposed` 与插件卸载。宿主的撤销函数不保证幂等（`systemPrompt.section`
 *    的 undo 是 `splice(indexOf(reg), 1)`，二次调用删的是同层最后一项）。记账在
 *    `@dreanzy/dsh-pack-core` 的 `releaseOnce`：**键是这里收到的那个函数本体**，所以
 *    调用方必须直接把宿主返回的函数传进来，不要在外面包一层闭包——包了就是新键，去重失效。
 *
 * 处置失败没有可回滚的状态：遮蔽已生效、连接已断，下一次装配会重新拉起。
 */
export function disposeQuietly(value: unknown): void {
  if (typeof value !== 'function') return
  try {
    const result = releaseOnce(value as () => unknown)
    if (result instanceof Promise) void result.catch(() => undefined)
  } catch {
    // 同步抛错同样无处可去。
  }
}

