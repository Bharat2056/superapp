import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { Client as ElasticClient } from '@elastic/elasticsearch';

export const PG_POOL = 'PG_POOL';
export const REDIS_CLIENT = 'REDIS_CLIENT';
export const ELASTIC_CLIENT = 'ELASTIC_CLIENT';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Pool({
          connectionString: config.getOrThrow<string>('DATABASE_URL'),
        }),
    },
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(config.getOrThrow<string>('REDIS_URL')),
    },
    {
      provide: ELASTIC_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new ElasticClient({
          node: config.getOrThrow<string>('ELASTICSEARCH_URL'),
        }),
    },
  ],
  exports: [PG_POOL, REDIS_CLIENT, ELASTIC_CLIENT],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(ELASTIC_CLIENT) private readonly elastic: ElasticClient,
  ) {}

  async onApplicationShutdown() {
    await Promise.all([
      this.pool.end(),
      this.redis.quit(),
      this.elastic.close(),
    ]);
  }
}