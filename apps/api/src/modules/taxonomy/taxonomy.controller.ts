import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import {
  CategoriesQuery,
  LocationsQuery,
  type CategoryList,
  type LocalityList,
  type ServiceList,
  type StyleList,
  type TagList,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { Public } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { TaxonomyService } from './taxonomy.service';

/** A5 Taxonomy (08 §2.4): public, cacheable for 60 s. */
@Controller()
export class TaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  /** ETag plus `If-None-Match` answers 304 when the list did not change. */
  @Get('taxonomy/categories')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async categories(
    @Query(new ZodPipe(CategoriesQuery)) query: CategoriesQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CategoryList | undefined> {
    // `listed=true` keeps the categories listed publicly (D-P8-07, D-P8-62): H-30 tiles.
    const body = {
      data:
        query.listed === 'true'
          ? await this.taxonomy.listedCategories()
          : await this.taxonomy.activeCategories(),
    };
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) {
      res.status(304);
      return undefined;
    }
    return body;
  }

  @Get('taxonomy/categories/:id/services')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async services(
    @Param('id', new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') }))
    id: string,
  ): Promise<ServiceList> {
    return { data: await this.taxonomy.servicesOf(id) };
  }

  /** MB-2 vocabulary (21/04 section 5): public, 60 s, ETag like the categories list. */
  @Get('taxonomy/tags')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async tags(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TagList | undefined> {
    const body = await this.taxonomy.activeTags();
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) {
      res.status(304);
      return undefined;
    }
    return body;
  }

  /** MB-4 styles (Ideas study 12): active only, so the list is empty while every style is draft. */
  @Get('taxonomy/styles')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  styles(): Promise<StyleList> {
    return this.taxonomy.activeStyles();
  }

  @Get('locations')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async locations(
    @Query(new ZodPipe(LocationsQuery)) _query: LocationsQuery,
  ): Promise<LocalityList> {
    return { data: await this.taxonomy.activeLocalities() };
  }
}
