export type Rule = {
  trigger: string;
  interval: number;
  weather: string;
  // Elapsed world time when this rule was declared. Legacy rules start at zero.
  startsAt?: number;
};
export type Clock = {
  time: number;
  weather: string;
  dayLength: number;
  rules: Rule[];
  simulationSeconds?: number;
};
const mod = (n: number, divisor: number) => ((n % divisor) + divisor) % divisor;

// Advance only with the simulation, never wall time. Loading a save does not
// replay events while the game was closed. The most recent trigger wins when
// a frame crosses several events; rules declared later win simultaneous ties.
export function advanceClock<T extends Clock>(world: T, dt: number): T {
  if (!Number.isFinite(dt) || dt <= 0) return world;
  const dayLength = world.dayLength;
  if (!dayLength && !world.rules.some((r) => r.trigger === "interval"))
    return world;
  const elapsed = world.simulationSeconds ?? 0;
  const nextElapsed = elapsed + dt;
  const start = mod(world.time, 24);
  const hours = dayLength ? (dt * 24) / dayLength : 0;
  let weather = world.weather,
    latest = -Infinity;
  for (const rule of world.rules) {
    let at = -Infinity;
    if (rule.trigger === "interval") {
      const origin = rule.startsAt ?? 0;
      const before = Math.floor(Math.max(0, elapsed - origin) / rule.interval);
      const after = Math.floor(
        Math.max(0, nextElapsed - origin) / rule.interval,
      );
      if (after > before) at = origin + after * rule.interval - elapsed;
    } else if (
      dayLength &&
      (rule.trigger === "sunrise" || rule.trigger === "sunset")
    ) {
      const hour = rule.trigger === "sunrise" ? 6 : 18;
      const distance = mod(hour - start, 24) || 24;
      if (hours >= distance) {
        const last = distance + Math.floor((hours - distance) / 24) * 24;
        at = (last * dayLength) / 24;
      }
    }
    if (at !== -Infinity && at >= latest) {
      weather = rule.weather;
      latest = at;
    }
  }
  return {
    ...world,
    simulationSeconds: nextElapsed,
    time: dayLength ? mod(start + hours, 24) : world.time,
    weather,
  };
}
