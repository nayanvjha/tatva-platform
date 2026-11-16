import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  CSRF_COOKIE,
  MEMBER_SESSION_COOKIE,
  WebVerify,
  type MemberSessionList,
  type WebSignInResult,
  type WebSignInStatus,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { cookieValue, type ActorRequest } from '../../common/access/access.guard';
import { ANY_STATE, CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { randomToken } from '../../common/crypto';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const SESSION_ANY = { realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' } as const;

/** L-WEB-VERIFY (PROPOSED, seed 042): web code checks per IP per hour, beside the OTP limits. */
const L_WEB_VERIFY = {
  id: 'L-WEB-VERIFY',
  limit: 30,
  windowS: 3_600,
  key: 'ip',
  limitSetting: 'web_verify_per_ip_hour',
} as const;

/**
 * DS-008 (D-DS rows, REVIEW): the member cookie. `__Host-` forces host-only, Secure and `Path=/`,
 * so it never reaches the admin host or a subdomain. `SameSite=Lax`, not Strict, so a link from the
 * website or a text message opens `/studio/plan` signed in; the CSRF check covers writes.
 */
export function setMemberCookies(res: Response, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie(MEMBER_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
  // Readable by the page's script on purpose: it sends the value back in `x-tatva-csrf`.
  res.cookie(CSRF_COOKIE, randomToken(), {
    httpOnly: false,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

export function clearMemberCookies(res: Response): void {
  res.clearCookie(MEMBER_SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie(CSRF_COOKIE, { httpOnly: false, secure: true, sameSite: 'lax', path: '/' });
}

/** "Chrome on Mac" from a user agent; never the full string, never the IP. */
export function deviceLabel(userAgent: string | null | undefined, platform: string): string {
  if (platform === 'android') return 'Tatva app on Android';
  if (platform === 'ios') return 'Tatva app on iPhone';
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'A browser';
  const os = /iPhone|iPad/.test(ua)
    ? 'iPhone or iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return os ? `${browser} on ${os}` : browser;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/**
 * DS-008 (SD-01 option B, decided 16 Nov 2026): member sign-in on the web for the Plan Studio.
 * `POST /auth/otp/request` is reused unchanged; the phone app's `POST /auth/otp/verify` and
 * bearer path are untouched. With `features.web_member_signin` off, verify answers 404 and the
 * guard ignores the cookie everywhere.
 */
@Controller('auth')
export class WebAuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(DB) private readonly db: DbHandle,
  ) {}

  private async assertOn(): Promise<void> {
    const flag = await this.settings.get(
      SETTING.webMemberSignin.key,
      SETTING.webMemberSignin.schema,
    );
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  /** Public: whether web sign-in is on, so the page offers "Save to my account" only then. */
  @Get('web/status')
  @Access({ realm: 'app', auth: 'none' })
  async webStatus(): Promise<WebSignInStatus> {
    const flag = await this.settings.get(
      SETTING.webMemberSignin.key,
      SETTING.webMemberSignin.schema,
    );
    return { enabled: flag.enabled };
  }

  @Post('web/verify')
  @HttpCode(200)
  @Access({ realm: 'app', auth: 'none' })
  @RateLimit(L_WEB_VERIFY)
  async webVerify(
    @Body(new ZodPipe(WebVerify)) body: WebVerify,
    @Req() req: ActorRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WebSignInResult> {
    await this.assertOn();
    const result = await this.auth.verify(body.phone, body.code, {
      platform: 'web',
      ip: req.ip,
      userAgent: req.get('user-agent'),
      anonymousId: body.anonymous_id,
    });
    // Fixation: a session cookie that came with the sign-in is ended, so a planted one cannot live on.
    const old = cookieValue(req, MEMBER_SESSION_COOKIE);
    if (old) {
      const planted = await this.sessions.resolve(old);
      if (planted) await this.sessions.revoke(planted.sessionId, 'rotation');
    }
    setMemberCookies(res, result.session.token, new Date(result.session.expires_at));
    return {
      user: result.user,
      is_new: result.is_new,
      next: result.next,
      session: { expires_at: result.session.expires_at },
    };
  }

  @Post('web/logout')
  @HttpCode(204)
  @Access(SESSION_ANY)
  @WebSession()
  async webLogout(
    @CurrentUser() actor: UserActor,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(actor);
    clearMemberCookies(res);
  }

  /** The member's live sessions, newest first, at most 50 (bearer or cookie). */
  @Get('sessions')
  @Access(SESSION_ANY)
  @WebSession()
  async listSessions(@CurrentUser() actor: UserActor): Promise<MemberSessionList> {
    const rows = (await this.db.db.execute(sql`
      SELECT id, platform::text AS platform, user_agent, created_at, last_seen_at
        FROM sessions
       WHERE user_id = ${actor.userId} AND revoked_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC, id DESC
       LIMIT 50`)) as unknown as {
      id: string;
      platform: 'android' | 'ios' | 'web';
      user_agent: string | null;
      created_at: string | Date;
      last_seen_at: string | Date | null;
    }[];
    return {
      items: rows.map((r) => ({
        id: r.id,
        platform: r.platform,
        device_label: deviceLabel(r.user_agent, r.platform),
        created_at: iso(r.created_at),
        last_seen_at: r.last_seen_at ? iso(r.last_seen_at) : null,
        current: r.id === actor.sessionId,
      })),
    };
  }

  /** Signs out one of the member's own sessions; another member's id is 404. */
  @Delete('sessions/:id')
  @HttpCode(204)
  @Access(SESSION_ANY)
  @WebSession()
  async revokeSession(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const [row] = (await this.db.db.execute(sql`
      SELECT id FROM sessions
       WHERE id = ${id} AND user_id = ${actor.userId} AND revoked_at IS NULL`)) as unknown as {
      id: string;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    await this.sessions.revoke(id, 'user_revoke');
    await this.db.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'auth.session_revoke',
        entityType: 'session',
        entityId: id,
      });
    });
    if (id === actor.sessionId && req.viaWebCookie) clearMemberCookies(res);
  }
}
