import chalk from 'chalk';
import type { Page, Locator } from 'playwright';
import { browserManager } from '../browser/browser.manager.js';
import { appConfig } from '../config/index.js';
import { geminiService } from '../ai/gemini.service.js';
import { jobDb, type CuratedJob, type CustomPlatformRecord } from '../db/database.js';
import type { JobDetails, JobPlatform } from '../types/index.js';

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export class JobCollectorService {
  private isScanning = false;

  /**
   * Run unified collection across all or specified platforms
   */
  async collectJobs(options: { platforms?: JobPlatform[]; limitPerPlatform?: number } = {}): Promise<{ totalFound: number; totalSaved: number }> {
    if (this.isScanning) {
      console.log(chalk.yellow('A scan is already in progress. Please wait.'));
      return { totalFound: 0, totalSaved: 0 };
    }

    this.isScanning = true;
    const platforms = options.platforms || ['linkedin', 'instahyre', 'naukri'];
    const limit = options.limitPerPlatform || 10;
    let totalFound = 0;
    let totalSaved = 0;

    console.log(chalk.bold.cyan('\n================================================='));
    console.log(chalk.bold.cyan(' 🌐 STARTING UNIFIED MULTI-PLATFORM JOB SCAN '));
    console.log(chalk.bold.cyan('=================================================\n'));

    try {
      const page = await browserManager.newPage();

      for (const platform of platforms) {
        console.log(chalk.bold.magenta(`\n>>> SCANNING: ${platform.toUpperCase()} <<<`));

        if (platform === 'linkedin') {
          const res = await this.scanLinkedIn(page, limit);
          totalFound += res.found;
          totalSaved += res.saved;
        } else if (platform === 'instahyre') {
          const res = await this.scanInstahyre(page, limit);
          totalFound += res.found;
          totalSaved += res.saved;
        } else if (platform === 'naukri') {
          const res = await this.scanNaukri(page, limit);
          totalFound += res.found;
          totalSaved += res.saved;
        }

        await browserManager.humanDelay(2000, 3500);
      }

      // Also scan any custom platforms added by the user
      const customPlatforms = jobDb.getCustomPlatforms();
      if (customPlatforms.length > 0) {
        console.log(chalk.bold.magenta(`\n>>> SCANNING ${customPlatforms.length} USER-ADDED CUSTOM PLATFORMS <<<`));
        for (const cp of customPlatforms) {
          const res = await this.scanCustomPlatform(page, cp, limit);
          totalFound += res.found;
          totalSaved += res.saved;
          await browserManager.humanDelay(2000, 3500);
        }
      }
    } catch (err: any) {
      console.error(chalk.red('Job Collector encountered an error:'), err);
    } finally {
      this.isScanning = false;
      await browserManager.close();
    }

    console.log(chalk.bold.green('\n================================================='));
    console.log(chalk.bold.green(` 🎉 SCAN COMPLETED: ${totalSaved} high-match jobs added to feed!`));
    console.log(chalk.bold.green('=================================================\n'));

    return { totalFound, totalSaved };
  }

  /**
   * Scan LinkedIn Easy Apply jobs
   */
  private async scanLinkedIn(page: Page, limit: number): Promise<{ found: number; saved: number }> {
    const title = encodeURIComponent(appConfig.profile.targetPreferences.jobTitles[0] || 'Node.js Developer');
    const loc = encodeURIComponent(appConfig.profile.targetPreferences.locations[0] || 'Bengaluru');
    const searchUrl = `https://www.linkedin.com/jobs/search/?keywords=${title}&location=${loc}&f_AL=true`;

    let found = 0;
    let saved = 0;

    try {
      console.log(chalk.gray(`Loading LinkedIn search: ${searchUrl}`));
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await browserManager.humanDelay(3000, 4500);
      await page.evaluate(() => window.scrollBy(0, 400)).catch(() => { });
      await browserManager.humanDelay(1500, 2500);

      const cards = page.locator('li[data-occludable-job-id], div.job-card-container, div[data-view-name="job-card"], a[href*="/jobs/view/"]');
      const count = await cards.count().catch(() => 0);
      found = count;

      for (let i = 0; i < count && saved < limit; i++) {
        const card = cards.nth(i);
        const cardData = await card.evaluate((el) => {
          const htmlEl = el as HTMLElement;
          const text = (htmlEl.innerText || el.textContent || '').trim();
          const title = el.querySelector('.job-card-list__title, strong, a, h3')?.textContent?.trim() || '';
          const company = el.querySelector('.job-card-container__primary-description, .company-name, .artdeco-entity-lockup__subtitle')?.textContent?.trim() || '';
          const location = el.querySelector('.job-card-container__metadata-item, .metadata')?.textContent?.trim() || '';
          const link = el.querySelector('a[href*="/jobs/view/"]')?.getAttribute('href') || (el.tagName === 'A' ? (el as HTMLAnchorElement).href : '');
          const idMatch = link.match(/\/view\/(\d+)/) || el.getAttribute('data-occludable-job-id');

          return {
            text,
            title,
            company,
            location,
            link,
            jobId: idMatch ? String(idMatch) : '',
          };
        });

        if (!cardData.title && !cardData.company) continue;

        const company = cardData.company || 'Tech Company';
        if (jobDb.isCompanyBlacklisted(company)) continue;

        const jobId = cardData.jobId || `li-${Date.now()}-${i}`;
        if (jobDb.hasJob('linkedin', jobId)) continue;

        // Click to get full description
        await browserManager.humanClick(card).catch(() => { });
        await browserManager.humanDelay(1500, 2500);

        const fullDesc = await page.evaluate(() => {
          const descEl = document.querySelector('#job-details, .jobs-description__content');
          return descEl?.textContent?.trim() || '';
        });

        const jobUrl = cardData.link.startsWith('http') ? cardData.link : `https://www.linkedin.com${cardData.link}`;
        const jobDetails: JobDetails = {
          platform: 'linkedin',
          jobId,
          title: cardData.title || 'Backend Developer',
          company,
          location: cardData.location || 'Bengaluru, India',
          jobUrl,
          description: fullDesc || cardData.text,
        };

        // Evaluate with Gemini
        const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);
        if (match.score >= (appConfig.profile.targetPreferences.minAcceptableScore || 65)) {
          const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

          jobDb.saveCuratedJob({
            platform: 'linkedin',
            jobId,
            title: jobDetails.title,
            company: jobDetails.company,
            location: jobDetails.location,
            experience: '3-5 years',
            jobUrl: jobDetails.jobUrl,
            description: jobDetails.description,
            matchScore: match.score,
            matchSummary: match.summary,
            matchingSkills: match.matchingSkills,
            missingSkills: match.missingSkills,
            coverNote,
            status: 'new',
          });

          console.log(chalk.green(`   ✔ LinkedIn: [${match.score}%] "${jobDetails.title}" at ${jobDetails.company}`));
          saved++;
        }
      }
    } catch (err: any) {
      console.warn(chalk.yellow('LinkedIn scan warning:'), err.message);
    }

    return { found, saved };
  }

  /**
   * Scan Instahyre candidate opportunities
   */
  private async scanInstahyre(page: Page, limit: number): Promise<{ found: number; saved: number }> {
    const oppUrl = 'https://www.instahyre.com/candidate/opportunities/';
    let found = 0;
    let saved = 0;

    try {
      console.log(chalk.gray(`Loading Instahyre: ${oppUrl}`));
      await page.goto(oppUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await browserManager.humanDelay(2500, 3500);

      const cards = page.locator('#opportunities .opportunity-card, .employer-row, .opportunity-card, div.job-item');
      const count = await cards.count().catch(() => 0);
      found = count;

      for (let i = 0; i < count && saved < limit; i++) {
        const card = cards.nth(i);
        const cardInfo = await card.evaluate((el) => {
          const htmlEl = el as HTMLElement;
          const text = (htmlEl.innerText || el.textContent || '').trim();
          const title = el.querySelector('.job-title, .position-name, h4, h3, a[href*="/job-"]')?.textContent?.trim() || '';
          const company = el.querySelector('.company-name, .employer-name, strong.employer')?.textContent?.trim() || '';
          const location = el.querySelector('.job-location, .location')?.textContent?.trim() || '';
          const exp = el.querySelector('.job-experience, .experience')?.textContent?.trim() || '';
          const link = el.querySelector('a[href*="/job-"]')?.getAttribute('href') || '';

          return { text, title, company, location, exp, link };
        });

        const lines = cardInfo.text.split('\n').map((l: string) => l.trim()).filter(Boolean);
        const title = cardInfo.title || lines[1] || 'Backend Engineer';
        const company = cardInfo.company || lines[0] || 'Tech Firm';

        if (jobDb.isCompanyBlacklisted(company)) continue;

        const cleanComp = company.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 20);
        const jobId = `insta-${cleanComp}-${i + 1}`;
        if (jobDb.hasJob('instahyre', jobId)) continue;

        const jobUrl = cardInfo.link ? (cardInfo.link.startsWith('http') ? cardInfo.link : `https://www.instahyre.com${cardInfo.link}`) : `${oppUrl}#opp-${i + 1}`;

        const jobDetails: JobDetails = {
          platform: 'instahyre',
          jobId,
          title,
          company,
          location: cardInfo.location || 'Bengaluru / Remote',
          experienceRequired: cardInfo.exp || '3-5 years',
          jobUrl,
          description: cardInfo.text,
        };

        const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);
        if (match.score >= (appConfig.profile.targetPreferences.minAcceptableScore || 65)) {
          const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

          jobDb.saveCuratedJob({
            platform: 'instahyre',
            jobId,
            title: jobDetails.title,
            company: jobDetails.company,
            location: jobDetails.location,
            experience: jobDetails.experienceRequired,
            jobUrl: jobDetails.jobUrl,
            description: jobDetails.description,
            matchScore: match.score,
            matchSummary: match.summary,
            matchingSkills: match.matchingSkills,
            missingSkills: match.missingSkills,
            coverNote,
            status: 'new',
          });

          console.log(chalk.green(`   ✔ Instahyre: [${match.score}%] "${jobDetails.title}" at ${jobDetails.company}`));
          saved++;
        }
      }
    } catch (err: any) {
      console.warn(chalk.yellow('Instahyre scan warning:'), err.message);
    }

    return { found, saved };
  }

  /**
   * Scan Naukri search results
   */
  private async scanNaukri(page: Page, limit: number): Promise<{ found: number; saved: number }> {
    const title = encodeURIComponent(appConfig.profile.targetPreferences.jobTitles[0] || 'Node.js Developer');
    const loc = encodeURIComponent(appConfig.profile.targetPreferences.locations[0] || 'Bengaluru');
    const searchUrl = `https://www.naukri.com/it-jobs?k=${title}&l=${loc}&experience=4`;

    let found = 0;
    let saved = 0;

    try {
      console.log(chalk.gray(`Loading Naukri: ${searchUrl}`));
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await browserManager.humanDelay(2500, 3500);

      const cards = page.locator('.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple');
      const count = await cards.count().catch(() => 0);
      found = count;

      for (let i = 0; i < count && saved < limit; i++) {
        const card = cards.nth(i);
        const cardInfo = await card.evaluate((el) => {
          const htmlEl = el as HTMLElement;
          const text = (htmlEl.innerText || el.textContent || '').trim();
          const title = el.querySelector('a.title, a.job-title, .title')?.textContent?.trim() || '';
          const company = el.querySelector('a.comp-name, a.subTitle, .comp-name')?.textContent?.trim() || '';
          const location = el.querySelector('.loc-wrap span.loc, .location')?.textContent?.trim() || '';
          const exp = el.querySelector('.exp-wrap span.exp, .experience')?.textContent?.trim() || '';
          const link = el.querySelector('a.title')?.getAttribute('href') || '';

          return { text, title, company, location, exp, link };
        });

        if (!cardInfo.title && !cardInfo.company) continue;

        const company = cardInfo.company || 'Tech Company';
        if (jobDb.isCompanyBlacklisted(company)) continue;

        const cleanComp = company.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 20);
        const jobId = `naukri-${cleanComp}-${i + 1}`;
        if (jobDb.hasJob('naukri', jobId)) continue;

        const jobUrl = cardInfo.link.startsWith('http') ? cardInfo.link : `https://www.naukri.com${cardInfo.link}`;

        const jobDetails: JobDetails = {
          platform: 'naukri',
          jobId,
          title: cardInfo.title || 'Backend Engineer',
          company,
          location: cardInfo.location || 'Bengaluru, India',
          experienceRequired: cardInfo.exp || '3-5 years',
          jobUrl,
          description: cardInfo.text,
        };

        const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);
        if (match.score >= (appConfig.profile.targetPreferences.minAcceptableScore || 65)) {
          const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

          jobDb.saveCuratedJob({
            platform: 'naukri',
            jobId,
            title: jobDetails.title,
            company: jobDetails.company,
            location: jobDetails.location,
            experience: jobDetails.experienceRequired,
            jobUrl: jobDetails.jobUrl,
            description: jobDetails.description,
            matchScore: match.score,
            matchSummary: match.summary,
            matchingSkills: match.matchingSkills,
            missingSkills: match.missingSkills,
            coverNote,
            status: 'new',
          });

          console.log(chalk.green(`   ✔ Naukri: [${match.score}%] "${jobDetails.title}" at ${jobDetails.company}`));
          saved++;
        }
      }
    } catch (err: any) {
      console.warn(chalk.yellow('Naukri scan warning:'), err.message);
    }

    return { found, saved };
  }

  /**
   * Scan an individual custom platform added by the user
   */
  async scanSingleCustomPlatform(platformSlug: string, limit: number = 5): Promise<{ found: number; saved: number }> {
    const platform = jobDb.getCustomPlatformBySlug(platformSlug);
    if (!platform) {
      console.warn(chalk.yellow(`Platform with slug "${platformSlug}" not found or inactive.`));
      return { found: 0, saved: 0 };
    }

    try {
      const page = await browserManager.newPage();
      try {
        return await this.scanCustomPlatform(page, platform, limit);
      } finally {
        await page.close().catch(() => {});
      }
    } catch (err: any) {
      console.error(chalk.red(`Failed to scan custom platform ${platform.name}:`), err.message);
      return { found: 0, saved: 0 };
    }
  }

  /**
   * Scan a custom platform search page, extract listings with Gemini, evaluate fit, and save to feed
   */
  async scanCustomPlatform(page: Page, platform: CustomPlatformRecord, limit: number = 5): Promise<{ found: number; saved: number }> {
    console.log(chalk.bold.magenta(`\n>>> SCANNING CUSTOM PLATFORM: ${platform.name.toUpperCase()} <<<`));
    console.log(chalk.gray(`Search URL: ${platform.searchUrl}`));

    let found = 0;
    let saved = 0;

    try {
      await page.goto(platform.searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await browserManager.humanDelay(2500, 4000);
      await page.evaluate(() => window.scrollBy(0, 600)).catch(() => {});
      await browserManager.humanDelay(1500, 2500);

      const pageData = await page.evaluate(() => {
        const titleTag = document.title || '';
        const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 10000);

        const links: { text: string; href: string }[] = [];
        const anchorEls = Array.from(document.querySelectorAll('a[href]'));
        for (const a of anchorEls) {
          const text = (a.textContent || '').trim();
          const href = (a as HTMLAnchorElement).href || '';
          if (text.length > 5 && text.length < 120 && href.startsWith('http')) {
            if (/job|career|position|opening|apply|role|view/i.test(href) || /developer|engineer|lead|architect|full stack|backend|frontend|software/i.test(text)) {
              links.push({ text, href });
            }
          }
        }

        return {
          titleTag,
          bodyText,
          candidateLinks: links.slice(0, 15),
        };
      });

      console.log(chalk.gray(`[${platform.name}] Page loaded: "${pageData.titleTag}". Found ${pageData.candidateLinks.length} links. Extracting jobs with Gemini...`));

      const extractPrompt = `
You are analyzing a job search result webpage from "${platform.name}".
URL: ${platform.searchUrl}
Page Title: ${pageData.titleTag}

Extracted Links on the page:
${JSON.stringify(pageData.candidateLinks, null, 2)}

Webpage Text Excerpt:
${pageData.bodyText.slice(0, 6000)}

Candidate's Target Titles: ${appConfig.profile.targetPreferences.jobTitles.join(', ')}
Candidate's Target Cities: ${appConfig.profile.targetPreferences.locations.join(', ')}

Extract up to ${limit} distinct job postings listed on this page.
For each posting, extract:
- "title": Job title (e.g. "Backend Developer", "Node.js Engineer")
- "company": Hiring company name
- "location": Job location (e.g. "Bengaluru, India", "Remote")
- "experience": Experience requirement (e.g. "3-5 years")
- "jobUrl": Direct link to the job. If an exact link is found in the extracted links list, use it; otherwise use the platform search URL "${platform.searchUrl}"
- "description": Short description of responsibilities and required skills (under 800 characters)

Respond ONLY in valid JSON array format:
[
  {
    "title": string,
    "company": string,
    "location": string,
    "experience": string,
    "jobUrl": string,
    "description": string
  }
]
`;

      const extractedJobs = await geminiService.generateJson<Array<{
        title: string;
        company: string;
        location: string;
        experience: string;
        jobUrl: string;
        description: string;
      }>>(extractPrompt);

      if (Array.isArray(extractedJobs) && extractedJobs.length > 0) {
        found = extractedJobs.length;
        console.log(chalk.cyan(`[${platform.name}] Extracted ${extractedJobs.length} job(s). Evaluating match scores...`));

        for (const rawJob of extractedJobs) {
          if (saved >= limit) break;

          const titleClean = rawJob.title || 'Software Engineer';
          const companyClean = rawJob.company || 'Hiring Company';
          const jobId = `${platform.slug}-${hashString(titleClean + companyClean)}`;

          if (jobDb.hasJob(platform.slug, jobId)) {
            console.log(chalk.gray(`   - Already in feed: "${titleClean}" at ${companyClean}`));
            continue;
          }

          const jobUrl = rawJob.jobUrl && rawJob.jobUrl.startsWith('http') ? rawJob.jobUrl : platform.searchUrl;

          const jobDetails: JobDetails = {
            platform: platform.slug as any,
            jobId,
            title: titleClean,
            company: companyClean,
            location: rawJob.location || 'Bengaluru / Remote',
            experienceRequired: rawJob.experience || '3-5 years',
            jobUrl,
            description: rawJob.description || `Position on ${platform.name}`,
          };

          const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);
          if (match.score >= (appConfig.profile.targetPreferences.minAcceptableScore || 60)) {
            const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

            jobDb.saveCuratedJob({
              platform: platform.slug,
              jobId,
              title: jobDetails.title,
              company: jobDetails.company,
              location: jobDetails.location,
              experience: jobDetails.experienceRequired,
              jobUrl: jobDetails.jobUrl,
              description: jobDetails.description,
              matchScore: match.score,
              matchSummary: match.summary,
              matchingSkills: match.matchingSkills,
              missingSkills: match.missingSkills,
              coverNote,
              status: 'new',
            });

            console.log(chalk.green(`   ✔ [${platform.name}]: [${match.score}%] "${jobDetails.title}" at ${jobDetails.company}`));
            saved++;
          }
        }
      } else {
        console.log(chalk.yellow(`   No structured jobs parsed from ${platform.name} search page.`));
      }
    } catch (err: any) {
      console.warn(chalk.yellow(`   Warning during ${platform.name} scan:`), err.message);
    }

    return { found, saved };
  }
}

export const jobCollectorService = new JobCollectorService();

