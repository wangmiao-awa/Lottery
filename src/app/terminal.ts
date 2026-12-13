/** Settings shared by the renderer and the settings writer. */
export function terminalOptions(input?: unknown) {
  const values = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const choose = (key: string, options: string[]) => options.find(value => value === values[key]) ?? options[0]!
  return {
    scheme: choose('scheme', ['dark', 'light']),
    glass: choose('glass', ['standard', 'soft', 'clear', 'off']),
    effect: choose('effect', ['resonance', 'lifeline', 'electricity', 'off']),
    boot: values.boot !== false,
  }
}
