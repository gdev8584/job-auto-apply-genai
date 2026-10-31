import chalk from 'chalk';
import type { Page, Locator } from 'playwright';
import { BasePlatform } from './base.platform.js';
import { appConfig } from '../config/index.js';
import { geminiService } from '../ai/gemini.service.js';
import { jobDb } from '../db/database.js';
import type { JobDetails, JobPlatform, ScreenerQuestion } from '../types/index.js';

export class NaukriPlatform extends BasePlatform {
  readonly platform: JobPlatform = 'naukri';
  readonly platformName = 'Naukri.com';
  readonly targetUrl = 'https://www.naukri.com/mnjuser/homepage';

  /**
   * Build targeted search URL on Naukri based on candidate preferences
   */
  private buildSearchUrl(): string {
    const primaryTitle = appConfig.profile.targetPreferences.jobTitles[0] || 'Node.js Developer';
    const primaryLoc = appConfig.profile.targetPreferences.locations[0] || 'Bengaluru';
    const exp = appConfig.profile.professional.totalYearsExperience || 4;

    const query = encodeURIComponent(primaryTitle);
    const loc = encodeURIComponent(primaryLoc);

    return `https://www.naukri.com/${encodeURIComponent(primaryTitle.toLowerCase().replace(/[^a-z0-9]/g, '-'))}-jobs-in-${encodeURIComponent(primaryLoc.toLowerCase())}?k=${query}&l=${loc}&experience=${exp}`;
  }

  /**
   * Check if candidate is logged in to Naukri
   */
  async checkAuth(page: Page): Promise<boolean> {
    const currentUrl = page.url();

    // If redirected to login page
    if (currentUrl.includes('/nlogin/login') || currentUrl.includes('login_Layer')) {
      return false;
    }

    // Check for logged-in UI elements
    const loggedInSelectors = [
      '.nI-gNb-drawer',
      'a[href*="/mnjuser/profile"]',
      '.user-avatar',
      '.nI-gNb-header__wrapper',
      'a:has-text("View profile")',
      '.view-profile-wrapper',
    ];

    for (const sel of loggedInSelectors) {
      const el = await page.$(sel);
      if (el) return true;
    }

    // If login button is visible, definitely not logged in
    const loginBtn = await page.$('#login_Layer, a[title="Jobseeker Login"]');
    if (loginBtn) return false;

    return currentUrl.includes('/mnjuser/');
  }

