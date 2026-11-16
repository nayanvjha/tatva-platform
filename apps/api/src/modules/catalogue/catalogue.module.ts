import { Module } from '@nestjs/common';
import { CatalogueAdminController } from './catalogue-admin.controller';
import { CatalogueFinishesService } from './catalogue-finishes.service';
import { CatalogueImportService } from './catalogue-import.service';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';

/**
 * The product catalogue (DS-032 schema, staff import and reads; DS-033 finishes; BF-092). The
 * plans module reads `CatalogueService.verifiedVariants` to check a saved plan's maker sizes
 * (DS-035 task 6); no other module queries the catalogue tables.
 */
@Module({
  controllers: [CatalogueController, CatalogueAdminController],
  providers: [CatalogueService, CatalogueImportService, CatalogueFinishesService],
  exports: [CatalogueService],
})
export class CatalogueModule {}
