import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type JwtPayload } from '../auth/auth.guard.js';
import { SearchService } from './search.service.js';

@UseGuards(AuthGuard)
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  search(
    @Req() req: { user: JwtPayload },
    @Query('q') q = '',
    @Query('type') type: 'all' | 'users' | 'moments' | 'messages' = 'all',
  ) {
    return this.searchService.globalSearch(req.user.sub, q, type);
  }

  @Post('reindex')
  reindex() {
    return this.searchService.reindexAll();
  }
}