import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SalesSummaryDto, SalesSummaryQueryDto } from './sale.dto';
import { SaleService } from './sale.service';

// Pour les autres services, sans utilisateur : la gateway ne relaie pas
// /api/internal, seul le token interne y donne accès.
@ApiTags('internal')
@Controller('internal/organizations/:organizationId/sales')
export class InternalController {
  constructor(private readonly saleService: SaleService) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Total des ventes sur une période, pour le résumé du mois.',
  })
  @ApiResponse({ status: 200, type: SalesSummaryDto })
  summary(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SalesSummaryQueryDto,
  ): Promise<SalesSummaryDto> {
    return this.saleService.totals(organizationId, query);
  }
}
