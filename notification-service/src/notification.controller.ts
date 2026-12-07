import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUserId } from './current-user';
import { NotificationsDto } from './notification.dto';
import { NotificationService } from './notification.service';

@ApiTags('notifications')
@ApiSecurity({ internal: [], user: [] })
@ApiResponse({ status: 401, description: 'Session invalide.' })
@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @ApiOperation({
    summary: 'Notifications de mes organisations, de la plus récente.',
  })
  @ApiResponse({ status: 200, type: NotificationsDto })
  list(@CurrentUserId() userId: string): Promise<NotificationsDto> {
    return this.notificationService.list(userId);
  }

  @Post('read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Marque toutes mes notifications comme lues.' })
  @ApiResponse({ status: 204 })
  markAllRead(@CurrentUserId() userId: string): Promise<void> {
    return this.notificationService.markAllRead(userId);
  }
}
