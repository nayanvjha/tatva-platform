import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  CatalogueBrowseQuery,
  CatalogueFinishesQuery,
  CatalogueProductsQuery,
  type CatalogueBrowseResult,
  type CatalogueCategoryList,
  type CatalogueItemPage,
  type CatalogueFinishList,
  type CatalogueProductDetail,
  type CatalogueProductList,
  type CatalogueSupplierPage,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit, type RateLimitPolicy } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CatalogueBrowseService } from './catalogue-browse.service';
import { CatalogueFinishesService } from './catalogue-finishes.service';
import { CatalogueService } from './catalogue.service';

/** DS-032 section 8 (proposal, estimate): 120 catalogue reads per minute per address. */
const L_CATALOGUE: RateLimitPolicy = {
  id: 'catalogue_read',
  limit: 120,
  windowS: 60,
  key: 'ip',
  limitSetting: 'catalogue_read_per_ip_min',
};

const productId = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** A supplier's short name; anything else is 404 without a query. */
const supplierSlug = {
  transform(v: unknown): string {
    if (typeof v !== 'string' || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(v))
      throw new ApiError('NOT_FOUND');
    return v;
  },
};

/**
 * The catalogue as the Plan Studio reads it (DS-032, DS-033; BF-092), and the homeowner product pages (EC-006). Sign-in is optional
 * (D-DS-311: SD-06 option C limits nothing to members, and the Studio works signed out), the web
 * session is accepted, and every route answers 404 while `features.plan_catalogue` is off. No
 * answer carries a price, rate or currency before SD-12 (D-BF-0920).
 */
@Controller('catalogue')
@WebSession()
export class CatalogueController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly finishes: CatalogueFinishesService,
    private readonly browseService: CatalogueBrowseService,
  ) {}

  @Get('products')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  list(
    @Query(new ZodPipe(CatalogueProductsQuery)) query: CatalogueProductsQuery,
  ): Promise<CatalogueProductList> {
    return this.catalogue.list(query);
  }

  @Get('products/:id')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  detail(@Param('id', productId) id: string): Promise<CatalogueProductDetail> {
    return this.catalogue.detail(id);
  }

  @Get('finishes')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  finishList(
    @Query(new ZodPipe(CatalogueFinishesQuery)) query: CatalogueFinishesQuery,
  ): Promise<CatalogueFinishList> {
    return this.finishes.list(query);
  }

  /** EC-006 EC-P-01: categories with counts, and whether text and photo search are set up. */
  @Get('categories')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  categories(): Promise<CatalogueCategoryList> {
    return this.browseService.categories();
  }

  /** EC-006 EC-P-02 and EC-P-03: browse with filters and sort; `q` needs `product_search`. */
  @Get('browse')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  browse(
    @Query(new ZodPipe(CatalogueBrowseQuery)) query: CatalogueBrowseQuery,
  ): Promise<CatalogueBrowseResult> {
    return this.browseService.browse(query);
  }

  /** EC-006 EC-P-04 and EC-P-05: the product page with its gallery and the two rails. */
  @Get('items/:id')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  item(@Param('id', productId) id: string): Promise<CatalogueItemPage> {
    return this.browseService.item(id);
  }

  /** EC-017 EC-P-07: an active supplier's public page; no contact details, reviews or prices. */
  @Get('suppliers/:slug')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_CATALOGUE)
  supplier(@Param('slug', supplierSlug) slug: string): Promise<CatalogueSupplierPage> {
    return this.browseService.supplierPage(slug);
  }
}
