import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { OrganizationMembersDto } from './models/dtos/organization.dto';
import { OrganizationService } from './organization.service';

// Pour les autres services, sans utilisateur : la gateway ne relaie pas
// /api/internal, seul le token interne y donne accès.
@ApiTags('internal')
@Controller('internal/organizations')
export class InternalController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get(':organizationId')
  @ApiOperation({
    summary: "Nom et adresse des membres, pour les e-mails d'alerte.",
  })
  @ApiResponse({ status: 200, type: OrganizationMembersDto })
  @ApiResponse({ status: 404, description: 'Organisation introuvable.' })
  getMemberAddresses(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ): Promise<OrganizationMembersDto> {
    return this.organizationService.getMemberAddresses(organizationId);
  }
}
