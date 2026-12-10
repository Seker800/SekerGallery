import { Body, Get, Inject, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { LibraryMode } from '@prisma/client';
import type { Request, Response } from 'express';
import { AccessAuthGuard } from '../auth/access-auth.guard';
import { BrowserOriginGuard } from '../auth/browser-origin.guard';
import { BrowserPrincipalGuard } from '../auth/browser-principal.guard';
import { CurrentPrincipal } from '../auth/current-principal.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { UpdatePrivacyVisibilityDto } from '../auth/dto';
import { PrivacyVisibilityService } from '../auth/privacy-visibility.service';
import { LIBRARY_MODE } from './library-mode';

@UseGuards(AccessAuthGuard, BrowserPrincipalGuard)
export class LibraryPrivacyVisibilityController {
  constructor(
    private readonly visibility: PrivacyVisibilityService,
    @Inject(LIBRARY_MODE) private readonly mode: LibraryMode,
  ) {}

  @Get()
  get(@CurrentPrincipal() principal: AuthPrincipal, @Req() request: Request) {
    return this.visibility.getStatus(principal.sub, request, this.mode);
  }

  @Put()
  @UseGuards(BrowserOriginGuard)
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() input: UpdatePrivacyVisibilityDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.visibility.update(principal.sub, response, input, this.mode);
  }
}
