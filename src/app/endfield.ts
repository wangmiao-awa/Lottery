/** The renderer and the settings writer share the same defaults and allowed values. */
export function endfieldOptions(input?: unknown) {
  const values = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const choice = <T extends string | number>(key: string, options: readonly T[]): T =>
    options.find(value => value === values[key]) ?? options[0]!
  return {
    palette: choice('palette', ['valley', 'wuling', 'ember', 'abyss', 'foundation']),
    dark: values.dark !== false,
    rounded: values.rounded === true,
    contour: choice('contour', ['animated', 'static', 'off']),
    fps: choice('fps', [24, 60, 120]),
    speed: choice('speed', [2, 1, 4]),
    watermark: values.watermark !== false,
    boot: values.boot !== false,
    thunder: values.thunder !== false,
  }
}
