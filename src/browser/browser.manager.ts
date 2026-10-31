import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import chalk from 'chalk';
import { chromium, type BrowserContext, type Page, type Locator } from 'playwright';
import { appConfig } from '../config/index.js';

export class BrowserManager {
  private context: BrowserContext | null = null;
  private screenshotsDir = path.resolve(process.cwd(), 'screenshots');

  constructor() {
    if (!fs.existsSync(this.screenshotsDir)) {
      fs.mkdirSync(this.screenshotsDir, { recursive: true });
    }
  }

  /**
   * Launch or return persistent browser context with anti-detection flags
   */
  async getContext(): Promise<BrowserContext> {
    if (this.context) {
      return this.context;
    }

    const userDataDir = appConfig.userDataDir;
    if (!fs.existsSync(userDataDir)) {
      fs.mkdirSync(userDataDir, { recursive: true });
    }

    console.log(chalk.gray(`Launching browser session using: ${userDataDir}`));

    this.context = await chromium.launchPersistentContext(userDataDir, {
      headless: appConfig.headless,
      viewport: { width: 1366, height: 768 },
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      args: [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-infobars',
        '--window-position=0,0',
        '--ignore-certificate-errors',
      ],
      slowMo: 40,
    });

    return this.context;
  }

  /**
   * Opens a new page with stealth enhancements
   */
  async newPage(): Promise<Page> {
    const context = await this.getContext();
    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();

    // Mask webdriver property
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', {
        get: () => undefined,
      });
    });

    return page;
  }

  /**
   * Human-like randomized delay
   */
  async humanDelay(minMs: number = 1000, maxMs: number = 2500): Promise<void> {
    const delay = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  /**
   * Human-like typing with variable delays between keystrokes
   */
  async humanType(locator: Locator, text: string): Promise<void> {
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await locator.click({ timeout: 3000 }).catch(async () => {
      await locator.click({ force: true, timeout: 3000 });
    });
    await this.humanDelay(200, 400);

    for (const char of text) {
      await locator.pressSequentially(char, { delay: Math.floor(Math.random() * 50) + 25 });
    }
  }

  /**
   * Resilient Human-like click with automatic fallback if overlays intercept
   */
  async humanClick(locator: Locator): Promise<void> {
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await this.humanDelay(200, 400);

    try {
      // First try normal hover & click
      await locator.hover({ timeout: 2000 });
      await this.humanDelay(150, 300);
      await locator.click({ timeout: 3000 });
    } catch {
      // If pointer events intercepted or element moved slightly, use force click
      try {
        await locator.click({ force: true, timeout: 3000 });
      } catch {
        // Last fallback: dispatch DOM click event directly
        await locator.dispatchEvent('click');
      }
    }
  }

  /**
   * Takes a timestamped screenshot for audit & application proof
   */
  async captureScreenshot(page: Page, prefix: string): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safePrefix}_${timestamp}.png`;
    const filepath = path.join(this.screenshotsDir, filename);

    await page.screenshot({ path: filepath, fullPage: false });
    return filepath;
  }

  /**
   * Handles first-time login: If user is not authenticated, pauses and allows interactive login
   */
  async ensureInteractiveLogin(
    page: Page,
    platformName: string,
    loginCheckFn: (page: Page) => Promise<boolean>
  ): Promise<void> {
    const isLoggedIn = await loginCheckFn(page);
    if (isLoggedIn) {
      console.log(chalk.green(`✔ Logged in to ${platformName} (session restored).`));
      return;
    }

    console.log('\n' + chalk.bold.yellow('====================================================='));
    console.log(chalk.bold.yellow(` 🔑 ACTION REQUIRED: LOG IN TO ${platformName.toUpperCase()}`));
    console.log(chalk.yellow('====================================================='));
    console.log(chalk.cyan(`Please complete login in the opened browser window.`));
    console.log(chalk.gray(`Your session will be saved in ${appConfig.userDataDir} so you won't need to log in again.`));
    console.log(chalk.bold.yellow('👉 Once logged in, switch back here and press ENTER to continue...'));

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await rl.question('');
    rl.close();

    // Verify again
    const postLoginCheck = await loginCheckFn(page);
    if (!postLoginCheck) {
      throw new Error(`Login verification failed for ${platformName}. Please ensure you are logged in.`);
    }

    console.log(chalk.green(`✔ Login verified successfully for ${platformName}!`));
  }

  /**
   * Close context cleanly
   */
  async close(): Promise<void> {
    if (this.context) {
      await this.context.close();
      this.context = null;
    }
  }
}

export const browserManager = new BrowserManager();
