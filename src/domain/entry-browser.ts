/**
 * 领域层入口（打包用）：domain + console 逻辑层合并导出。
 *
 * orbit.html 的控制台（M4）从这里拿 Gate/CSV；
 * 抽奖核心仍走 LotteryDomain.*。
 */
export * from './index.ts'
export * from '../app/console.ts'
