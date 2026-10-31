import chalk from 'chalk';
import type { Page, Locator } from 'playwright';
import { BasePlatform } from './base.platform.js';
import { appConfig } from '../config/index.js';
import { geminiService } from '../ai/gemini.service.js';
import { jobDb } from '../db/database.js';
import type { JobDetails, JobPlatform } from '../types/index.js';

export class InstahyrePlatform extends BasePlatform {
  readonly platform: JobPlatform = 'instahyre';
  readonly platformName = 'Instahyre';
  readonly targetUrl = 'https://www.instahyre.com/candidate/opportunities/';

  /**
   * Check if candidate is logged in to Instahyre
   */
  async checkAuth(page: Page): Promise<boolean> {
    const currentUrl = page.url();

    // If redirected to login page or home landing
    if (currentUrl.includes('/login') || currentUrl.endsWith('instahyre.com/')) {
      const loginButton = await page.$('a[href*="/login"], button:has-text("Log in"), button:has-text("Login")');
      if (loginButton) return false;
    }

    // Check for candidate navigation elements
    const loggedInIndicators = [
      '#profile-dropdown',
      'a[href*="/candidate/profile"]',
      'a[href*="/candidate/opportunities"]',
      '.profile-pic',
      '.user-avatar',
      'button:has-text("Logout")',
      'a:has-text("Logout")',
    ];

    for (const selector of loggedInIndicators) {
      const element = await page.$(selector);
      if (element) return true;
    }

    return currentUrl.includes('/candidate/');
  }

  /**
   * Closes any open application or employer modal on Instahyre
   */
  private async closeOpenModal(page: Page): Promise<void> {
    const modal = page.locator('.application-modal-wrap, [ng-controller="employerProfileModalCtrl"], .modal.in, .modal-dialog').first();
    const isModalVisible = await modal.isVisible({ timeout: 1000 }).catch(() => false);

    if (isModalVisible) {
      const closeBtn = page.locator('.modal-header .close, button.close, [ng-click*="close"], [data-dismiss="modal"]').first();
      if (await closeBtn.isVisible({ timeout: 800 }).catch(() => false)) {
        await closeBtn.click({ force: true }).catch(() => {});
      } else {
        await page.keyboard.press('Escape');
      }
      await this.browser.humanDelay(600, 1000);
    }
  }

  /**
   * Extract job details resiliently using in-page evaluate
   */
  private async extractJobDetails(card: Locator, index: number): Promise<JobDetails | null> {
    try {
      const cardInfo = await card.evaluate((el) => {
        const htmlElement = el as HTMLElement;
        const rawText = (htmlElement.innerText || el.textContent || '').trim();
        const html = el.innerHTML || '';

        // Title
        const titleEl = el.querySelector(
          '.job-title, .position-name, .opportunity-title, [ng-bind*="title"], [ng-bind*="designation"], [ng-bind*="role"], [ng-bind*="position"], h1, h2, h3, h4, h5, strong, a[href*="/job-"]'
        );
        let title = titleEl?.textContent?.trim() || '';

        // Company
        const companyEl = el.querySelector(
          '.company-name, .employer-name, [ng-bind*="company"], [ng-bind*="employer"], .employer, strong.employer'
        );
        let company = companyEl?.textContent?.trim() || '';
        if (!company) {
          const img = el.querySelector('img[alt]');
          company = img?.getAttribute('alt')?.trim() || '';
        }

        // Location
        const locEl = el.querySelector(
          '.job-location, .location, [ng-bind*="location"], .opportunity-location'
        );
        let location = locEl?.textContent?.trim() || '';

        // Experience
        const expEl = el.querySelector(
          '.job-experience, .experience, [ng-bind*="experience"], .opportunity-experience'
        );
        let experience = expEl?.textContent?.trim() || '';

        // Job URL / ID
        const linkEl = el.querySelector('a[href*="/job-"]');
        const href = linkEl?.getAttribute('href') || '';

        return {
          rawText,
          title,
          company,
          location,
          experience,
          href,
          htmlSnippet: html.slice(0, 400),
        };
      });

      const lines = cardInfo.rawText.split('\n').map((l: string) => l.trim()).filter(Boolean);
      
      let title = cardInfo.title;
      let company = cardInfo.company;
      let location = cardInfo.location;
      let experience = cardInfo.experience;

      if (!company && lines.length > 0) company = lines[0];
      if (!title && lines.length > 1) title = lines[1];
      if (!title) title = `Software Engineer Opportunity #${index + 1}`;

      if (!experience) {
        const expMatch = cardInfo.rawText.match(/(\d+[-–]\d+\s*(?:yrs|years|yr|y)|\d+\+\s*(?:yrs|years|yr)|Fresher)/i);
        if (expMatch) experience = expMatch[1];
      }

      if (!location) {
        const locMatch = cardInfo.rawText.match(/(Bengaluru|Bangalore|Remote|Hyderabad|Pune|Delhi|Noida|Gurgaon|Gurugram|Mumbai|Chennai)/i);
        if (locMatch) location = locMatch[1];
        else location = 'India / Remote';
      }

      const jobUrl = cardInfo.href
        ? (cardInfo.href.startsWith('http') ? cardInfo.href : `https://www.instahyre.com${cardInfo.href}`)
        : `${this.targetUrl}#opp-${index + 1}`;

      const jobIdMatch = jobUrl.match(/job-([0-9a-zA-Z-]+)/) || jobUrl.match(/#opp-(\d+)/);
      const cleanCompanySlug = company.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 25);
      const jobId = jobIdMatch ? jobIdMatch[1] : `instahyre-${cleanCompanySlug}-${index + 1}`;

      return {
        platform: 'instahyre',
        jobId,
        title,
        company,
        location,
        jobUrl,
        description: cardInfo.rawText || `${title} at ${company}. Experience: ${experience}. Location: ${location}`,
        experienceRequired: experience || 'Not specified',
      };
    } catch (err: any) {
      console.error(chalk.yellow(`Could not parse card #${index + 1}:`), err.message);
      return null;
    }
  }

