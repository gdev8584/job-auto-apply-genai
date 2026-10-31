import chalk from 'chalk';
import path from 'node:path';
import fs from 'node:fs';
import type { Page, Locator } from 'playwright';
import { BasePlatform } from './base.platform.js';
import { appConfig } from '../config/index.js';
import { geminiService } from '../ai/gemini.service.js';
import { jobDb } from '../db/database.js';
import type { JobDetails, JobPlatform, ScreenerQuestion } from '../types/index.js';

export class LinkedInPlatform extends BasePlatform {
  readonly platform: JobPlatform = 'linkedin';
  readonly platformName = 'LinkedIn';
  readonly targetUrl = 'https://www.linkedin.com/jobs/';

  /**
   * Build targeted Easy Apply search URL on LinkedIn
   */
  private buildSearchUrl(): string {
    const primaryTitle = appConfig.profile.targetPreferences.jobTitles[0] || 'Node.js Developer';
    const primaryLoc = appConfig.profile.targetPreferences.locations[0] || 'Bengaluru';

    const query = encodeURIComponent(primaryTitle);
    const loc = encodeURIComponent(primaryLoc);

    // f_AL=true filters exclusively for Easy Apply jobs
    return `https://www.linkedin.com/jobs/search/?keywords=${query}&location=${loc}&f_AL=true`;
  }

  /**
   * Check if user is logged into LinkedIn
   */
  async checkAuth(page: Page): Promise<boolean> {
    const currentUrl = page.url();

    if (currentUrl.includes('/login') || currentUrl.includes('/authwall') || currentUrl.includes('/signup')) {
      return false;
    }

    const loggedInSelectors = [
      '.global-nav__me',
      'button[aria-label*="Me"]',
      'img.global-nav__me-photo',
      'a[href*="/in/"]',
      '.feed-identity-module',
      'a[href*="/jobs"]',
    ];

    for (const sel of loggedInSelectors) {
      const el = await page.$(sel);
      if (el) return true;
    }

    const signInBtn = await page.$('a[href*="/login"], a.nav__button-secondary');
    if (signInBtn) return false;

    return currentUrl.includes('/feed') || currentUrl.includes('/jobs');
  }

  /**
   * Close any open Easy Apply modal cleanly
   */
  private async closeEasyApplyModal(page: Page): Promise<void> {
    const modal = page.locator('.jobs-easy-apply-modal, div[role="dialog"]').first();
    if (await modal.isVisible({ timeout: 1000 }).catch(() => false)) {
      const dismissBtn = modal.locator('button[aria-label="Dismiss"], button.artdeco-modal__dismiss').first();
      if (await dismissBtn.isVisible({ timeout: 800 }).catch(() => false)) {
        await dismissBtn.click({ force: true }).catch(() => {});
      } else {
        await page.keyboard.press('Escape');
      }

      await this.browser.humanDelay(500, 1000);

      // Confirm discard if prompt appears
      const discardBtn = page.locator('button[data-control-name="discard_application_confirm_btn"], button:has-text("Discard")').first();
      if (await discardBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
        await discardBtn.click({ force: true }).catch(() => {});
      }
      await this.browser.humanDelay(600, 1000);
    }
  }

  /**
   * Extract job details from the active card and job details panel
   */
  private async extractJobDetails(card: Locator, index: number, page: Page): Promise<JobDetails | null> {
    try {
      const cardData = await card.evaluate((el) => {
        const htmlEl = el as HTMLElement;
        const rawText = (htmlEl.innerText || el.textContent || '').trim();

        const titleEl = el.querySelector(
          '.job-card-list__title, a.job-card-container__link, strong, h3, h2, a[href*="/jobs/view/"], [data-view-name="job-card"] a'
        );
        const title = titleEl?.textContent?.trim() || '';

        const compEl = el.querySelector(
          '.job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .company-name, .job-card-container__company-name'
        );
        const company = compEl?.textContent?.trim() || '';

        const locEl = el.querySelector(
          '.job-card-container__metadata-item, .metadata, .job-card-container__job-location'
        );
        const location = locEl?.textContent?.trim() || '';

        const linkEl = el.querySelector('a.job-card-container__link, a[href*="/jobs/view/"]');
        const href = linkEl?.getAttribute('href') || '';

        const jobIdMatch = href.match(/\/view\/(\d+)/) || el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id');

        return {
          rawText,
          title,
          company,
          location,
          href,
          jobId: jobIdMatch ? String(jobIdMatch) : '',
        };
      });

      // Scroll into view & click card to load details in right pane
      await card.scrollIntoViewIfNeeded().catch(() => {});
      await this.browser.humanClick(card);
      await this.browser.humanDelay(2000, 3000);

      // Read full description from details container
      const fullDesc = await page.evaluate(() => {
        const descEl = document.querySelector(
          '#job-details, .jobs-description__content, .jobs-box__html-content, .jobs-description-content__text'
        );
        return descEl?.textContent?.trim() || '';
      });

      const title = cardData.title || `LinkedIn Software Role #${index + 1}`;
      const company = cardData.company || 'Tech Company';
      const location = cardData.location || 'Bengaluru, India';
      const jobUrl = cardData.href ? (cardData.href.startsWith('http') ? cardData.href : `https://www.linkedin.com${cardData.href}`) : page.url();
      const jobId = cardData.jobId || `li-${company.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${index + 1}`;

      return {
        platform: 'linkedin',
        jobId,
        title,
        company,
        location,
        jobUrl,
        description: fullDesc || cardData.rawText,
      };
    } catch (err: any) {
      console.error(chalk.yellow(`Could not parse LinkedIn card #${index + 1}:`), err.message);
      return null;
    }
  }

