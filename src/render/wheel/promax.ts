import { normalizeAngle } from './geometry.ts'

interface OrbitMotion {
  readonly duration: number
  readonly from: number
  readonly to: number
}

interface BrakePhase extends OrbitMotion {
  readonly name: 'brake'
  readonly power: number
  readonly extraTurns: number
}

type OrbitPhase = BrakePhase | (OrbitMotion & {
  readonly name: 'pause' | 'glide' | 'edgeHold' | 'dash' | 'dashHold' | 'replaceOut' | 'replaceIn' | 'pointer' | 'skip'
})

const variants = ['glide', 'edge', 'dash', 'normal', 'loop', 'swap', 'pointer'] as const

interface PromaxOrbit {
  phases: [BrakePhase, ...OrbitPhase[]]
  variant: typeof variants[number]
  decoySlot: number | null
  hideNamesAt?: number
}

export function planOrbitBrake(angle: number, speed: number, target = 0, duration = 3000): BrakePhase {
  const seconds = duration / 1000
  const alignment = normalizeAngle(target - normalizeAngle(angle))
  let extraTurns = Math.max(0, Math.round((speed * seconds / 3.2 - alignment) / 360))
  let travel = extraTurns * 360 + alignment
  if (travel < 0.001 || speed * seconds > travel * 5.8) {
    extraTurns += 1
    travel += 360
  }
  const power = speed * seconds / travel
  return { name: 'brake', duration, from: angle, to: angle + travel, power, extraTurns }
}

const EDGE_HOLD_POSITION = 0.49
const DASH_MAX_SPEED = 160 // degrees per second
// The dash curve's derivative 12t(1 - t)^2 peaks at t = 1/3.
const DASH_PEAK_SLOPE = 16 / 9
const dashDuration = (degrees: number) => Math.ceil(degrees * DASH_PEAK_SLOPE / DASH_MAX_SPEED * 1000)

export function planPromaxOrbit(
  angle: number,
  speed: number,
  slots: number,
  randomInt: (limit: number) => number,
  recent: readonly PromaxOrbit['variant'][] = [],
  brakeMs = 3000,
): PromaxOrbit {
  const segment = 360 / slots
  const brakeAt = (target: number) => planOrbitBrake(angle, speed, target, brakeMs)
  /*
   * 七种效果按「洗牌后的顺序」逐个出现：一轮内每种恰好一次，顺序随机；
   * 用完一轮后重新洗牌。这样既不重复，也不会固定成 1→2→…→7。
   */
  const unused = variants.filter(variant => !recent.includes(variant))
  const variant = unused.length
    ? unused[randomInt(unused.length)]!
    : variants[randomInt(variants.length)]!
  if (variant === 'edge') {
    const side = randomInt(2) === 0 ? -1 : 1
    const brake = brakeAt(side * EDGE_HOLD_POSITION * segment)
    const hold: OrbitPhase = { name: 'edgeHold', duration: 1000 + randomInt(1001), from: brake.to, to: brake.to }
    return { variant, decoySlot: null, hideNamesAt: brake.duration - 1000, phases: [brake, hold] }
  }
  if (variant === 'pointer') {
    // Slot zero stops at the side, away from both the main pointer and hidden zone.
    const brake = brakeAt(100)
    return { variant, decoySlot: null, phases: [brake, { name: 'pointer', duration: 720, from: brake.to, to: brake.to }] }
  }
  if (variant === 'normal' || variant === 'loop' || variant === 'swap') {
    const brake = brakeAt(0)
    const phases: PromaxOrbit['phases'] = [brake]
    if (variant === 'loop') {
      phases.push({ name: 'pause', duration: 520, from: brake.to, to: brake.to })
      phases.push({ name: 'dash', duration: dashDuration(360), from: brake.to, to: brake.to + 360 })
    } else if (variant === 'swap') {
      phases.push({ name: 'pause', duration: 720, from: brake.to, to: brake.to })
      phases.push({ name: 'replaceOut', duration: 240, from: brake.to, to: brake.to })
      phases.push({ name: 'replaceIn', duration: 450, from: brake.to, to: brake.to })
    }
    return { variant, phases, decoySlot: variant === 'swap' ? 0 : null }
  }

  const glide = variant === 'glide'
  const followUpName = glide ? 'glide' : 'dash'
  const minSteps = glide ? 1 : Math.ceil(slots / 2)
  // A complete turn would land on the decoy again.
  const maxSteps = glide ? Math.min(2, slots - 1) : slots - 1
  const steps = minSteps + randomInt(maxSteps - minSteps + 1)
  const direction = glide && randomInt(2) === 0 ? -1 : 1
  const signedSlots = direction * steps
  const distance = signedSlots * segment
  const brake = brakeAt(-distance)
  const pause: OrbitPhase = { name: 'pause', duration: glide ? 320 : 520, from: brake.to, to: brake.to }
  const followUp: OrbitPhase = {
    name: followUpName,
    duration: glide ? 720 + (steps - 1) * 160 : dashDuration(distance),
    from: brake.to,
    to: brake.to + distance,
  }
  const phases: [BrakePhase, ...OrbitPhase[]] = [brake, pause, followUp]
  if (!glide) {
    phases.push({ name: 'dashHold', duration: 500, from: followUp.to, to: followUp.to })
  }
  return { variant: followUpName, decoySlot: (signedSlots + slots) % slots, phases }
}

export function planOrbitSkip(angle: number, duration = 150): OrbitPhase[] {
  const winner = Math.round(angle / 360) * 360
  return [{ name: 'skip', duration, from: angle, to: winner }]
}

export function sampleOrbitPhases(phases: readonly OrbitPhase[], elapsed: number) {
  const time = Math.max(0, elapsed)
  let start = 0
  for (const phase of phases) {
    const end = start + phase.duration
    if (time < end) {
      const t = (time - start) / phase.duration
      let progress = t * t * (3 - 2 * t)
      if (phase.name === 'brake') {
        // For an early stop, preserve the incoming speed with a Hermite curve.
        // A power curve with a small exponent would jerk or fail to stop smoothly.
        progress = phase.power < 2
          ? progress + phase.power * t * (1 - t) ** 2
          : 1 - (1 - t) ** phase.power
      } else if (phase.name === 'glide') {
        // Zero velocity and acceleration at both ends of the short correction.
        progress = t ** 3 * (10 + t * (6 * t - 15))
      } else if (phase.name === 'dash') {
        // Reach peak speed earlier for the sudden second move.
        progress = t * t * (6 + t * (3 * t - 8))
      }
      const angle = phase.from + (phase.to - phase.from) * progress
      return { angle, phase: phase.name, done: false }
    }
    start = end
  }
  const final = phases.at(-1)!
  return { angle: final.to, phase: final.name, done: true }
}
