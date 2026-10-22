import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { CreateLead, type LeadCreated } from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Public } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ENV, type Env } from '../../config/env';
import { LeadsService } from './leads.service';

/**
 * `POST /leads` (08 §2.16): called by the marketing website only (CORS and Origin check,
 * D-P8-25, D-P8-70). L-25: 5 per hour per IP from `limits.rate.leads_per_ip_hour`.
 */
@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post()
  @HttpCode(201)
  @Public()
  @RateLimit({ id: 'L-25', limit: 5, windowS: 3_600, key: 'ip', limitSetting: 'leads_per_ip_hour' })
  async create(
    @Body() raw: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LeadCreated | undefined> {
    const origin = req.get('origin');
    if (!origin || !this.env.WEBSITE_ORIGINS.includes(origin)) throw new ApiError('CSRF_REJECTED');
    // The honeypot (REQ-WEB-001): a filled field means a bot. 202 and nothing stored, whatever
    // else the body holds, so the bot learns nothing from validation errors.
    const trap = (raw as { website_url?: unknown } | null)?.website_url;
    if (typeof trap === 'string' && trap.trim() !== '') {
      res.status(202);
      return undefined;
    }
    return this.leads.create(new ZodPipe(CreateLead).transform(raw));
  }
}
