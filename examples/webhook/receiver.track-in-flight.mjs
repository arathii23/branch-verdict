export function createReceiver(dispatch) {
  const completed = new Set();
  const inFlight = new Map();

  return async function receive(event) {
    if (completed.has(event.id)) return 'duplicate';

    const previous = inFlight.get(event.id);
    if (previous) {
      await previous;
      return 'duplicate';
    }

    const delivery = Promise.resolve().then(() => dispatch(event));
    inFlight.set(event.id, delivery);

    try {
      await delivery;
      completed.add(event.id);
      return 'processed';
    } finally {
      inFlight.delete(event.id);
    }
  };
}
