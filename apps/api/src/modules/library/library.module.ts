import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { LibraryAdminController } from './library-admin.controller';
import { LibraryAssetsService } from './library-assets.service';
import { LibraryRecordsService } from './library-records.service';
import { LibraryService } from './library.service';

/**
 * The content library: sources, licences, assets and their thirteen statuses (D-TC-32, TC-3).
 * TC3.2 adds the records, the asset services and the transition graph; the reader routes, jobs,
 * takedown hooks and console arrive in TC3.3 to TC3.5.
 */
@Module({
  imports: [FilesModule],
  controllers: [LibraryAdminController],
  providers: [LibraryService, LibraryRecordsService, LibraryAssetsService],
  exports: [LibraryService, LibraryRecordsService, LibraryAssetsService],
})
export class LibraryModule {}
