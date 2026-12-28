import assert from "node:assert/strict";
import { advanceClock } from "./simulation.ts";
const base = {
  time: 17.5,
  dayLength: 30,
  weather: "clear",
  rules: [],
  simulationSeconds: 0,
};
const sunset = { trigger: "sunset", interval: 5, weather: "snow" };
let w = { ...base, rules: [sunset] };
w = advanceClock(w, 0.5);
assert.equal(w.weather, "clear");
w = advanceClock(w, 0.2);
assert.equal(w.weather, "snow");
// Saving pauses simulation; every subsequent sunset should still trigger.
w = structuredClone(w);
w.weather = "clear";
w = advanceClock(w, 30);
assert.equal(w.weather, "snow");
// Wrap past midnight without missing sunrise, and order multiple triggers.
w = {
  ...base,
  time: 23,
  rules: [sunset, { trigger: "sunrise", interval: 5, weather: "rain" }],
};
w = advanceClock(w, 27);
assert.equal(w.weather, "snow");
w = advanceClock({ ...base, time: 23, rules: w.rules }, 10);
assert.equal(w.weather, "rain");
// An interval starts when declared, not at a globally aligned timer tick.
w = {
  ...base,
  dayLength: 0,
  simulationSeconds: 9,
  rules: [{ trigger: "interval", interval: 5, weather: "fog", startsAt: 9 }],
};
w = advanceClock(w, 4);
assert.equal(w.weather, "clear");
assert.equal(w.time, 17.5);
w = structuredClone(w);
w = advanceClock(w, 1);
assert.equal(w.weather, "fog");
w = { ...w, weather: "clear" };
w = advanceClock(w, 5);
assert.equal(w.weather, "fog");
// Paused day cycle never fires sunrise or sunset; legacy save works.
w = { ...base, dayLength: 0, rules: [sunset] };
assert.equal(advanceClock(w, 3600), w);
w = advanceClock({ ...base, simulationSeconds: undefined, rules: [sunset] }, 1);
assert.equal(w.weather, "snow");
console.log("Persistent simulation rules passed");
