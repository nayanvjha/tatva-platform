import { Body, Controller, Param, ParseIntPipe, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import type { DesignRevisionView } from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { DatasetSignalsService } from './dataset-signals.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const versionNo = new ParseIntPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** One tap per saved version; set at build (not measured), well above a person's pace. */
const L_REASON = { id: 'dataset.revision.write', limit: 30, windowS: 60, key: 'user' } as const;

/**
 * AI3-12: one tapped revision reason after a professional saves a new version. 404 while
 * `dataset_signals` is off, for a design or canvas that is not the caller's, or for a version they
 * did not save (owner checks before the body); 403 unless acting as a professional; 400 for any
 * body other than one `reason_code`; 201 kept, 200 when the first tap already stands.
 */
@Controller()
export class DatasetSignalsController {
  constructor(private readonly signals: DatasetSignalsService) {}

  @Post('design/projects/:id/versions/:version/revision-reason')
  @Access(MEMBER_WRITE)
  @WebSession()
  @RateLimit(L_REASON)
  async designReason(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', versionNo) version: number,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesignRevisionView> {
    const out = await this.signals.designRevision(actor, id, version, body);
    res.status(out.created ? 201 : 200);
    return out.view;
  }

  @Post('canvas/documents/:id/versions/:n/revision-reason')
  @Access(MEMBER_WRITE)
  @WebSession()
  @RateLimit(L_REASON)
  async canvasReason(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('n', versionNo) n: number,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesignRevisionView> {
    const out = await this.signals.canvasRevision(actor, id, n, body);
    res.status(out.created ? 201 : 200);
    return out.view;
  }
}