  /**
   * Main automation run
   */
  async run(options: { maxApplications?: number } = {}): Promise<void> {
    const page = await this.setup();
    const maxApplications = options.maxApplications || 10;
    let appliedCount = 0;

    console.log(chalk.bold.cyan('\n🔍 Scanning Instahyre Opportunities Feed...'));
    await this.browser.humanDelay(2000, 3000);

    // Make sure no leftover modal is blocking
    await this.closeOpenModal(page);

    const cardSelectors = [
      '#opportunities .opportunity-card',
      '.employer-row',
      '.opportunity-card',
      'div[ng-repeat*="opportunity"]',
      'div.job-item',
      '.job-card',
    ];

    let jobCards: Locator[] = [];
    for (const sel of cardSelectors) {
      const cards = page.locator(sel);
      const count = await cards.count().catch(() => 0);
      if (count > 0) {
        console.log(chalk.gray(`Found ${count} opportunity items matching selector "${sel}".`));
        for (let i = 0; i < count; i++) {
          jobCards.push(cards.nth(i));
        }
        break;
      }
    }

    if (jobCards.length === 0) {
      console.log(chalk.yellow('No active opportunity cards detected in feed. Your feed might be empty or loading dynamically.'));
      return;
    }

    console.log(chalk.bold(`Evaluating up to ${Math.min(jobCards.length, maxApplications)} opportunities...\n`));

    for (let i = 0; i < jobCards.length && appliedCount < maxApplications; i++) {
      if (this.isDailyQuotaReached()) break;

      // Close any previous modal before looking at next card
      await this.closeOpenModal(page);

      const card = jobCards[i];
      const job = await this.extractJobDetails(card, i);
      if (!job) continue;

      console.log(chalk.bold(`[${i + 1}/${jobCards.length}] ${chalk.cyan(job.title)} at ${chalk.bold(job.company)} (${job.location}, Exp: ${job.experienceRequired})`));

      // 1. Blacklist check
      if (jobDb.isCompanyBlacklisted(job.company)) {
        console.log(chalk.red(`   ✖ Skipped: "${job.company}" is in your blacklist.`));
        jobDb.recordApplication({
          platform: 'instahyre',
          jobId: job.jobId,
          jobTitle: job.title,
          company: job.company,
          jobUrl: job.jobUrl,
          matchScore: 0,
          status: 'skipped',
          notes: 'Company is blacklisted',
          appliedAt: new Date().toISOString(),
        });
        continue;
      }

      // 2. Duplicate check
      if (jobDb.hasAlreadyApplied('instahyre', job.jobId)) {
        console.log(chalk.gray(`   ↷ Skipped: Already applied or processed previously.`));
        continue;
      }

      // 3. Locate opportunity clickable element to view/apply
      const openModalTrigger = card.locator('a#employer-profile-opportunity, button, a.btn, a')
        .filter({ hasText: /apply|interested/i })
        .first();

      const canTrigger = await openModalTrigger.isVisible({ timeout: 1500 }).catch(() => false);
      if (!canTrigger) {
        // Fallback to clicking the card itself if no explicit button
        const cardClickable = card.locator('a#employer-profile-opportunity, a.text-link').first();
        if (!(await cardClickable.isVisible({ timeout: 1000 }).catch(() => false))) {
          console.log(chalk.yellow('   ⚠ Apply/View action not available for this card. Skipping.'));
          continue;
        }
      }

      // 4. Click to open modal
      console.log(chalk.cyan('   Opening opportunity modal...'));
      const triggerElement = (await openModalTrigger.isVisible({ timeout: 500 }).catch(() => false))
        ? openModalTrigger
        : card.locator('a#employer-profile-opportunity, a.text-link').first();

      await this.browser.humanClick(triggerElement);
      await this.browser.humanDelay(1500, 2500);

      // 5. Look for the modal that opened
      const modal = page.locator('.application-modal-wrap, [ng-controller="employerProfileModalCtrl"], .modal-dialog').first();
      const isModalOpened = await modal.isVisible({ timeout: 3000 }).catch(() => false);

      // Extract richer job details from modal if available
      if (isModalOpened) {
        const modalTitle = (await modal.locator('h1, h2, .job-title').first().textContent().catch(() => ''))?.trim();
        if (modalTitle) job.title = modalTitle;

        const modalDesc = (await modal.locator('.modal-body, .employer-notes, .application-modal-wrap').first().textContent().catch(() => ''))?.trim();
        if (modalDesc && modalDesc.length > job.description.length) {
          job.description = modalDesc;
        }
      }

      // 6. GenAI Relevancy Match Evaluation
      process.stdout.write(chalk.yellow('   🧠 Evaluating job match with Gemini... '));
      const match = await geminiService.evaluateJobMatch(job, appConfig.profile);
      console.log(chalk.bold(`${match.score}/100 [${match.recommendation.toUpperCase()}]`));
      console.log(chalk.gray(`   Summary: ${match.summary}`));

      if (match.score < (appConfig.profile.targetPreferences.minAcceptableScore || 70)) {
        console.log(chalk.yellow(`   ↷ Skipped: Score below threshold (${match.score} < ${appConfig.minMatchScore}).`));
        await this.closeOpenModal(page);

        jobDb.recordApplication({
          platform: 'instahyre',
          jobId: job.jobId,
          jobTitle: job.title,
          company: job.company,
          jobUrl: job.jobUrl,
          matchScore: match.score,
          status: 'skipped',
          notes: `Low AI match score: ${match.score}. ${match.summary}`,
          appliedAt: new Date().toISOString(),
        });
        continue;
      }

      // 7. Locate the Apply button inside the active modal
      const modalApplyBtn = modal.locator('button.btn-primary:has-text("Apply"), button:has-text("Apply")').first();
      const isModalApplyVisible = await modalApplyBtn.isVisible({ timeout: 2000 }).catch(() => false);

      if (isModalApplyVisible) {
        // 8. Handle optional recruiter note popup/modal
        const noteInput = page.locator('textarea[name="note"], textarea.note-text, textarea[ng-model*="note"], textarea[placeholder*="note"]').first();
        const hasNoteInput = await noteInput.isVisible({ timeout: 1500 }).catch(() => false);

        if (hasNoteInput) {
          console.log(chalk.yellow('   Generating personalized recruiter pitch note...'));
          const note = await geminiService.generateCoverNote(job, appConfig.profile);
          await this.browser.humanType(noteInput, note);
          await this.browser.humanDelay(800, 1500);
        }

        // 9. Screenshot before final submission
        const screenshotPath = await this.browser.captureScreenshot(page, `instahyre_${job.jobId}`);

        // 10. Submit or Dry-Run
        if (appConfig.dryRun) {
          console.log(chalk.bold.green(`   ✔ [DRY_RUN SUCCESS] Application prepared & verified for "${job.title}"!`));
          console.log(chalk.gray(`   Screenshot saved: ${screenshotPath}`));

          await this.closeOpenModal(page);

          jobDb.recordApplication({
            platform: 'instahyre',
            jobId: job.jobId,
            jobTitle: job.title,
            company: job.company,
            jobUrl: job.jobUrl,
            matchScore: match.score,
            status: 'dry_run',
            notes: `Dry run verified. ${match.summary}`,
            screenshotPath,
            appliedAt: new Date().toISOString(),
          });

          appliedCount++;
        } else {
          // Live Submission Mode
          await this.browser.humanClick(modalApplyBtn);
          await this.browser.humanDelay(2000, 4000);

          console.log(chalk.bold.green(`   🎉 [LIVE APPLIED] Successfully submitted application for "${job.title}"!`));
          await this.closeOpenModal(page);

          jobDb.recordApplication({
            platform: 'instahyre',
            jobId: job.jobId,
            jobTitle: job.title,
            company: job.company,
            jobUrl: job.jobUrl,
            matchScore: match.score,
            status: 'applied',
            notes: match.summary,
            screenshotPath,
            appliedAt: new Date().toISOString(),
          });

          appliedCount++;
        }
      } else {
        console.log(chalk.yellow('   ⚠ Apply button not found inside opportunity modal.'));
        await this.closeOpenModal(page);
      }

      await this.browser.humanDelay(3000, 5000);
    }

    console.log(chalk.bold.green(`\n✔ Finished Instahyre session: ${appliedCount} job(s) processed.`));
  }
}

export const instahyrePlatform = new InstahyrePlatform();
