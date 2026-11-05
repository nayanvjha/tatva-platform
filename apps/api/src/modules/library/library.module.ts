import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { LibraryAdminController } from './library-admin.controller';
import { LibraryAssetsService } from './library-assets.service';
import { LibraryImportService } from './library-import.service';
import { LibraryReader } from './library-reader';
import { LibraryRecordsService } from './library-records.service';
import { LibraryService } from './library.service';

/**
 * The content library: sources, licences, assets and their thirteen statuses (D-TC-32, TC-3).
 * TC3.2 adds the records, the asset services and the transition graph; TC3.3 the member reader;
 * jobs, takedown hooks and console arrive in TC3.4 and TC3.5.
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
  ],
  // `LibraryReader` is how the Studio reads library designs (TC3.3); no other module reads the tables.
  exports: [LibraryService, LibraryRecordsService, LibraryAssetsService, LibraryReader],
})
export class LibraryModule {}
