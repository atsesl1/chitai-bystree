import { clampSpeed } from './text.js';

const defaults = { speed: 250, rhythm: 'adaptive', groupSize: 1, ramp: true };
const key = id => id ? 'chitai:preferences:v1:' + id : 'chitai:preferences:v1';

function validated(value, base = defaults) {
  const { speed, rhythm, groupSize, ramp } = value ?? {};
  return {
    speed: Number.isInteger(speed) && clampSpeed(speed) === speed ? speed : base.speed,
    rhythm: ['adaptive', 'steady', 'science'].includes(rhythm) ? rhythm : base.rhythm,
    groupSize: [1, 2, 3].includes(groupSize) ? groupSize : base.groupSize,
    ramp: typeof ramp === 'boolean' ? ramp : base.ramp,
  };
}

export function createPreferences(storage) {
  const unsaved = new Map();
  let legacy;
  try {
    legacy = { speed: Number(storage.getItem('reading-speed')), rhythm: storage.getItem('chitai:rhythm') };
  } catch {}

  function read(id) {
    const name = key(id);
    if (unsaved.has(name)) return unsaved.get(name);
    try { return JSON.parse(storage.getItem(name)); } catch {}
  }

  return {
    load(id) {
      const general = validated(read(), validated(legacy));
      return id ? validated(read(id), general) : general;
    },
    save(id, settings) {
      const name = key(id);
      const value = validated(settings);
      try {
        storage.setItem(name, JSON.stringify(value));
        unsaved.delete(name);
        return true;
      } catch {
        unsaved.set(name, value);
        return false;
      }
    },
  };
}
