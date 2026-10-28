import { Inject, Injectable } from '@nestjs/common';
import type { MaintenanceSetting } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { writeSetting } from '../settings/settings-write';
import { SettingsService } from '../settings/settings.service';

/**
 * The maintenance switch on ADM-02 (C-5, MVP-D-106, D-P14-07): Super admin reads and writes the
 * `maintenance` key only. While it is on, MaintenanceGuard answers member routes with 503 and
 * Retry-After (A-23); staff routes keep working.
 */
@Injectable()
export class MaintenanceAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async get(): Promise<MaintenanceSetting> {
    // Read past the cache so the switch shows what is stored right now.
    this.settings.invalidate(SETTING.maintenance.key);
    return this.settings.get(SETTING.maintenance.key, SETTING.maintenance.schema);
  }

  async put(
    staff: StaffActor,
    body: MaintenanceSetting,
    reason: string,
  ): Promise<MaintenanceSetting> {
    const result = await this.db.db.transaction((tx) =>
      writeSetting(tx, {
        key: SETTING.maintenance.key,
        value: body,
        staffId: staff.staffId,
        reason,
      }),
    );
    // The body was already checked by the same schema, so a failure here is a missing seed row.
    if (!result.ok) throw new Error(result.message);
    // This process answers from the new value at once; other processes within 60 s.
    this.settings.invalidate(SETTING.maintenance.key);
    return result.after as MaintenanceSetting;
  }
}
