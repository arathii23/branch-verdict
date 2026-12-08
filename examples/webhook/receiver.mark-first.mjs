export function createReceiver(dispatch) {
  const completed = new Set();

  return async function receive(event) {
    if (completed.has(event.id)) return 'duplicate';

    completed.add(event.id);
    await dispatch(event);
    return 'processed';
  };
}
