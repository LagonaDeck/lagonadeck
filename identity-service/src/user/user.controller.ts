import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentSessionId,
  CurrentUserId,
  SessionGuard,
} from '../session/session.guard';
import {
  ChangePasswordDto,
  ConfirmEmailDto,
  CreateUserDto,
  CurrentUserDto,
  DashboardWidgetsDto,
  ResendConfirmationDto,
  UpdateProfileDto,
  UserPublicDto,
} from './models/dtos/user.dto';
import { UserService } from './user.service';

@ApiTags('users')
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Post()
  @ApiOperation({ summary: 'Crée un utilisateur.' })
  @ApiResponse({ status: 201, type: UserPublicDto })
  @ApiResponse({
    status: 409,
    description: 'Email ou nom d’utilisateur déjà utilisé.',
  })
  async createUser(@Body() dto: CreateUserDto): Promise<UserPublicDto> {
    const user = await this.userService.create(dto);
    return UserPublicDto.fromEntity(user);
  }

  @Post('confirm-email')
  @HttpCode(204)
  @ApiOperation({ summary: 'Confirme l’adresse e-mail avec le token reçu.' })
  @ApiResponse({ status: 400, description: 'Lien invalide ou expiré.' })
  confirmEmail(@Body() dto: ConfirmEmailDto): Promise<void> {
    return this.userService.confirmEmail(dto.token);
  }

  @Post('confirm-email/resend')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Renvoie le lien de confirmation, au plus une fois par minute ; même réponse si l’adresse n’a pas de compte.',
  })
  resendConfirmation(@Body() dto: ResendConfirmationDto): Promise<void> {
    return this.userService.resendConfirmation(dto.email);
  }

  @Patch('me')
  @UseGuards(SessionGuard)
  @ApiSecurity({ internal: [], user: [] })
  @ApiOperation({ summary: "Modifie le profil de l'utilisateur connecté." })
  @ApiResponse({ status: 200, type: CurrentUserDto })
  @ApiResponse({ status: 401, description: 'Session invalide.' })
  @ApiResponse({
    status: 409,
    description: 'Email ou nom d’utilisateur déjà utilisé.',
  })
  async updateMe(
    @CurrentUserId() userId: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<CurrentUserDto> {
    const user = await this.userService.updateProfile(userId, dto);
    return CurrentUserDto.fromEntity(user);
  }

  @Get('me/dashboard-widgets')
  @UseGuards(SessionGuard)
  @ApiSecurity({ internal: [], user: [] })
  @ApiOperation({
    summary: "Widgets du tableau de bord de l'utilisateur connecté.",
  })
  @ApiResponse({ status: 200, type: DashboardWidgetsDto })
  @ApiResponse({ status: 401, description: 'Session invalide.' })
  dashboardWidgets(
    @CurrentUserId() userId: string,
  ): Promise<DashboardWidgetsDto> {
    return this.userService.dashboardWidgets(userId);
  }

  @Put('me/dashboard-widgets')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  @ApiSecurity({ internal: [], user: [] })
  @ApiOperation({
    summary:
      "Enregistre l'ordre et la visibilité des widgets du tableau de bord.",
  })
  @ApiResponse({ status: 400, description: 'Widget en double ou invalide.' })
  @ApiResponse({ status: 401, description: 'Session invalide.' })
  saveDashboardWidgets(
    @CurrentUserId() userId: string,
    @Body() dto: DashboardWidgetsDto,
  ): Promise<void> {
    return this.userService.saveDashboardWidgets(userId, dto);
  }

  @Put('me/password')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  @ApiSecurity({ internal: [], user: [] })
  @ApiHeader({ name: 'x-session-id', required: true })
  @ApiOperation({
    summary:
      "Change le mot de passe de l'utilisateur connecté et ferme ses autres sessions.",
  })
  @ApiResponse({
    status: 400,
    description:
      'Mot de passe actuel incorrect ou nouveau mot de passe invalide.',
  })
  @ApiResponse({ status: 401, description: 'Session invalide.' })
  changePassword(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    return this.userService.changePassword(userId, sessionId, dto);
  }
}
