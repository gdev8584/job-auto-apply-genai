import chalk from 'chalk';
import type { Page } from 'playwright';
import { browserManager, BrowserManager } from '../browser/browser.manager.js';
import { appConfig } from '../config/index.js';
import { jobDb } from '../db/database.js';
import type { JobPlatform } from '../types/index.js';

export abstract class BasePlatform {
  abstract readonly platform: JobPlatform;
  abstract readonly platformName: string;
  abstract readonly targetUrl: string;

  protected browser: BrowserManager = browserManager;
  protected page: Page | null = null;

  /**
   * Check if current page session is logged in
   */
  abstract checkAuth(page: Page): Promise<boolean>;

  /**
   * Main automation runner for this platform
   */
  abstract run(options?: { maxApplications?: number }): Promise<void>;

  /**
   * Check if today's daily quota has been reached
   */
  protected isDailyQuotaReached(): boolean {
    const appliedToday = jobDb.getTodayApplicationCount();
    const remaining = appConfig.maxDailyApplications - appliedToday;

    if (remaining <= 0) {
      console.log(chalk.yellow(`⚠ Daily application quota reached (${appliedToday}/${appConfig.maxDailyApplications}). Stopping.`));
      return true;
    }
    return false;
  }

  /**
   * Shared setup: initialize browser and verify authentication
   */
  async setup(): Promise<Page> {
    this.page = await this.browser.newPage();
    console.log(chalk.cyan(`Navigating to ${this.platformName}: ${this.targetUrl}`));
    await this.page.goto(this.targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.browser.humanDelay(2000, 3500);

    // Verify session or pause for interactive login
    await this.browser.ensureInteractiveLogin(this.page, this.platformName, (p) => this.checkAuth(p));

    return this.page;
  }
}

