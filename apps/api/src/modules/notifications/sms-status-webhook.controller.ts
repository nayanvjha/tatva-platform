import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import type { SmsStatusAck } from '@tatva/contracts';
import { Public } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { NoticeSmsService, parseSmsReport } from './notice-sms.service';

/** The header MSG91's webhook is configured to send with the shared secret (D-S2-4607). */
export const SMS_WEBHOOK_SECRET_HEADER = 'x-tatva-webhook-secret';

/**
 * MSG91 SMS delivery reports (Scenario 2 W4.06). No session: the provider authenticates with the
 * shared secret MSG91_SMS_WEBHOOK_SECRET in a header, compared in constant time; a missing or wrong
 * secret, or SMS notices off, answers 401 and changes nothing. With the right secret the answer is
 * always 200, also for unknown request ids, so the provider never retries a report already taken.
 * The body (which holds phone numbers) is never logged, echoed or stored: only a short status word
 * reaches the matching row. Rate limited per address (`limits.rate.sms_status_webhook_per_ip_min`).
 */
@Controller('webhooks/msg91')
export class SmsStatusWebhookController {
  constructor(private readonly sms: NoticeSmsService) {}

  @Post('sms-status')
  @HttpCode(200)
  @Public()
  @RateLimit({
    id: 'L-SMS-DLR',
    limit: 600,
    windowS: 60,
    key: 'ip',
    limitSetting: 'sms_status_webhook_per_ip_min',
  })
  async status(
    @Headers(SMS_WEBHOOK_SECRET_HEADER) secret: string | undefined,
    @Body() body: unknown,
  ): Promise<SmsStatusAck> {
    if (!this.sms.secretMatches(secret)) throw new ApiError('UNAUTHENTICATED');
    await this.sms.applyReport(parseSmsReport(body));
    return { ok: true };
  }
}
