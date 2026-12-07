import { All, Controller, Headers, Req, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { authenticate } from './identity';
import { relay, type ProxiedRequest } from './relay';

@Controller('notifications')
export class NotificationController {
  @All(['', '*path'])
  async forward(
    @Req() req: ProxiedRequest,
    @Headers('cookie') cookies: string | undefined,
    @Res() res: ServerResponse,
  ): Promise<void> {
    return relay(
      req,
      await authenticate(cookies),
      res,
      '/api/notifications',
      () => process.env.NOTIFICATION_SERVICE_URL,
    );
  }
}
