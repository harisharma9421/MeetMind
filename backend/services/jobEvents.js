import { EventEmitter } from 'events';
import { createRedisConnection } from '../config/redis.js';

const CHANNEL = 'meetmind:job-events';
const emitter = new EventEmitter();
emitter.setMaxListeners(200);

let pubClient = null;
let subClient = null;

export function initJobEventBus() {
  if (subClient) return;
  try {
    pubClient = createRedisConnection({ maxRetriesPerRequest: 1 });
    subClient = createRedisConnection({ maxRetriesPerRequest: null });
    pubClient.on('error', () => {});
    subClient.on('error', () => {});

    subClient.connect().then(() => {
      subClient.subscribe(CHANNEL).catch(() => {});
    }).catch(() => {});

    subClient.on('message', (channel, raw) => {
      if (channel !== CHANNEL) return;
      try {
        const event = JSON.parse(raw);
        emitter.emit('job', event);
      } catch {
        // Ignore malformed messages
      }
    });
  } catch {
    // In-process emitter still works if Redis is unavailable
  }
}

export function publishJobEvent(event) {
  const payload = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  emitter.emit('job', payload);
  if (pubClient && pubClient.status === 'ready') {
    pubClient.publish(CHANNEL, JSON.stringify(payload)).catch(() => {});
  }
}

export function subscribeJobEvents(listener) {
  emitter.on('job', listener);
  return () => emitter.off('job', listener);
}