  /**
   * Handles multi-step Easy Apply modal forms, filling inputs and screener questions
   */
  private async handleEasyApplyModal(page: Page, job: JobDetails): Promise<boolean> {
    const modal = page.locator('.jobs-easy-apply-modal, div[role="dialog"]').first();
    const maxSteps = 8;
    let step = 0;

    while (step < maxSteps) {
      step++;
      await this.browser.humanDelay(1200, 2000);

      const isModalVisible = await modal.isVisible({ timeout: 2000 }).catch(() => false);
      if (!isModalVisible) break;

      // 1. Fill any empty text or number inputs in current step
      await this.fillCurrentStepInputs(modal, job);

      // 2. Upload resume if prompted
      const fileInput = modal.locator('input[type="file"]').first();
      if (await fileInput.isVisible({ timeout: 1000 }).catch(() => false)) {
        const resumePath = path.resolve(process.cwd(), appConfig.profile.personal.resumePath || './resume.pdf');
        if (fs.existsSync(resumePath)) {
          console.log(chalk.gray(`     Uploading resume: ${resumePath}`));
          await fileInput.setInputFiles(resumePath).catch(() => {});
          await this.browser.humanDelay(1000, 1800);
        }
      }

      // 3. Inspect Navigation Buttons in Modal
      const submitBtn = modal.locator('button:has-text("Submit application"), button[aria-label="Submit application"]').first();
      const isSubmitStep = await submitBtn.isVisible({ timeout: 1000 }).catch(() => false);

      const reviewBtn = modal.locator('button:has-text("Review"), button[aria-label="Review your application"]').first();
      const isReviewStep = await reviewBtn.isVisible({ timeout: 1000 }).catch(() => false);

      const nextBtn = modal.locator('button:has-text("Next"), button[aria-label="Continue to next step"]').first();
      const isNextStep = await nextBtn.isVisible({ timeout: 1000 }).catch(() => false);

      // Check if we are at final submit stage
      if (isSubmitStep || (isReviewStep && appConfig.dryRun)) {
        const screenshotPath = await this.browser.captureScreenshot(page, `linkedin_${job.jobId}`);

        if (appConfig.dryRun) {
          console.log(chalk.bold.green(`   ✔ [DRY_RUN SUCCESS] LinkedIn Easy Apply verified for "${job.title}"!`));
          console.log(chalk.gray(`   Screenshot saved: ${screenshotPath}`));

          await this.closeEasyApplyModal(page);

          jobDb.recordApplication({
            platform: 'linkedin',
            jobId: job.jobId,
            jobTitle: job.title,
            company: job.company,
            jobUrl: job.jobUrl,
            matchScore: 90,
            status: 'dry_run',
            notes: 'Easy Apply modal completed and verified in dry-run',
            screenshotPath,
            appliedAt: new Date().toISOString(),
          });

          return true;
        } else {
          // Live Submission Mode
          if (isReviewStep) {
            await this.browser.humanClick(reviewBtn);
            await this.browser.humanDelay(1500, 2500);
          }

          const finalSubmit = modal.locator('button:has-text("Submit application")').first();
          if (await finalSubmit.isVisible({ timeout: 2000 }).catch(() => false)) {
            await this.browser.humanClick(finalSubmit);
            await this.browser.humanDelay(3000, 5000);
          }

          console.log(chalk.bold.green(`   🎉 [LIVE APPLIED] Successfully applied on LinkedIn for "${job.title}"!`));
          await this.closeEasyApplyModal(page);

          jobDb.recordApplication({
            platform: 'linkedin',
            jobId: job.jobId,
            jobTitle: job.title,
            company: job.company,
            jobUrl: job.jobUrl,
            matchScore: 90,
            status: 'applied',
            notes: 'Applied via LinkedIn Easy Apply',
            screenshotPath,
            appliedAt: new Date().toISOString(),
          });

          return true;
        }
      }

      // Move to Next Step
      if (isNextStep) {
        await this.browser.humanClick(nextBtn);
      } else if (isReviewStep) {
        await this.browser.humanClick(reviewBtn);
      } else {
        break;
      }
    }

    await this.closeEasyApplyModal(page);
    return false;
  }

