import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Patch,
  Post,
  Put,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { authenticate, callIdentity } from './identity';
import { readCookie } from './relay';

interface Session {
  token: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string;
}

const cookie = (name: string, value: string, path: string, expires: Date) =>
  `${name}=${value}; Path=${path}; Expires=${expires.toUTCString()}; HttpOnly; Secure; SameSite=Strict`;

// Le refresh token n'est envoyé qu'aux routes d'auth, pas au reste de l'API.
function setSessionCookies(res: ServerResponse, session: Session) {
  res.setHeader('Set-Cookie', [
    cookie('session', session.token, '/api', new Date(session.expiresAt)),
    cookie(
      'refresh',
      session.refreshToken,
      '/api/auth',
      new Date(session.refreshExpiresAt),
    ),
  ]);
}

function clearSessionCookies(res: ServerResponse) {
  res.setHeader('Set-Cookie', [
    cookie('session', '', '/api', new Date(0)),
    cookie('refresh', '', '/api/auth', new Date(0)),
  ]);
}

@Controller('auth')
export class AuthController {
  // Pas de session : la connexion attend que l'adresse soit confirmée.
  @Post('signup')
  signup(@Body() body: unknown): Promise<unknown> {
    return callIdentity('/api/users', { body });
  }

  @Post('confirm-email')
  @HttpCode(204)
  async confirmEmail(@Body() body: unknown): Promise<void> {
    await callIdentity('/api/users/confirm-email', { body });
  }

  @Post('confirm-email/resend')
  @HttpCode(204)
  async resendConfirmation(@Body() body: unknown): Promise<void> {
    await callIdentity('/api/users/confirm-email/resend', { body });
  }

  @Post('login')
  @HttpCode(204)
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    setSessionCookies(res, await callIdentity('/api/sessions', { body }));
  }

  @Post('refresh')
  @HttpCode(204)
  async refresh(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const refreshToken = readCookie(cookies, 'refresh');
    if (!refreshToken) throw new UnauthorizedException('Session invalide');
    setSessionCookies(
      res,
      await callIdentity('/api/sessions/refresh', { body: { refreshToken } }),
    );
  }

  @Get('me')
  async me(@Headers('cookie') cookies: string | undefined): Promise<unknown> {
    return (await authenticate(cookies)).user;
  }

  @Patch('me')
  async updateMe(
    @Headers('cookie') cookies: string | undefined,
    @Body() body: unknown,
  ): Promise<unknown> {
    return callIdentity('/api/users/me', {
      method: 'PATCH',
      body,
      session: await authenticate(cookies),
    });
  }

  @Put('me/password')
  @HttpCode(204)
  async changePassword(
    @Headers('cookie') cookies: string | undefined,
    @Body() body: unknown,
  ): Promise<void> {
    await callIdentity('/api/users/me/password', {
      method: 'PUT',
      body,
      session: await authenticate(cookies),
    });
  }

  @Get('me/dashboard-widgets')
  async dashboardWidgets(
    @Headers('cookie') cookies: string | undefined,
  ): Promise<unknown> {
    return callIdentity('/api/users/me/dashboard-widgets', {
      session: await authenticate(cookies),
    });
  }

  @Put('me/dashboard-widgets')
  @HttpCode(204)
  async saveDashboardWidgets(
    @Headers('cookie') cookies: string | undefined,
    @Body() body: unknown,
  ): Promise<void> {
    await callIdentity('/api/users/me/dashboard-widgets', {
      method: 'PUT',
      body,
      session: await authenticate(cookies),
    });
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const refreshToken = readCookie(cookies, 'refresh');
    if (refreshToken) {
      await callIdentity('/api/sessions/logout', { body: { refreshToken } });
    }
    clearSessionCookies(res);
  }
}
