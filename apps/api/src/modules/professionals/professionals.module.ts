import { Module } from '@nestjs/common';
import { PortfolioViews } from '../portfolio/portfolio-views';
import { TaxonomyModule } from '../taxonomy/taxonomy.module';
import { ProfessionalsController } from './professionals.controller';
import { ProfessionalsService } from './professionals.service';
import { RequirementsController } from './requirements.controller';

@Module({
  imports: [TaxonomyModule],
  controllers: [ProfessionalsController, RequirementsController],
  // PortfolioViews is the portfolio read model; provided here so GET /professionals/me can list
  // projects and the portfolio module can import this one without a cycle.
  providers: [ProfessionalsService, PortfolioViews],
  exports: [ProfessionalsService, PortfolioViews],
})
export class ProfessionalsModule {}
