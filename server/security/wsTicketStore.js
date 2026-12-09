/**
 * Short-lived one-time WebSocket tickets (replaces JWT in query strings).
 */

import { randomBytes } from 'crypto';

const DEFAULT_TTL_MS = 60_000;
const MAX_TICKETS = 10_000;

/** @type {Map<string, { userId: string, tokenVersion: number, expiresAt: number }>} */
const tickets = new Map();

function pruneExpired(now = Date.now()) {
  for (const [id, entry] of tickets) {
    if (entry.expiresAt <= now) {
      tickets.delete(id);
    }
  }
  while (tickets.size > MAX_TICKETS) {
    const oldest = tickets.keys().next().value;
    tickets.delete(oldest);
  }
}

/**
 * @param {{ id: string, tokenVersion?: number }} user
 * @param {number} [ttlMs]
 * @returns {string}
 */
export function issueWsTicket(user, ttlMs = DEFAULT_TTL_MS) {
  pruneExpired();
  const ticket = randomBytes(32).toString('hex');
  tickets.set(ticket, {
    userId: String(user.id),
    tokenVersion: user.tokenVersion ?? 1,
    expiresAt: Date.now() + ttlMs,
  });
  return ticket;
}

/**
 * Consume a ticket (single use). Returns payload or null.
 * @param {string} ticket
 * @returns {{ userId: string, tokenVersion: number } | null}
 */
export function consumeWsTicket(ticket) {
  if (!ticket || typeof ticket !== 'string') {
    return null;
  }
  pruneExpired();
  const entry = tickets.get(ticket);
  if (!entry) {
    return null;
  }
  tickets.delete(ticket);
  if (entry.expiresAt <= Date.now()) {
    return null;
  }
  return { userId: entry.userId, tokenVersion: entry.tokenVersion };
}

/** Test helper */
export function clearWsTickets() {
  tickets.clear();
}

export function wsTicketCount() {
  return tickets.size;
}
