import { Inject, Injectable } from '@nestjs/common';
import type { SpatialCalibrationSetting } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { writeSetting } from '../settings/settings-write';
import { SettingsService } from '../settings/settings.service';

/**
 * SI-008 (D-SI-16): the Spatial Intelligence calibration record on the console. Super admin reads
 * and writes the `spatial.calibration` key only: whether architects have rated a spread of plans
 * (`calibrated`), how many, their agreement, and the founder's sign-off (`founderApproved`). The
 * "professional assessment" wording appears only when both `calibrated` and `founderApproved` are
 * true (`calibrationAllowsAssessment`); recording that is a founder decision, not an engineering one.
 */
@Injectable()
export class SpatialCalibrationAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async get(): Promise<SpatialCalibrationSetting> {
    // Read past the cache so the console shows what is stored right now.
    this.settings.invalidate(SETTING.spatialCalibration.key);
    return this.settings.get(SETTING.spatialCalibration.key, SETTING.spatialCalibration.schema);
  }

  async put(
    staff: StaffActor,
    body: SpatialCalibrationSetting,
    reason: string,
  ): Promise<SpatialCalibrationSetting> {
    const result = await this.db.db.transaction((tx) =>
      writeSetting(tx, {
        key: SETTING.spatialCalibration.key,
        value: body,
        staffId: staff.staffId,
        reason,
      }),
    );
    // The body was already checked by the same schema, so a failure here is a missing seed row.
    if (!result.ok) throw new Error(result.message);
    this.settings.invalidate(SETTING.spatialCalibration.key);
    return result.after as SpatialCalibrationSetting;
  }
}