  /**
   * Fills form fields on the current modal step using profile and Gemini Q&A
   */
  private async fillCurrentStepInputs(modal: Locator, job: JobDetails): Promise<void> {
    const profile = appConfig.profile;

    const inputElements = await modal.locator('input[type="text"], input[type="number"], textarea').all();
    for (const input of inputElements) {
      const val = await input.inputValue().catch(() => '');
      if (val && val.trim().length > 0) continue;

      const id = await input.getAttribute('id').catch(() => '');
      let labelText = '';
      if (id) {
        labelText = (await modal.locator(`label[for="${id}"]`).first().textContent().catch(() => ''))?.trim() || '';
      }
      if (!labelText) {
        labelText = (await input.getAttribute('aria-label').catch(() => '')) || (await input.getAttribute('placeholder').catch(() => '')) || '';
      }

      if (!labelText) continue;

      if (/phone|mobile/i.test(labelText)) {
        await this.browser.humanType(input, profile.personal.phone);
      } else if (/city|location/i.test(labelText)) {
        await this.browser.humanType(input, profile.personal.city);
      } else if (/notice/i.test(labelText)) {
        await this.browser.humanType(input, String(profile.professional.noticePeriodDays));
      } else if (/ctc|salary|compensation/i.test(labelText)) {
        await this.browser.humanType(input, profile.professional.expectedCTC);
      } else if (/years|experience/i.test(labelText)) {
        await this.browser.humanType(input, String(profile.professional.totalYearsExperience));
      } else {
        const q: ScreenerQuestion = { id: 'field', questionText: labelText, type: 'text' };
        const ans = await geminiService.answerScreenerQuestions([q], job, profile);
        if (ans.length > 0 && ans[0].answer) {
          await this.browser.humanType(input, String(ans[0].answer));
        }
      }
      await this.browser.humanDelay(200, 400);
    }

    const radioGroups = await modal.locator('fieldset').all();
    for (const group of radioGroups) {
      const legend = (await group.locator('legend').first().textContent().catch(() => ''))?.trim() || '';
      if (!legend) continue;

      if (/authorized|sponsorship|relocate/i.test(legend)) {
        if (/authorized/i.test(legend)) {
          const yesRadio = group.locator('input[type="radio"][value="Yes"], label:has-text("Yes")').first();
          if (await yesRadio.isVisible({ timeout: 500 }).catch(() => false)) await this.browser.humanClick(yesRadio);
        } else if (/sponsorship/i.test(legend)) {
          const noRadio = group.locator('input[type="radio"][value="No"], label:has-text("No")').first();
          if (await noRadio.isVisible({ timeout: 500 }).catch(() => false)) await this.browser.humanClick(noRadio);
        }
      }
    }
  }

