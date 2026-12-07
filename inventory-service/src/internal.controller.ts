import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { InventorySummaryDto } from './inventory.dto';
import { InventoryService } from './inventory.service';

// Pour les autres services, sans utilisateur : la gateway ne relaie pas
// /api/internal, seul le token interne y donne accès.
@ApiTags('internal')
@Controller('internal/organizations/:organizationId/inventory')
export class InternalController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Valeur du stock, pour le résumé du mois.' })
  @ApiResponse({ status: 200, type: InventorySummaryDto })
  summary(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ): Promise<InventorySummaryDto> {
    return this.inventoryService.totals(organizationId);
  }
}
