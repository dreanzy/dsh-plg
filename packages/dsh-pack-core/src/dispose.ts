/**
 * 一次性释放器：同一个 disposer 只真正调用一次。
 *
 * 要解决的事实：宿主注册的撤销函数不保证幂等，而我们自己有两到三条出口会碰同一个句柄——
 * `agent/disposed` 与 ctx 销毁、插件卸载与主体销毁。以 `systemPrompt.section` 为例，宿主的
 * 段落 undo 是 `registrations.splice(registrations.indexOf(registration), 1)`：第二次调用
 * `indexOf` 得 `-1`，于是删掉的是**同层的最后一项**，不是这一份。
 *
 * 当前两代宿主的 `ctx.effect` 包装自带 epoch 守卫，重复调用是 no-op——所以现在没有可观测的
 * 故障。但那是宿主实现的细节，不是本插件能依赖的契约；自己数一次，代价是一张 WeakSet。
 *
 * 键是**函数对象本身**：同一 disposer 换个包装就是新键，所以调用方必须直接传宿主返回的那个
 * 函数，不要在外面再包一层。
 *
 * **先登记、后调用**：`dispose()` 抛错时这个句柄已被记账，后续再进也不会重试。这是有意的——
 * 重复释放本来就该是 no-op，『这次没放掉』由调用方自己记账重试。
 */
const released = new WeakSet<() => unknown>()

/**
 * 释放 `dispose`；同一函数第二次进来直接返回 `undefined`，不调用。
 *
 * 返回值是第一次调用时 `dispose()` 的返回值原样透传（可能是 Promise，让调用方决定怎么吞）；
 * 被去重的那次返回 `undefined`。
 */
export function releaseOnce(dispose: () => unknown): unknown {
  if (released.has(dispose)) return undefined
  released.add(dispose)
  return dispose()
}
