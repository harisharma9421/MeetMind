import { EventEmitter } from 'events';

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

export function initJobEventBus() {
  // Pure local in-process event bus; no external Redis broker required.
}

export function publishJobEvent(event) {
  const payload = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  emitter.emit('job', payload);
}

export function subscribeJobEvents(listener) {
  emitter.on('job', listener);
  return () => emitter.off('job', listener);
}
