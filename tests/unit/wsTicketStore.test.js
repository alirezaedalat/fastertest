import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  issueWsTicket,
  consumeWsTicket,
  clearWsTickets,
} from '../../server/security/wsTicketStore.js';

describe('wsTicketStore', () => {
  it('issues one-time tickets', () => {
    clearWsTickets();
    const ticket = issueWsTicket({ id: 'u1', tokenVersion: 2 });
    const first = consumeWsTicket(ticket);
    assert.deepEqual(first, { userId: 'u1', tokenVersion: 2 });
    assert.equal(consumeWsTicket(ticket), null);
  });

  it('rejects unknown tickets', () => {
    assert.equal(consumeWsTicket('nope'), null);
  });
});