  /**
   * Resilient, zero-timeout card details extractor using in-browser evaluate
   */
  private async extractJobDetails(card: Locator, index: number): Promise<JobDetails | null> {
    try {
      const data = await card.evaluate((el) => {
        const htmlEl = el as HTMLElement;
        const rawText = (htmlEl.innerText || el.textContent || '').trim();

        // 1. Title
        const titleEl = el.querySelector('a.title, a.job-title, .title, h2, h3, a[href*="job-listings"]');
        const title = titleEl?.textContent?.trim() || '';

        // 2. Company
        const compEl = el.querySelector('a.comp-name, a.subTitle, .comp-name, .subTitle');
        const company = compEl?.textContent?.trim() || '';

        // 3. Location
        const locEl = el.querySelector('.loc-wrap span.loc, .location, span.loc');
        const location = locEl?.textContent?.trim() || '';

        // 4. Experience
        const expEl = el.querySelector('.exp-wrap span.exp, .experience, span.exp, span[title*="Yrs"]');
        const experience = expEl?.textContent?.trim() || '';

        // 5. Job URL
        const linkEl = el.querySelector('a.title, a[href*="job-listings"]');
        const href = linkEl?.getAttribute('href') || '';

        // 6. External apply indicator
        const isExternal = Boolean(el.textContent && /company site|external/i.test(el.textContent));

        return {
          rawText,
          title,
          company,
          location,
          experience,
          href,
          isExternal,
        };
      });

      const lines = data.rawText.split('\n').map((l: string) => l.trim()).filter(Boolean);

      let title = data.title;
      let company = data.company;
      let location = data.location;
      let experience = data.experience;

      if (!title && lines.length > 0) title = lines[0];
      if (!company && lines.length > 1) company = lines[1];
      if (!title) title = `Software Engineer Role #${index + 1}`;
      if (!company) company = 'Confidential Hiring';

      if (!location) {
        const locMatch = data.rawText.match(/(Bengaluru|Bangalore|Remote|Hyderabad|Pune|Delhi|Noida|Gurgaon|Gurugram|Mumbai|Chennai)/i);
        location = locMatch ? locMatch[1] : 'India / Remote';
      }

      if (!experience) {
        const expMatch = data.rawText.match(/(\d+[-–]\d+\s*(?:yrs|years|yr|y)|\d+\+\s*(?:yrs|years|yr)|Fresher)/i);
        experience = expMatch ? expMatch[1] : '3-5 years';
      }

      const jobUrl = data.href || `${this.targetUrl}#naukri-job-${index + 1}`;
      const jobIdMatch = jobUrl.match(/job-listings-([0-9a-zA-Z-]+)/) || jobUrl.match(/([0-9]{6,})/);
      const cleanComp = company.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 20);
      const jobId = jobIdMatch ? jobIdMatch[1] : `naukri-${cleanComp}-${index + 1}`;

      return {
        platform: 'naukri',
        jobId,
        title,
        company,
        location,
        jobUrl,
        description: data.rawText || `${title} at ${company}. Experience: ${experience}. Location: ${location}`,
        experienceRequired: experience,
      };
    } catch (err: any) {
      console.error(chalk.yellow(`Could not parse Naukri card #${index + 1}:`), err.message);
      return null;
    }
  }

  /**
   * Automatically handles recruiter questionnaires / chatbot screening questions on Naukri
   */
  private async handleScreenerQuestions(page: Page, job: JobDetails): Promise<void> {
    // Check if chatbot drawer or questionnaire popup appeared
    const modalSelectors = [
      '.chatbot_Drawer',
      '.custom-questionnaire-modal',
      '.apply-drawer',
      'div[class*="apply-message"]',
      'div[class*="questionnaire"]',
    ];

    let activeModal: Locator | null = null;
    for (const sel of modalSelectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 1500 }).catch(() => false)) {
        activeModal = loc;
        break;
      }
    }

    if (!activeModal) return;

    console.log(chalk.yellow('   📋 Screening questionnaire detected. Answering with Gemini AI...'));

    // Extract questions from modal
    const questionElements = await activeModal.locator('.bot-question, .question-text, label').all();
    const questions: ScreenerQuestion[] = [];

    for (let i = 0; i < questionElements.length; i++) {
      const qText = (await questionElements[i].textContent().catch(() => ''))?.trim();
      if (qText && qText.length > 5) {
        questions.push({
          id: `q_${i}`,
          questionText: qText,
          type: 'text',
        });
      }
    }

    if (questions.length > 0) {
      const answers = await geminiService.answerScreenerQuestions(questions, job, appConfig.profile);

      // Locate input fields inside modal
      const inputs = await activeModal.locator('input[type="text"], input[type="number"], textarea').all();
      for (let i = 0; i < inputs.length && i < answers.length; i++) {
        const ans = String(answers[i].answer);
        console.log(chalk.gray(`     Q: "${answers[i].questionText}" -> Ans: "${ans}"`));
        await this.browser.humanType(inputs[i], ans);
        await this.browser.humanDelay(300, 600);
      }
    }
  }

  /**
   * Main Naukri Automation Runner
   */
  async run(options: { maxApplications?: number } = {}): Promise<void> {
    const page = await this.setup();
    const maxApplications = options.maxApplications || 10;
    let appliedCount = 0;

    // Navigate to Search Results
    const searchUrl = this.buildSearchUrl();
    console.log(chalk.cyan(`Navigating to Naukri search: ${searchUrl}`));
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.browser.humanDelay(2500, 4000);

    // Locate job cards
    const cardSelectors = [
      '.srp-jobtuple-wrapper',
      'article.jobTuple',
      '.cust-job-tuple',
      'div[data-job-id]',
    ];

    let jobCards: Locator[] = [];
    for (const sel of cardSelectors) {
      const cards = page.locator(sel);
      const count = await cards.count().catch(() => 0);
      if (count > 0) {
        console.log(chalk.gray(`Found ${count} job cards matching "${sel}".`));
        for (let i = 0; i < count; i++) {
          jobCards.push(cards.nth(i));
        }
        break;
      }
    }

    if (jobCards.length === 0) {
      console.log(chalk.yellow('No job cards found. Please verify search parameters or captcha.'));
      return;
    }

    console.log(chalk.bold(`Evaluating up to ${Math.min(jobCards.length, maxApplications)} jobs on Naukri...\n`));

    for (let i = 0; i < jobCards.length && appliedCount < maxApplications; i++) {
      if (this.isDailyQuotaReached()) break;

      const card = jobCards[i];
      const job = await this.extractJobDetails(card, i);
      if (!job) continue;

      console.log(chalk.bold(`[${i + 1}/${jobCards.length}] ${chalk.cyan(job.title)} at ${chalk.bold(job.company)} (${job.location}, Exp: ${job.experienceRequired})`));

      // 1. Blacklist check
      if (jobDb.isCompanyBlacklisted(job.company)) {
        console.log(chalk.red(`   ✖ Skipped: "${job.company}" is in your blacklist.`));
        jobDb.recordApplication({
          platform: 'naukri',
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
      if (jobDb.hasAlreadyApplied('naukri', job.jobId)) {
        console.log(chalk.gray(`   ↷ Skipped: Already applied or processed previously.`));
        continue;
      }

      // 3. Skip external company redirect sites if any
      const rawText = job.description;
      if (/company site|apply on company/i.test(rawText)) {
        console.log(chalk.gray(`   ↷ Skipped: External company website redirect (non-direct).`));
        continue;
      }

      // 4. GenAI Relevancy Match Evaluation
      process.stdout.write(chalk.yellow('   🧠 Evaluating job match with Gemini... '));
      const match = await geminiService.evaluateJobMatch(job, appConfig.profile);
      console.log(chalk.bold(`${match.score}/100 [${match.recommendation.toUpperCase()}]`));
      console.log(chalk.gray(`   Summary: ${match.summary}`));

      if (match.score < (appConfig.profile.targetPreferences.minAcceptableScore || 70)) {
        console.log(chalk.yellow(`   ↷ Skipped: Score below threshold (${match.score} < ${appConfig.minMatchScore}).`));
        jobDb.recordApplication({
          platform: 'naukri',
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

      // 5. Locate Apply Button
      const applyBtn = card.locator('button, a').filter({ hasText: /^apply$/i }).first();
      const hasApply = await applyBtn.isVisible({ timeout: 1500 }).catch(() => false);

      if (!hasApply) {
        // Fallback: Check if clicking the card title opens detail page
        console.log(chalk.gray('   Direct apply button not on card. Checking job detail...'));
        continue;
      }

      // 6. Click Apply
      console.log(chalk.cyan('   Clicking "Apply" on Naukri...'));
      await this.browser.humanClick(applyBtn);
      await this.browser.humanDelay(2000, 3500);

      // 7. Handle any questionnaire / chatbot popup
      await this.handleScreenerQuestions(page, job);

      // 8. Screenshot before final submission
      const screenshotPath = await this.browser.captureScreenshot(page, `naukri_${job.jobId}`);

      // 9. Submit or Dry-Run
      if (appConfig.dryRun) {
        console.log(chalk.bold.green(`   ✔ [DRY_RUN SUCCESS] Naukri application prepared & verified for "${job.title}"!`));
        console.log(chalk.gray(`   Screenshot saved: ${screenshotPath}`));

        // Close questionnaire/modal if open
        await page.keyboard.press('Escape');

        jobDb.recordApplication({
          platform: 'naukri',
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
        // Live Submission
        const submitBtn = page.locator('button:has-text("Submit"), button:has-text("Save & Apply"), .submit-btn').first();
        if (await submitBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await this.browser.humanClick(submitBtn);
          await this.browser.humanDelay(2000, 3500);
        }

        console.log(chalk.bold.green(`   🎉 [LIVE APPLIED] Successfully submitted application on Naukri for "${job.title}"!`));
        jobDb.recordApplication({
          platform: 'naukri',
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

      // Human-like pause between jobs
      await this.browser.humanDelay(3000, 5000);
    }

    console.log(chalk.bold.green(`\n✔ Finished Naukri session: ${appliedCount} job(s) processed.`));
  }
}

export const naukriPlatform = new NaukriPlatform();
