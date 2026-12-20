import { beforeAll, describe, expect, it } from 'vitest';

import { applyLanguage } from '@/i18n';
import {
  DEFAULT_LIFO_ORDERING,
  DELAY_DATE_ORDERING,
  OPEN_ORDER_STATUS_FILTER,
  PENDING_FIFO_ORDERING,
  PRIORITY_QUEUE_ORDERING,
  buildPaginationItems,
  columnOrdering,
  defaultOrderingForFlow,
  isAbortError,
  isInvalidPageError,
  nextActionFor,
  orderingLabel,
  toggleColumnOrdering,
} from './orderQueue';

// The assertions below read the English labels.
beforeAll(() => applyLanguage('en'));

describe('order queue defaults', () => {
  it('uses the backend orderings the API accepts', () => {
    expect(PRIORITY_QUEUE_ORDERING).toBe('lifecycle_priority,business_priority_rank,created_at,id');
    expect(PENDING_FIFO_ORDERING).toBe('created_at,id');
    expect(DELAY_DATE_ORDERING).toBe('delay_date,id');
    expect(DEFAULT_LIFO_ORDERING).toBe('-updated_at,-id');
  });

  it('opens All on the priority queue, New as FIFO, Delayed by call-back date', () => {
    expect(defaultOrderingForFlow('all')).toBe(PRIORITY_QUEUE_ORDERING);
    expect(defaultOrderingForFlow('new')).toBe(PENDING_FIFO_ORDERING);
    expect(defaultOrderingForFlow('delayed')).toBe(DELAY_DATE_ORDERING);
  });

  it('reads every other tab most-recently-updated first', () => {
    for (const flow of ['confirmed', 'not_answered', 'packaging', 'done', 'returned', 'canceled']) {
      expect(defaultOrderingForFlow(flow)).toBe(DEFAULT_LIFO_ORDERING);
    }
  });

  it('defaults My Orders to the open statuses', () => {
    expect(OPEN_ORDER_STATUS_FILTER).toBe('new,not_answered,delayed,confirmed,packaging');
  });
});

describe('column sorting', () => {
  it('adds an id tie-breaker in the same direction', () => {
    expect(columnOrdering('total', 'asc')).toBe('total,id');
    expect(columnOrdering('total', 'desc')).toBe('-total,-id');
  });

  it('toggles a column and starts dates newest first', () => {
    expect(toggleColumnOrdering(PRIORITY_QUEUE_ORDERING, 'total')).toBe('total,id');
    expect(toggleColumnOrdering('total,id', 'total')).toBe('-total,-id');
    expect(toggleColumnOrdering('-total,-id', 'total')).toBe('total,id');
    expect(toggleColumnOrdering(PRIORITY_QUEUE_ORDERING, 'created_at')).toBe('-created_at,-id');
  });

  it('maps the next-action column to the full priority queue', () => {
    expect(toggleColumnOrdering(DEFAULT_LIFO_ORDERING, 'lifecycle_priority')).toBe(PRIORITY_QUEUE_ORDERING);
    expect(toggleColumnOrdering(PRIORITY_QUEUE_ORDERING, 'lifecycle_priority')).toBe('-lifecycle_priority,-id');
    expect(toggleColumnOrdering('-lifecycle_priority,-id', 'lifecycle_priority')).toBe(PRIORITY_QUEUE_ORDERING);
  });

  it('labels the active ordering truthfully', () => {
    expect(orderingLabel(PRIORITY_QUEUE_ORDERING).title).toBe('Priority queue');
    expect(orderingLabel(PENDING_FIFO_ORDERING).title).toBe('Oldest first');
    expect(orderingLabel('-total,-id').title).toBe('Highest total');
    expect(orderingLabel('order_number,id', { order_number: 'Order #' })).toEqual({
      title: 'Sorted by Order #',
      description: 'Ascending',
    });
  });
});

describe('next action chip', () => {
  it('maps every lifecycle band to a short action', () => {
    const labels = [0, 1, 2, 3, 4, 5, 6].map(band =>
      nextActionFor({ status: 'new', lifecycle_priority: band })?.label);
    expect(labels).toEqual([
      'Call back now',
      'To confirm',
      'No answer · retry',
      'Waiting at POS',
      'Ready to ship',
      'In packaging',
      'Call back later',
    ]);
  });

  it('shows no chip for finished, deleted or band-10 orders', () => {
    expect(nextActionFor({ status: 'done', lifecycle_priority: 10 })).toBeNull();
    expect(nextActionFor({ status: 'returned', lifecycle_priority: 1 })).toBeNull();
    expect(nextActionFor({ status: 'canceled', lifecycle_priority: null })).toBeNull();
    expect(nextActionFor({ status: 'new', lifecycle_priority: 1, is_deleted: true })).toBeNull();
    expect(nextActionFor({ status: 'confirmed', lifecycle_priority: 10 })?.label).toBe('Ready to ship');
  });

  it('falls back to the status when the payload has no band', () => {
    expect(nextActionFor({ status: 'not_answered' })?.label).toBe('No answer · retry');
    expect(nextActionFor({ status: 'packaging', sent_to_pos_at: '2026-12-18T10:00:00Z' })?.label)
      .toBe('Waiting at POS');
    expect(nextActionFor({ status: 'packaging', sent_to_pos_at: null })?.label).toBe('In packaging');
  });
});

describe('request helpers', () => {
  it('recognises an out-of-range page and an aborted request', () => {
    expect(isInvalidPageError({ response: { status: 404 } })).toBe(true);
    expect(isInvalidPageError({ response: { status: 500 } })).toBe(false);
    expect(isAbortError({ name: 'CanceledError' })).toBe(true);
    expect(isAbortError(new Error('boom'))).toBe(false);
  });
});

describe('numbered pagination', () => {
  it('shows every page for short result sets', () => {
    expect(buildPaginationItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('shows useful page windows at the beginning, middle, and end', () => {
    expect(buildPaginationItems(2, 20)).toEqual([1, 2, 3, 4, 5, 'ellipsis-right', 20]);
    expect(buildPaginationItems(10, 20)).toEqual([
      1,
      'ellipsis-left',
      9,
      10,
      11,
      'ellipsis-right',
      20,
    ]);
    expect(buildPaginationItems(19, 20)).toEqual([
      1,
      'ellipsis-left',
      16,
      17,
      18,
      19,
      20,
    ]);
  });
});
