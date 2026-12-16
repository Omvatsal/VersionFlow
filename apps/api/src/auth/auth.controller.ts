import { Body, Controller, Get, Headers, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard.js';
import { AuthService } from './auth.service.js';
const registerSchema = z.object({ name: z.string().min(1).max(120), email: z.string().email(), password: z.string().min(12).max(200) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
@Controller('auth')
export class AuthController { constructor(private readonly auth: AuthService) {}
  private cookieOptions(secure: boolean) { return { httpOnly: true, secure, sameSite: secure ? ('none' as const) : ('lax' as const), path: '/' }; }
  private setSessionCookies(response: Response, tokens: { accessToken: string; refreshToken: string }) {
    const secure = process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true';
    const options = this.cookieOptions(secure);
    response.cookie('versionflow_access_token', tokens.accessToken, { ...options, maxAge: 15 * 60 * 1000 });
    response.cookie('versionflow_refresh_token', tokens.refreshToken, { ...options, maxAge: 30 * 24 * 60 * 60 * 1000 });
  }
  @Post('register') async register(@Body() body: unknown, @Res({ passthrough: true }) response: Response) { const result = await this.auth.register(registerSchema.parse(body)); this.setSessionCookies(response, result.tokens); return { success: true, data: result }; }
  @Post('login') async login(@Body() body: unknown, @Res({ passthrough: true }) response: Response) { const input = loginSchema.parse(body); const result = await this.auth.login(input.email, input.password); this.setSessionCookies(response, result.tokens); return { success: true, data: result }; }
  @Post('refresh') async refresh(@Req() request: Request, @Headers('x-refresh-token') token: string | undefined, @Res({ passthrough: true }) response: Response) {
    const cookieToken = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('versionflow_refresh_token='))?.split('=')[1];
    const refreshToken = token || cookieToken;
    if (!refreshToken) throw new UnauthorizedException('Refresh token required');
    const result = await this.auth.refresh(refreshToken);
    this.setSessionCookies(response, result);
    return result;
  }
  @Post('logout') async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const bearer = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : undefined;
    const cookieToken = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('versionflow_access_token='))?.split('=')[1];
    const tokens = [...new Set([bearer, cookieToken].filter((token): token is string => Boolean(token)))];
    for (const token of tokens) {
      try {
        const claims = this.auth.verifyAccessToken(token);
        await this.auth.logout(claims.sessionId);
        break;
      } catch {
        // Try the other credential, then keep logout idempotent for expired sessions.
      }
    }
    const secure = process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true';
    response.clearCookie('versionflow_access_token', this.cookieOptions(secure));
    response.clearCookie('versionflow_refresh_token', this.cookieOptions(secure));
    return { success: true };
  }
  @UseGuards(AuthGuard) @Get('me') async me(@Req() request: AuthenticatedRequest) { return { success: true, data: await this.auth.currentUser(request.user.id) }; }
  @Get('google') google(@Res() response: Response) { const state = randomBytes(32).toString('base64url'); const url = this.auth.googleAuthorizationUrl(state); response.cookie('versionflow_oauth_state', state, { ...this.cookieOptions(process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true'), maxAge: 10 * 60 * 1000 }); return response.redirect(url); }
  @Get('google/callback') async googleCallback(@Req() request: Request, @Res() response: Response) { const code = typeof request.query.code === 'string' ? request.query.code : ''; const state = typeof request.query.state === 'string' ? request.query.state : ''; const saved = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('versionflow_oauth_state='))?.split('=')[1] ?? ''; if (!code || !state || !saved || state.length !== saved.length || !timingSafeEqual(Buffer.from(state), Buffer.from(saved))) return response.status(400).send('Invalid OAuth state'); try { const result = await this.auth.loginWithGoogle(code); const secure = process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true'; response.cookie('versionflow_access_token', result.tokens.accessToken, { ...this.cookieOptions(secure), maxAge: 15 * 60 * 1000 }); response.cookie('versionflow_refresh_token', result.tokens.refreshToken, { ...this.cookieOptions(secure), maxAge: 30 * 24 * 60 * 60 * 1000 }); response.clearCookie('versionflow_oauth_state', { path: '/' }); return response.redirect(`${this.auth.frontendUrl()}/dashboard`); } catch (error: unknown) { const message = error instanceof Error ? error.message : 'Google authentication failed'; return response.redirect(`${this.auth.frontendUrl()}/auth/login?error=${encodeURIComponent(message)}`); } }
  @Get('github') github(@Res() response: Response) { const state = randomBytes(32).toString('base64url'); const url = this.auth.githubAuthorizationUrl(state); response.cookie('versionflow_github_oauth_state', state, { ...this.cookieOptions(process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true'), maxAge: 10 * 60 * 1000 }); return response.redirect(url); }
  @Get('github/callback') async githubCallback(@Req() request: Request, @Res() response: Response) { const code = typeof request.query.code === 'string' ? request.query.code : ''; const state = typeof request.query.state === 'string' ? request.query.state : ''; const saved = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('versionflow_github_oauth_state='))?.split('=')[1] ?? ''; if (request.query.error || !code || !state || !saved || state.length !== saved.length || !timingSafeEqual(Buffer.from(state), Buffer.from(saved))) return response.redirect(`${this.auth.frontendUrl()}/auth/login?error=${encodeURIComponent(request.query.error_description?.toString() || 'Invalid GitHub OAuth state')}`); try { const result = await this.auth.loginWithGitHub(code); const secure = process.env['NODE_ENV'] === 'production' || process.env['RENDER'] === 'true'; response.cookie('versionflow_access_token', result.tokens.accessToken, { ...this.cookieOptions(secure), maxAge: 15 * 60 * 1000 }); response.cookie('versionflow_refresh_token', result.tokens.refreshToken, { ...this.cookieOptions(secure), maxAge: 30 * 24 * 60 * 60 * 1000 }); response.clearCookie('versionflow_github_oauth_state', { path: '/' }); return response.redirect(`${this.auth.frontendUrl()}/dashboard`); } catch (error: unknown) { const message = error instanceof Error ? error.message : 'GitHub authentication failed'; return response.redirect(`${this.auth.frontendUrl()}/auth/login?error=${encodeURIComponent(message)}`); } }
}
