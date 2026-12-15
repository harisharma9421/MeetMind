import IORedis from 'ioredis';

const DEFAULT_REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

export function getRedisUrl() {
  return (process.env.REDIS_URL || '').trim() || DEFAULT_REDIS_URL;
}

export function isRedisConfigured() {
  return Boolean((process.env.REDIS_URL || '').trim()) || process.env.JOB_QUEUE_MODE === 'bullmq';
}

export function createRedisConnection({ maxRetriesPerRequest = null } = {}) {
  return new IORedis(getRedisUrl(), {
    maxRetriesPerRequest,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      if (times > 3) return null;
      return Math.min(times * 500, 2000);
    },
  });
}

export async function checkRedisHealth() {
  const client = createRedisConnection({ maxRetriesPerRequest: 1 });
  client.on('error', () => {});
  try {
    await client.connect();
    const pong = await client.ping();
    return {
      status: pong === 'PONG' ? 'ok' : 'degraded',
      url: getRedisUrl().replace(/:[^:@]+@/, ':***@'),
    };
  } catch (error) {
    return {
      status: 'unavailable',
      url: getRedisUrl().replace(/:[^:@]+@/, ':***@'),
      error: error.message,
    };
  } finally {
    client.disconnect();
  }
}
