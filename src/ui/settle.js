// Debounced saver: a value must stop changing for `delay` ms before it is
// saved. Only the latest value is saved; flush() saves immediately.

export function createSettler({ delay, save, onState = () => {} }) {
  let timer = null;
  let pending; // value waiting to settle (undefined = none)
  let inFlight = null;

  async function run() {
    timer = null;
    if (pending === undefined) return;
    if (inFlight) {
      // Save again once the current request finishes, with the newest value.
      await inFlight.catch(() => {});
      if (timer || pending === undefined) return;
    }
    const value = pending;
    pending = undefined;
    onState('saving', value);
    inFlight = Promise.resolve().then(() => save(value));
    try {
      await inFlight;
      if (pending === undefined && !timer) onState('saved', value);
    } catch (err) {
      onState('error', value, err);
    } finally {
      inFlight = null;
    }
  }

  return {
    set(value) {
      pending = value;
      clearTimeout(timer);
      timer = setTimeout(run, delay);
      onState('pending', value);
    },
    flush() {
      clearTimeout(timer);
      timer = null;
      return run();
    },
    cancel() {
      clearTimeout(timer);
      timer = null;
      pending = undefined;
    },
    get busy() {
      return pending !== undefined || Boolean(inFlight);
    },
  };
}
