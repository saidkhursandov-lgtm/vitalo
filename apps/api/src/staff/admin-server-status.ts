import { Controller, Get, HttpCode, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { RequirePermission, StaffGuard } from './staff-auth';

export type CheckLevel = 'ok' | 'warn' | 'bad' | 'info';

export interface ServerCheck {
  level: CheckLevel;
  key: string;
  title: string;
  text: string;
}

export interface ServerStatus {
  /** false — there is no saved check on this machine (a laptop, or the server has not run one yet) */
  available: boolean;
  checked_at: string | null;
  /** the last check is older than STALE_HOURS: the hourly run has stopped */
  stale: boolean;
  overall: 'ok' | 'warn' | 'bad' | null;
  items: ServerCheck[];
  /** checks run on this machine (the production server); «Проверить сейчас» works only then */
  can_run: boolean;
}

export const STALE_HOURS = 3;
const DEFAULT_SCRIPT = '/opt/vitalo/app/scripts/server/monitor.sh';
const DEFAULT_STATUS = '/var/lib/vitalo/monitor/status.json';
const LEVELS: CheckLevel[] = ['ok', 'warn', 'bad', 'info'];

/** Parses status.json written by scripts/server/monitor.sh; anything unexpected → «нет данных». */
export function parseServerStatus(raw: string | null, now: Date, canRun: boolean): ServerStatus {
  const empty: ServerStatus = { available: false, checked_at: null, stale: false, overall: null, items: [], can_run: canRun };
  if (!raw) return empty;
  try {
    const j = JSON.parse(raw) as { checked_at?: unknown; overall?: unknown; items?: unknown };
    const at = typeof j.checked_at === 'string' ? new Date(j.checked_at) : null;
    if (!at || Number.isNaN(at.getTime()) || !Array.isArray(j.items)) return empty;
    const items = (j.items as Partial<ServerCheck>[])
      .filter((i) => i && LEVELS.includes(i.level as CheckLevel) && typeof i.text === 'string')
      .map((i) => ({ level: i.level as CheckLevel, key: String(i.key ?? ''), title: String(i.title ?? ''), text: String(i.text) }));
    const overall = items.some((i) => i.level === 'bad') ? 'bad' : items.some((i) => i.level === 'warn') ? 'warn' : 'ok';
    return { available: true, checked_at: at.toISOString(), stale: now.getTime() - at.getTime() > STALE_HOURS * 3600_000, overall, items, can_run: canRun };
  } catch {
    return empty;
  }
}

/**
 * 07.12.2026 «Настройки → Сервер»: disk, backups (server and Google Drive), HTTPS certificate, domain, services.
 * The checks themselves stay in scripts/server/monitor.sh (it also writes to the tech chat, only on problems and near
 * deadlines). The API runs it every hour on the production server and on «Проверить сейчас», and shows its last result.
 * Off where the script is missing or NODE_ENV is not production (the laptop): the page then says «нет данных».
 */
@Injectable()
export class ServerStatusService {
  private readonly logger = new Logger('ServerStatus');
  private running: Promise<void> | null = null;

  constructor(private readonly config: ConfigService) {}

  private get script() {
    return this.config.get<string>('SERVER_MONITOR_SCRIPT')?.trim() || DEFAULT_SCRIPT;
  }

  private get statusFile() {
    return this.config.get<string>('SERVER_STATUS_FILE')?.trim() || DEFAULT_STATUS;
  }

  canRun(): boolean {
    const on = this.config.get<string>('SERVER_MONITOR_ENABLED')?.trim();
    if (on === 'false') return false;
    if (on !== 'true' && process.env.NODE_ENV !== 'production') return false;
    return process.platform !== 'win32' && existsSync(this.script);
  }

  async status(now = new Date()): Promise<ServerStatus> {
    const raw = await readFile(this.statusFile, 'utf8').catch(() => null);
    return parseServerStatus(raw, now, this.canRun());
  }

  /** Runs the checks (one run at a time); never throws — the result is whatever the script saved. */
  run(): Promise<void> {
    if (!this.canRun()) return Promise.resolve();
    if (!this.running) {
      this.running = new Promise<void>((resolve) => {
        execFile('/bin/bash', [this.script], { timeout: 150_000, env: { ...process.env, STATE_DIR: this.statusFile.replace(/\/[^/]+$/, '') } }, (err, _out, stderr) => {
          if (err) this.logger.warn(`monitor.sh: ${String(stderr || err.message).slice(0, 300)}`);
          resolve();
        });
      }).finally(() => (this.running = null));
    }
    return this.running;
  }

  @Interval('server-monitor', 60 * 60_000)
  async hourly() {
    await this.run();
  }
}

@ApiTags('staff')
@ApiBearerAuth()
@UseGuards(StaffGuard)
@Controller('staff/server-status')
export class ServerStatusController {
  constructor(private readonly svc: ServerStatusService) {}

  @Get()
  @RequirePermission('settings.manage')
  get() {
    return this.svc.status();
  }

  @Post('run')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  async run() {
    await this.svc.run();
    return this.svc.status();
  }
}
