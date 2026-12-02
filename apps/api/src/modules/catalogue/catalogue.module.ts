import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import {
  DesignAssetsAdminController,
  DesignAssetsController,
  VariantModelsController,
} from './design-assets.controller';
import { DesignAssetsService } from './design-assets.service';
import { CatalogueAdminController } from './catalogue-admin.controller';
import { CatalogueBrowseService } from './catalogue-browse.service';
import { CatalogueReviewService } from './catalogue-review.service';
import { CatalogueSupplyController } from './catalogue-supply.controller';
import { CatalogueSupplyService } from './catalogue-supply.service';
import { CatalogueFinishesService } from './catalogue-finishes.service';
import { CatalogueImportService } from './catalogue-import.service';
import { CatalogueIngestController } from './catalogue-ingest.controller';
import { CatalogueIngestService } from './catalogue-ingest.service';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';

/**
 * The product catalogue (DS-032 schema, staff import and reads; DS-033 finishes; BF-092). The
 * plans module reads `CatalogueService.verifiedVariants` to check a saved plan's maker sizes
 * (DS-035 task 6); the AI module reads `CatalogueBrowseService` to match products to a room
 * redesign (EC-010); the supplier module (EC-017) reads `CatalogueIngestService` for supplier uploads
 * and keeps its own member, profile and enquiry tables. Scenario 2 W0.06 adds design assets and
 * the one rights view (`DesignAssetsService`), used by the supplier module for 3D uploads.
 */
@Module({
  imports: [FilesModule],
  controllers: [
    DesignAssetsAdminController,
    DesignAssetsController,
    VariantModelsController,
    CatalogueController,
    CatalogueAdminController,
    CatalogueSupplyController,
    CatalogueIngestController,
  ],
  providers: [
    CatalogueService,
    CatalogueImportService,
    CatalogueFinishesService,
    CatalogueSupplyService,
    CatalogueReviewService,
    CatalogueIngestService,
    CatalogueBrowseService,
    DesignAssetsService,
  ],
  exports: [CatalogueService, CatalogueBrowseService, CatalogueIngestService, DesignAssetsService],
})
export class CatalogueModule {}
