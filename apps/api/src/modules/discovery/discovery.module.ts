import { Module } from '@nestjs/common';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import {
  HomeController,
  PublicImagesController,
  PublicProjectsController,
} from './public-reads.controller';
import { PublicService } from './public.service';

/** P8 Discovery (08 §2.5): list and search (3.2); profile, project, home and public images (3.3). */
@Module({
  controllers: [
    DiscoveryController,
    PublicProjectsController,
    HomeController,
    PublicImagesController,
  ],
  providers: [DiscoveryService, PublicService],
  exports: [DiscoveryService, PublicService],
})
export class DiscoveryModule {}
