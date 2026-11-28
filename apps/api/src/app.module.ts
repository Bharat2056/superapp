import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { InfraModule } from './infra/infra.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { LedgerModule } from './modules/ledger/ledger.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { MomentsModule } from './modules/moments/moments.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { MiniProgramsModule } from './modules/mini-programs/mini-programs.module.js';
import { ChannelsModule } from './modules/channels/channels.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    InfraModule,
    MediaModule,
    SearchModule,
    AuthModule,
    ChatModule,
    LedgerModule,
    MomentsModule,
    MiniProgramsModule,
    ChannelsModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}