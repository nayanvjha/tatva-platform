import { Module } from '@nestjs/common';
import { IdeasModule } from '../ideas/ideas.module';
import { DesignController } from './design.controller';
import { DesignService } from './design.service';

/**
 * AI design slice (26-AI-DESIGN-PLATFORM): room projects, versioned scene graphs, deterministic
 * validation and rule-based adaptation from an idea. Reads Ideas through IdeasService only.
 */
@Module({
  imports: [IdeasModule],
  controllers: [DesignController],
  providers: [DesignService],
})
export class DesignModule {}
