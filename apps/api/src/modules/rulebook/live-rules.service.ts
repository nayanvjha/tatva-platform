import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { DesignRuleValue, DesignRulesResponse, DesignSceneAny } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  DEFAULT_RULES,
  type RuleSet,
  ruleSetFromValues,
  ruleSetVersion,
  ruleValuesOf,
  rulesForScene,
} from '@tatva/design';
import { DB } from '../../infra/infra.module';

/** How often the API re-reads the active rules (and after every staff activation or retire). */
export const LIVE_RULES_REFRESH_MS = 60 * 60 * 1000;

/** Reads the active constraint values; the SQL version is below, tests pass a fake. */
export type ActiveRuleLoader = () => Promise<Partial<DesignRuleValue>[]>;

/** The active `constraint` rows of `ai_rules` as validator values (unknown shapes are dropped later). */
export function sqlActiveRuleLoader(db: DbHandle): ActiveRuleLoader {
  return async () => {
    const rows = await db.sql<{ id: string; value: Record<string, unknown>; source: string }[]>`
      SELECT id, value, source FROM ai_rules WHERE kind = 'constraint' AND status = 'active'`;
    return rows.map((r) => {
      const v = (typeof r.value === 'string' ? JSON.parse(r.value) : r.value) as Record<
        string,
        unknown
      >;
      return {
        id: r.id,
        value_mm: v.value_mm as number,
        ...(v.preferred_mm !== undefined ? { preferred_mm: v.preferred_mm as number } : {}),
        source: r.source,
      };
    });
  };
}

/**
 * AI3-03: the one rule set the API's design validator uses. Loaded from the active constraint rows
 * at start, every hour, and after a staff activation or retire. When the table is empty or cannot
 * be read, the compiled `DEFAULT_RULES` apply (a failed refresh keeps the last good set). A row the
 * validator does not know, or with a bad number, leaves that rule at its compiled value.
 */
@Injectable()
export class LiveRulesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(LiveRulesService.name);
  private readonly load: ActiveRuleLoader;
  private rules: RuleSet = DEFAULT_RULES;
  private version = ruleSetVersion(DEFAULT_RULES);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(@Inject(DB) db: DbHandle) {
    this.load = sqlActiveRuleLoader(db);
  }

  /** For tests: a service over any loader, with no timer. */
  static withLoader(load: ActiveRuleLoader): LiveRulesService {
    const s = Object.create(LiveRulesService.prototype) as LiveRulesService;
    Object.assign(s, {
      log: new Logger(LiveRulesService.name),
      load,
      rules: DEFAULT_RULES,
      version: ruleSetVersion(DEFAULT_RULES),
      timer: null,
    });
    return s;
  }

  async onModuleInit(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), LIVE_RULES_REFRESH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Re-reads the active rows. Never throws: on an error the current set stays. */
  async refresh(): Promise<void> {
    try {
      const values = await this.load();
      const next = ruleSetFromValues(values, DEFAULT_RULES);
      this.rules = next;
      this.version = ruleSetVersion(next);
    } catch (err) {
      this.log.warn(`rulebook read failed, keeping ${this.version}: ${(err as Error).message}`);
    }
  }

  /** The active rule set before any scene override. */
  base(): RuleSet {
    return this.rules;
  }

  /** The rule set for one scene: the active set with the scene's own allowed overrides. */
  forScene(scene: DesignSceneAny): RuleSet {
    return rulesForScene(scene, this.rules);
  }

  /** `GET /design/rules`. */
  response(): DesignRulesResponse {
    return { version: this.version, rules: ruleValuesOf(this.rules) };
  }
}
