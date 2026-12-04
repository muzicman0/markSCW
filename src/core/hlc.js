// Hybrid logical clock. Stamps are strings that sort in causal-then-device order:
//   <wall ms, base36, 9 chars>.<counter, base36, 4 chars>.<device id>
// Every device agrees on which of two stamps is later, which is all the conflict rules need.

const pad = (n, width) => n.toString(36).padStart(width, '0');
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000; // ignore remote clocks more than a day in the future

export function parseStamp(stamp) {
  const [wall, counter, ...device] = stamp.split('.');
  return { wall: parseInt(wall, 36), counter: parseInt(counter, 36), deviceId: device.join('.') };
}

export const stampTime = (stamp) => parseStamp(stamp).wall;

export class Clock {
  constructor(deviceId, { now = () => Date.now(), last = null } = {}) {
    if (!/^[a-z0-9]+$/.test(deviceId)) throw new Error(`bad device id: ${deviceId}`);
    this.deviceId = deviceId;
    this.now = now;
    const p = last ? parseStamp(last) : null;
    this.wall = p?.wall ?? 0;
    this.counter = p?.counter ?? 0;
  }

  // A new stamp, later than every stamp this clock has issued or observed.
  tick() {
    const t = this.now();
    if (t > this.wall) {
      this.wall = t;
      this.counter = 0;
    } else {
      this.counter++;
    }
    return this.last;
  }

  // Move forward past a stamp from another device, so later local stamps sort after it.
  observe(stamp) {
    const p = parseStamp(stamp);
    if (p.wall > this.now() + MAX_AHEAD_MS) return;
    if (p.wall > this.wall || (p.wall === this.wall && p.counter > this.counter)) {
      this.wall = p.wall;
      this.counter = p.counter;
    }
  }

  get last() {
    return `${pad(this.wall, 9)}.${pad(this.counter, 4)}.${this.deviceId}`;
  }
}
