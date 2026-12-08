export function createReceiver(dispatch) {
  const completed = new Set();

  return async function receive(event) {
    if (completed.has(event.id)) return 'duplicate';

    await dispatch(event);
    completed.add(event.id);
    return 'processed';
  };
}
