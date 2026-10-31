import { URL } from 'node:url';
import chalk from 'chalk';
import { browserManager } from '../browser/browser.manager.js';
import { appConfig } from '../config/index.js';
import { geminiService } from '../ai/gemini.service.js';
import { jobDb } from '../db/database.js';
import type { JobDetails, JobPlatform } from '../types/index.js';

export class UniversalPlatformService {
  /**
   * Helper to derive platform name from any website URL
   */
  getPlatformNameFromUrl(urlString: string): string {
    try {
      const parsed = new URL(urlString);
      const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const parts = hostname.split('.');
      if (parts.length >= 2) {
        return parts[0]; // e.g. "indeed", "wellfound", "cutshort", "greenhouse", "lever"
      }
      return 'custom';
    } catch {
      return 'custom';
    }
  }

  /**
   * Opens any job URL in browser, extracts content, analyzes with Gemini, and saves to feed
   */
  async extractAndAnalyzeUrl(jobUrl: string): Promise<any> {
    const platformName = this.getPlatformNameFromUrl(jobUrl);
    console.log(chalk.cyan(`[Universal Extractor] Loading URL from platform: ${platformName} -> ${jobUrl}`));

    const page = await browserManager.newPage();
    try {
      await page.goto(jobUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await browserManager.humanDelay(2000, 3000);

      // Extract raw body text and title
      const extracted = await page.evaluate(() => {
        const titleTag = document.title || '';
        const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
        return {
          titleTag,
          bodySnippet: bodyText.slice(0, 10000), // First 10,000 characters
        };
      });

      console.log(chalk.gray(`[Universal Extractor] Extracted ${extracted.bodySnippet.length} chars. Parsing with Gemini...`));

      // Use Gemini to extract structured job details from raw page text
      const parsePrompt = `
Analyze the following text extracted from a job posting webpage (${jobUrl}):

=== WEBPAGE CONTENT ===
Page Title: ${extracted.titleTag}
Body Text:
${extracted.bodySnippet}

=== INSTRUCTIONS ===
Extract the following details accurately:
1. "title": Exact job role title (e.g. "Senior Backend Developer", "Staff Software Engineer").
2. "company": Hiring company name.
3. "location": Job location (e.g. "Bengaluru", "Remote", "India").
4. "experience": Experience requirements mentioned (e.g. "4+ years", "3-5 years").
5. "description": Clean summary of key responsibilities and requirements (under 1500 characters).
6. "questions": Any application/screening questions found on the page (array of strings, or empty array).

Respond ONLY in strict JSON:
{
  "title": string,
  "company": string,
  "location": string,
  "experience": string,
  "description": string,
  "questions": string[]
}
`;

      const parsedJob = await geminiService.generateJson<{
        title: string;
        company: string;
        location: string;
        experience: string;
        description: string;
        questions: string[];
      }>(parsePrompt);

      const jobDetails: JobDetails = {
        platform: (platformName as JobPlatform) || 'linkedin',
        jobId: `${platformName}-${Date.now()}`,
        title: parsedJob.title || extracted.titleTag || 'Software Engineer',
        company: parsedJob.company || 'Hiring Company',
        location: parsedJob.location || 'Bengaluru / Remote',
        experienceRequired: parsedJob.experience || '3-5 years',
        jobUrl: jobUrl.trim(),
        description: parsedJob.description || extracted.bodySnippet.slice(0, 1500),
      };

      // Evaluate match with candidate profile
      console.log(chalk.yellow(`[Universal Extractor] Evaluating fit for "${jobDetails.title}" at "${jobDetails.company}"...`));
      const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);
      const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

      // Answer any extracted screener questions
      let questionAnswers: any[] = [];
      if (Array.isArray(parsedJob.questions) && parsedJob.questions.length > 0) {
        const screenerQs = parsedJob.questions.map((q: string, i: number) => ({
          id: `q_${i + 1}`,
          questionText: q,
          type: 'text' as const,
        }));
        questionAnswers = await geminiService.answerScreenerQuestions(screenerQs, jobDetails, appConfig.profile);
      }

      // Save into curated feed
      jobDb.saveCuratedJob({
        platform: jobDetails.platform,
        jobId: jobDetails.jobId,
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

      console.log(chalk.green(`✔ [Universal Extractor] Successfully analyzed & saved: "${jobDetails.title}" at ${jobDetails.company} (${match.score}%)`));

      return {
        success: true,
        job: jobDetails,
        match,
        coverNote,
        questionAnswers,
      };
    } finally {
      await page.close().catch(() => {});
    }
  }
}

export const universalPlatformService = new UniversalPlatformService();
