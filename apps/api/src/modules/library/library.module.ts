import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { LibraryAdminController } from './library-admin.controller';
import { LibraryAssetsService } from './library-assets.service';
import { LibraryImportService } from './library-import.service';
import { LibraryOpsService } from './library-ops.service';
import { LibraryReader } from './library-reader';
import { LibraryRecordsService } from './library-records.service';
import { LibraryService } from './library.service';

/**
 * The content library: sources, licences, assets and their thirteen statuses (D-TC-32, TC-3).
 * TC3.2 adds the records, the asset services and the transition graph; TC3.3 the member reader;
 * TC3.4 the import route; TC3.5 bulk moves, duplicates and the takedown hooks.
 */
@Module({
  imports: [FilesModule],
  controllers: [LibraryAdminController],
  providers: [
    LibraryService,
    LibraryRecordsService,
    LibraryAssetsService,
    LibraryReader,
    LibraryImportService,
    LibraryOpsService,
  ],
  // `LibraryReader` is how the Studio reads library designs (TC3.3); no other module reads the tables.
  // `LibraryOpsService` carries the removal-request hooks the content operations call (TC3.5).
  exports: [
    LibraryService,
    LibraryRecordsService,
    LibraryAssetsService,
    LibraryReader,
    LibraryOpsService,
  ],
})
export class LibraryModule {}
