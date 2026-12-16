/**
 * 领域层入口（打包用）：domain + console + people 合并导出。
 */
export * from './index.ts'
export * from '../app/console.ts'
export { endfieldOptions } from '../app/endfield.ts'
export { terminalOptions } from '../app/terminal.ts'
export * from '../app/people.ts'
export { parseXlsx } from '../app/xlsx-lite.ts'
export { drawPointerSlots } from '../render/wheel/geometry.ts'
export { planOrbitBrake, planPromaxOrbit, planOrbitSkip, sampleOrbitPhases } from '../render/wheel/promax.ts'