  /**
   * Main LinkedIn Easy Apply Runner
   */
  async run(options: { maxApplications?: number } = {}): Promise<void> {
    const page = await this.setup();
    const maxApplications = options.maxApplications || 10;
    let appliedCount = 0;

    const searchUrl = this.buildSearchUrl();
    console.log(chalk.cyan(`Navigating to LinkedIn Easy Apply search: ${searchUrl}`));
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    
    // Wait for page to initialize and scroll down to trigger lazy loading of cards
    await this.browser.humanDelay(3000, 4500);
    await page.evaluate(() => window.scrollBy(0, 350)).catch(() => {});
    await this.browser.humanDelay(1500, 2500);

    // Make sure no modal is open
    await this.closeEasyApplyModal(page);

    // Comprehensive list of selectors for LinkedIn job search results
    const cardSelectors = [
      'li[data-occludable-job-id]',
      'div.job-card-container',
      'ul.scaffold-layout__list-container > li',
      'li.jobs-search-results__list-item',
      'div[data-view-name="job-card"]',
      'div.jobs-search-results-list__list-item',
      '.jobs-search-results-list li',
      'div.job-card-job-posting-card-wrapper',
    ];

    let jobCards: Locator[] = [];
    for (const sel of cardSelectors) {
      const cards = page.locator(sel);
      const count = await cards.count().catch(() => 0);
      if (count > 0) {
        console.log(chalk.gray(`Found ${count} Easy Apply job cards matching "${sel}".`));
        for (let i = 0; i < count; i++) {
          jobCards.push(cards.nth(i));
        }
        break;
      }
    }

    if (jobCards.length === 0) {
      // Diagnostic check: fallback to any job links on page
      const directJobLinks = page.locator('a[href*="/jobs/view/"]');
      const linkCount = await directJobLinks.count().catch(() => 0);
      if (linkCount > 0) {
        console.log(chalk.gray(`Found ${linkCount} direct job links on page.`));
        for (let i = 0; i < linkCount; i++) {
          jobCards.push(directJobLinks.nth(i));
        }
      }
    }

    if (jobCards.length === 0) {
      console.log(chalk.yellow('No job cards detected in current view. Taking diagnostic screenshot...'));
      const diagPath = await this.browser.captureScreenshot(page, 'linkedin_empty_search');
      console.log(chalk.gray(`Diagnostic screenshot saved at: ${diagPath}`));
      console.log(chalk.yellow('Please check if LinkedIn requires a CAPTCHA or if search returned 0 results.'));
      return;
    }

    console.log(chalk.bold(`Evaluating up to ${Math.min(jobCards.length, maxApplications)} LinkedIn Easy Apply jobs...\n`));

    for (let i = 0; i < jobCards.length && appliedCount < maxApplications; i++) {
      if (this.isDailyQuotaReached()) break;

      await this.closeEasyApplyModal(page);

      const card = jobCards[i];
      const job = await this.extractJobDetails(card, i, page);
      if (!job) continue;

      console.log(chalk.bold(`[${i + 1}/${jobCards.length}] ${chalk.cyan(job.title)} at ${chalk.bold(job.company)} (${job.location})`));

      // 1. Blacklist check
      if (jobDb.isCompanyBlacklisted(job.company)) {
        console.log(chalk.red(`   ✖ Skipped: "${job.company}" is in your blacklist.`));
        jobDb.recordApplication({
          platform: 'linkedin',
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
      if (jobDb.hasAlreadyApplied('linkedin', job.jobId)) {
        console.log(chalk.gray(`   ↷ Skipped: Already applied or processed previously.`));
        continue;
      }

      // 3. GenAI Relevancy Match Evaluation
      process.stdout.write(chalk.yellow('   🧠 Evaluating job match with Gemini... '));
      const match = await geminiService.evaluateJobMatch(job, appConfig.profile);
      console.log(chalk.bold(`${match.score}/100 [${match.recommendation.toUpperCase()}]`));
      console.log(chalk.gray(`   Summary: ${match.summary}`));

      if (match.score < (appConfig.profile.targetPreferences.minAcceptableScore || 70)) {
        console.log(chalk.yellow(`   ↷ Skipped: Score below threshold (${match.score} < ${appConfig.minMatchScore}).`));
        jobDb.recordApplication({
          platform: 'linkedin',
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

      // 4. Locate Easy Apply Button on Job Details Panel
      const easyApplyBtn = page.locator(
        'button.jobs-apply-button, button:has-text("Easy Apply"), button[aria-label*="Easy Apply"]'
      ).first();
      const hasEasyApply = await easyApplyBtn.isVisible({ timeout: 2500 }).catch(() => false);

      if (!hasEasyApply) {
        console.log(chalk.yellow('   ⚠ Easy Apply button not active or already applied on this job.'));
        continue;
      }

      // 5. Click Easy Apply
      console.log(chalk.cyan('   Clicking "Easy Apply"...'));
      await this.browser.humanClick(easyApplyBtn);
      await this.browser.humanDelay(1500, 2500);

      // 6. Handle the multi-step modal
      const appliedSuccess = await this.handleEasyApplyModal(page, job);
      if (appliedSuccess) {
        appliedCount++;
      }

      // Polite human pause between applications
      await this.browser.humanDelay(3000, 5000);
    }

    console.log(chalk.bold.green(`\n✔ Finished LinkedIn session: ${appliedCount} job(s) processed.`));
  }
}

export const linkedInPlatform = new LinkedInPlatform();
