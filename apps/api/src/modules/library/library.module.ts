import { Module } from '@nestjs/common';
import { LibraryAdminController } from './library-admin.controller';
import { LibraryService } from './library.service';

/**
 * The content library: sources, licences, assets and their thirteen statuses (D-TC-32; Phase 3).
 * Phase 1 holds the staff status route only.
 */
@Module({
  controllers: [LibraryAdminController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
