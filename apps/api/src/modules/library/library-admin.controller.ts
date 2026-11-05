import { Controller, Get } from '@nestjs/common';
import type { LibraryStatus } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { LibraryService } from './library.service';

/** Every staff role reads, as the Studio curation reads (TC2.4). */
const ALL = ['ops', 'support', 'super_admin'] as const;

/** The content library in the admin realm (community Phase 1 skeleton, D-TC-31). */
@Controller('admin/studio/library')
export class LibraryAdminController {
  constructor(private readonly library: LibraryService) {}

  @Get('status')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  status(): Promise<LibraryStatus> {
    return this.library.status();
  }
}
