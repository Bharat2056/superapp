import { Controller, Get, Inject } from '@nestjs/common';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { Client as ElasticClient } from '@elastic/elasticsearch';
import { AppService } from './app.service.js';
import { ELASTIC_CLIENT, PG_POOL, REDIS_CLIENT } from './infra/infra.module.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(ELASTIC_CLIENT) private readonly elastic: ElasticClient,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  async getHealth() {
    const [pgRes, redisPong, esAlive] = await Promise.all([
      this.pool.query('SELECT NOW() AS db_time'),
      this.redis.ping(),
      this.elastic.ping(),
    ]);

    return {
      status: 'ok',
      postgres: pgRes.rows[0].db_time,
      redis: redisPong,
      elasticsearch: esAlive,
    };
  }
}