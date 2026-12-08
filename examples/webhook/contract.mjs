import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { createReceiver } = await import(pathToFileURL(resolve('receiver.mjs')).href);
const event = { id: 'invoice-401' };

const scenarios = {
  async initial() {
    const dispatched = [];
    const receive = createReceiver(async ({ id }) => { dispatched.push(id); });
    assert.equal(await receive(event), 'processed');
    assert.deepEqual(dispatched, [event.id]);
    console.log('The new event was dispatched and marked processed.');
  },

  async completed() {
    let dispatches = 0;
    const receive = createReceiver(async () => { dispatches++; });
    await receive(event);
    assert.equal(await receive(event), 'duplicate');
    assert.equal(dispatches, 1);
    console.log('A completed delivery was ignored on replay.');
  },

  async concurrent() {
    let dispatches = 0;
    const gate = Promise.withResolvers();
    const receive = createReceiver(async () => {
      dispatches++;
      await gate.promise;
    });

    const first = receive(event);
    const second = receive(event);
    gate.resolve();
    const results = await Promise.all([first, second]);
    assert.equal(dispatches, 1, 'Concurrent deliveries dispatched the same event twice');
    assert.deepEqual(results, ['processed', 'duplicate']);
    console.log('Two overlapping requests dispatched the event once.');
  },

  async retry() {
    let attempts = 0;
    const receive = createReceiver(async () => {
      attempts++;
      if (attempts === 1) throw new Error('temporary upstream failure');
    });

    await assert.rejects(receive(event), /temporary upstream failure/);
    const retryResult = await receive(event);
    assert.equal(retryResult, 'processed', 'The receiver dropped a retry after failed dispatch');
    assert.equal(attempts, 2);
    console.log('A failed dispatch remained eligible for retry.');
  },

  async independent() {
    const gate = Promise.withResolvers();
    const dispatched = [];
    const receive = createReceiver(async ({ id }) => {
      dispatched.push(id);
      if (id === event.id) await gate.promise;
    });

    const first = receive(event);
    try {
      assert.equal(await receive({ id: 'invoice-402' }), 'processed');
    } finally {
      gate.resolve();
      await first;
    }
    assert.deepEqual(dispatched, [event.id, 'invoice-402']);
    console.log('A blocked event did not delay an unrelated delivery.');
  },
};

const scenario = process.argv[2];
assert(Object.hasOwn(scenarios, scenario), `Unknown scenario: ${scenario}`);
try {
  await scenarios[scenario]();
} catch (error) {
  if (error.code !== 'ERR_ASSERTION') throw error;
  console.error(error.message);
  process.exitCode = 1;
}
