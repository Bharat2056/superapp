import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module.js';
import { MiniProgramsController } from './mini-programs.controller.js';
import { MiniProgramsService } from './mini-programs.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [MiniProgramsController],
  providers: [MiniProgramsService],
})
export class MiniProgramsModule {}