import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PurchasesSummaryDto, PurchasesSummaryQueryDto } from './purchase.dto';
import { PurchaseService } from './purchase.service';

// Pour les autres services, sans utilisateur : la gateway ne relaie pas
// /api/internal, seul le token interne y donne accès.
@ApiTags('internal')
@Controller('internal/organizations/:organizationId/purchases')
export class InternalController {
  constructor(private readonly purchaseService: PurchaseService) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Total des achats sur une période, pour le résumé du mois.',
  })
  @ApiResponse({ status: 200, type: PurchasesSummaryDto })
  summary(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: PurchasesSummaryQueryDto,
  ): Promise<PurchasesSummaryDto> {
    return this.purchaseService.totals(organizationId, query);
  }
}
