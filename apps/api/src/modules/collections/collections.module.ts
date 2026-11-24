import { Module } from '@nestjs/common';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';

/** G-05: collections and the browse taxonomy, public reads (07_COLLECTIONS.md). */
@Module({ controllers: [CollectionsController], providers: [CollectionsService] })
export class CollectionsModule {}
