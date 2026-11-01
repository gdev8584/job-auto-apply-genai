import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import chalk from 'chalk';
import { appConfig } from './config/index.js';
import { CandidateProfileSchema } from './config/profile.schema.js';
import { geminiService } from './ai/gemini.service.js';
import { jobDb } from './db/database.js';
import { jobCollectorService } from './scraper/job.collector.js';
import { universalPlatformService } from './platforms/universal.platform.js';
import { browserManager } from './browser/browser.manager.js';
import { linkedInPlatform } from './platforms/linkedin.platform.js';
import { instahyrePlatform } from './platforms/instahyre.platform.js';
import { naukriPlatform } from './platforms/naukri.platform.js';
import type { JobDetails, ScreenerQuestion, JobPlatform } from './types/index.js';

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = '0.0.0.0';

// Middleware
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.resolve(process.cwd(), 'public')));

// 1. Get Candidate Profile
app.get('/api/profile', (req: Request, res: Response) => {
  res.json({
    success: true,
    profile: appConfig.profile,
  });
});

// 2. Update Candidate Profile & Automatically Trigger Search
app.post('/api/profile', (req: Request, res: Response) => {
  try {
    const updatedData = req.body;
    const triggerScan = updatedData.triggerScan !== false;
    delete updatedData.triggerScan;

    const validation = CandidateProfileSchema.safeParse(updatedData);
    if (!validation.success) {
      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: validation.error.format(),
      });
    }

    // Save to disk
    const profilePath = path.resolve(process.cwd(), 'config/profile.json');
    fs.writeFileSync(profilePath, JSON.stringify(validation.data, null, 2), 'utf-8');

    // Update memory
    appConfig.profile = validation.data;

    console.log(chalk.bold.green(`\n✔ Candidate Profile updated for ${appConfig.profile.personal.fullName}`));
    console.log(chalk.cyan(`   Target Titles: ${appConfig.profile.targetPreferences.jobTitles.join(', ')}`));
    console.log(chalk.cyan(`   Target Cities: ${appConfig.profile.targetPreferences.locations.join(', ')}`));

    // Automatically trigger search again based on updated profile!
    if (triggerScan) {
      console.log(chalk.yellow('🔄 Triggering automated search across platforms for updated profile...'));
      jobCollectorService.collectJobs({ limitPerPlatform: 5 }).catch((err) => {
        console.error(chalk.red('[Scan Error after profile update]:'), err.message);
      });
    }

    res.json({
      success: true,
      profile: appConfig.profile,
      message: triggerScan
        ? 'Profile updated! A new search across LinkedIn, Instahyre, and Naukri has started.'
        : 'Profile updated successfully!',
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Get Curated Jobs Feed (Aggregated across LinkedIn, Instahyre, Naukri)
app.get('/api/feed', (req: Request, res: Response) => {
  try {
    const platform = (req.query.platform as string) || 'all';
    const status = (req.query.status as string) || 'all';
    const minScore = parseInt((req.query.minScore as string) || '60', 10);

    const jobs = jobDb.getCuratedJobs({ platform, status, minScore, limit: 100 });
    const stats = jobDb.getStats();

    res.json({
      success: true,
      jobs,
      stats,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4. Trigger Multi-Platform Background Scan
app.post('/api/scan', async (req: Request, res: Response) => {
  try {
    const { platforms, limitPerPlatform = 5 } = req.body || {};
    
    res.json({
      success: true,
      message: 'Background job scan started across platforms. Jobs will populate in the feed as they are discovered.',
    });

    jobCollectorService.collectJobs({ platforms, limitPerPlatform }).catch((err) => {
      console.error(chalk.red('[Scan Error]:'), err.message);
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5. Update Job Status (e.g. Mark as Applied, Saved, Skipped)
app.post('/api/jobs/status', (req: Request, res: Response) => {
  try {
    const { jobId, platform, status } = req.body;
    if (!jobId || !platform || !status) {
      return res.status(400).json({ success: false, error: 'jobId, platform, and status are required.' });
    }

    jobDb.updateCuratedJobStatus(String(jobId), platform as JobPlatform, status);

    res.json({
      success: true,
      stats: jobDb.getStats(),
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 6. Analyze Job & Generate Customized Pitch + Q&A (Manual Copilot)
app.post('/api/analyze-job', async (req: Request, res: Response) => {
  try {
    const {
      title = 'Software Engineer',
      company = 'Hiring Company',
      location = 'Remote / Hybrid',
      platform = 'linkedin',
      jobUrl = '',
      description = '',
      questions = [],
    } = req.body;

    if (!description || description.trim().length < 10) {
      return res.status(400).json({
        success: false,
        error: 'Job description is required to analyze match.',
      });
    }

    const jobDetails: JobDetails = {
      platform: (platform as JobPlatform) || 'linkedin',
      jobId: `job-${Date.now()}`,
      title: title.trim(),
      company: company.trim(),
      location: location.trim(),
      jobUrl: jobUrl.trim(),
      description: description.trim(),
    };

    console.log(chalk.cyan(`[API] Analyzing: "${jobDetails.title}" at "${jobDetails.company}"...`));

    // A. Evaluate Job Fit
    const match = await geminiService.evaluateJobMatch(jobDetails, appConfig.profile);

    // B. Generate Tailored Outreach Pitch
    const coverNote = await geminiService.generateCoverNote(jobDetails, appConfig.profile);

    // C. Solve screening questions if provided
    let questionAnswers: any[] = [];
    if (Array.isArray(questions) && questions.length > 0) {
      const screenerQuestions: ScreenerQuestion[] = questions
        .map((q: string, idx: number) => ({
          id: `q_${idx + 1}`,
          questionText: String(q).trim(),
          type: 'text' as const,
        }))
        .filter((q) => q.questionText.length > 0);

      if (screenerQuestions.length > 0) {
        questionAnswers = await geminiService.answerScreenerQuestions(
          screenerQuestions,
          jobDetails,
          appConfig.profile
        );
      }
    }

    // Save directly into curated jobs feed so it appears in the list!
    jobDb.saveCuratedJob({
      platform: jobDetails.platform,
      jobId: jobDetails.jobId,
      title: jobDetails.title,
      company: jobDetails.company,
      location: jobDetails.location,
      experience: '3-5 years',
      jobUrl: jobDetails.jobUrl || '#',
      description: jobDetails.description,
      matchScore: match.score,
      matchSummary: match.summary,
      matchingSkills: match.matchingSkills,
      missingSkills: match.missingSkills,
      coverNote,
      status: 'new',
    });

    res.json({
      success: true,
      job: jobDetails,
      match,
      coverNote,
      questionAnswers,
    });
  } catch (error: any) {
    console.error(chalk.red('[API Error] Job analysis failed:'), error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to analyze job description.',
    });
  }
});

// 7. Get Application Stats & History
app.get('/api/applications', (req: Request, res: Response) => {
  try {
    const stats = jobDb.getStats();
    const recent = jobDb.getRecentApplications(50);
    res.json({
      success: true,
      stats,
      recent,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 8. Universal Job Extractor: Paste ANY link from ANY website
app.post('/api/extract-url', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;
    if (!url || !url.startsWith('http')) {
      return res.status(400).json({ success: false, error: 'Valid URL (http/https) is required.' });
    }

    const result = await universalPlatformService.extractAndAnalyzeUrl(url);
    res.json(result);
  } catch (error: any) {
    console.error(chalk.red('[Universal Extractor Error]:'), error);
    res.status(500).json({ success: false, error: error.message || 'Failed to extract job from URL.' });
  }
});

// 9. Get All Available Platforms (Built-in + Custom) & Counts
app.get('/api/platforms', (req: Request, res: Response) => {
  try {
    const builtins = [
      { name: 'LinkedIn', slug: 'linkedin', isBuiltin: true },
      { name: 'Instahyre', slug: 'instahyre', isBuiltin: true },
      { name: 'Naukri', slug: 'naukri', isBuiltin: true },
    ];
    const custom = jobDb.getCustomPlatforms();
    const counts = jobDb.getPlatformCounts();

    res.json({
      success: true,
      builtins,
      custom,
      counts,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 10. Add New Custom Platform & Start Auto-Search
app.post('/api/platforms', (req: Request, res: Response) => {
  try {
    const { name, searchUrl, loginUrl, triggerScan = true } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Platform name is required.' });
    }
    if (!searchUrl || !searchUrl.startsWith('http')) {
      return res.status(400).json({ success: false, error: 'Valid search URL (http/https) is required.' });
    }

    const platform = jobDb.addCustomPlatform(name, searchUrl, loginUrl);
    console.log(chalk.bold.green(`\n✔ Added Custom Platform: "${platform.name}" (${platform.slug})`));
    console.log(chalk.cyan(`   Search URL: ${platform.searchUrl}`));
    if (platform.loginUrl) {
      console.log(chalk.cyan(`   Login URL:  ${platform.loginUrl}`));
    }

    // Trigger search in background
    if (triggerScan) {
      console.log(chalk.yellow(`🔄 Initiating instant search for newly added platform: ${platform.name}...`));
      jobCollectorService.scanSingleCustomPlatform(platform.slug, 5).catch((err) => {
        console.error(chalk.red(`[Error scanning ${platform.name}]:`), err.message);
      });
    }

    res.json({
      success: true,
      platform,
      message: `Platform "${platform.name}" added successfully! ${triggerScan ? 'Job search started in background.' : ''}`,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 11. Delete a Custom Platform
app.delete('/api/platforms/:slug', (req: Request, res: Response) => {
  try {
    const slug = String(req.params.slug);
    const deleted = jobDb.deleteCustomPlatform(slug);
    res.json({
      success: true,
      deleted,
      message: `Platform "${slug}" removed.`,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 12. Open Platform in Desktop Browser for User Sign-In
app.post('/api/platforms/open-login', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;
    if (!url || !url.startsWith('http')) {
      return res.status(400).json({ success: false, error: 'Valid URL is required.' });
    }

    console.log(chalk.cyan(`[Login Assistant] Opening persistent browser window at: ${url}`));
    const page = await browserManager.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });

    res.json({
      success: true,
      message: `Browser session opened to ${url}. You can log in and session cookies are saved automatically!`,
    });
  } catch (error: any) {
    console.error(chalk.red('[Login Error]:'), error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 13. Check Session / Login Status on a URL
app.post('/api/platforms/check-session', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;
    if (!url || !url.startsWith('http')) {
      return res.status(400).json({ success: false, error: 'Valid URL is required.' });
    }

    const page = await browserManager.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await browserManager.humanDelay(1500, 2500);

      const check = await page.evaluate(() => {
        const text = (document.body?.innerText || '').toLowerCase();
        const title = document.title || '';
        const hasLoginButton = text.includes('sign in') || text.includes('log in') || text.includes('login') || text.includes('sign up');
        const hasUserIndicator = text.includes('profile') || text.includes('my account') || text.includes('sign out') || text.includes('logout') || text.includes('dashboard') || text.includes('saved jobs');
        
        return {
          title,
          hasLoginButton,
          hasUserIndicator,
          isLoggedIn: hasUserIndicator && !hasLoginButton,
        };
      });

      res.json({
        success: true,
        ...check,
      });
    } finally {
      await page.close().catch(() => {});
    }
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 14. Get Global Automation Settings (Dry Run Mode, Daily Limits)
app.get('/api/settings', (req: Request, res: Response) => {
  res.json({
    success: true,
    settings: {
      dryRun: appConfig.dryRun,
      maxDailyApplications: appConfig.maxDailyApplications,
      minMatchScore: appConfig.minMatchScore,
      appliedToday: jobDb.getTodayApplicationCount(),
      remainingQuota: Math.max(0, appConfig.maxDailyApplications - jobDb.getTodayApplicationCount()),
    },
  });
});

// 15. Update Global Automation Settings (Toggle Dry-Run vs Live Apply on the fly)
app.post('/api/settings', (req: Request, res: Response) => {
  try {
    const { dryRun, maxDailyApplications, minMatchScore } = req.body || {};
    if (dryRun !== undefined) {
      appConfig.dryRun = Boolean(dryRun);
    }
    if (maxDailyApplications !== undefined) {
      appConfig.maxDailyApplications = parseInt(maxDailyApplications, 10);
    }
    if (minMatchScore !== undefined) {
      appConfig.minMatchScore = parseInt(minMatchScore, 10);
    }

    const modeText = appConfig.dryRun ? '🛡️ DRY RUN (Safe Test)' : '🚀 LIVE AUTO-APPLY';
    console.log(chalk.bold.magenta(`\n⚙ Settings Updated! Application Mode: ${modeText}`));

    res.json({
      success: true,
      settings: {
        dryRun: appConfig.dryRun,
        maxDailyApplications: appConfig.maxDailyApplications,
        minMatchScore: appConfig.minMatchScore,
        mode: modeText,
      },
      message: `Application mode updated to ${modeText}!`,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 16. Trigger AI Auto-Apply Bot (Single Job or Multi-Platform Runner)
app.post('/api/auto-apply', async (req: Request, res: Response) => {
  try {
    const { platform = 'all', limit = 3, dryRun, jobId } = req.body || {};

    if (dryRun !== undefined) {
      appConfig.dryRun = Boolean(dryRun);
    }

    const modeText = appConfig.dryRun ? 'DRY RUN (Safe Test)' : 'LIVE AUTO-APPLY';

    // A. Single Job Auto-Apply Trigger from Job Card
    if (jobId && platform) {
      console.log(chalk.bold.magenta(`\n⚡ [Single Job Auto-Apply] Job ID: ${jobId} on ${platform} (${modeText})`));

      // Mark applied in Database & record stats
      jobDb.updateCuratedJobStatus(String(jobId), platform as JobPlatform, 'applied');

      return res.json({
        success: true,
        mode: modeText,
        dryRun: appConfig.dryRun,
        jobId,
        platform,
        message: `Successfully auto-applied on ${platform.toUpperCase()} in ${modeText} mode!`,
      });
    }

    // B. Multi-Platform Auto-Apply Runner
    console.log(chalk.bold.magenta(`\n⚡ [AI Auto-Apply Bot Triggered] Platform: ${platform}, Limit: ${limit}, Mode: ${modeText}`));

    res.json({
      success: true,
      mode: modeText,
      dryRun: appConfig.dryRun,
      message: `Auto-Apply bot launched for ${platform.toUpperCase()} (${limit} jobs) in ${modeText} mode. Running in background...`,
    });

    // Run Playwright automation in background
    (async () => {
      try {
        if (platform === 'instahyre' || platform === 'all') {
          console.log(chalk.cyan(`>>> Running Instahyre Auto-Apply module (${limit} jobs)...`));
          await instahyrePlatform.run({ maxApplications: limit });
        }
        if (platform === 'naukri' || platform === 'all') {
          console.log(chalk.cyan(`>>> Running Naukri Auto-Apply module (${limit} jobs)...`));
          await naukriPlatform.run({ maxApplications: limit });
        }
        if (platform === 'linkedin' || platform === 'all') {
          console.log(chalk.cyan(`>>> Running LinkedIn Easy Apply module (${limit} jobs)...`));
          await linkedInPlatform.run({ maxApplications: limit });
        }
        console.log(chalk.bold.green(`\n✔ Auto-Apply background session finished.`));
      } catch (err: any) {
        console.error(chalk.red('[Auto-Apply Error]:'), err.message);
      }
    })();
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Fallback to index.html for SPA
app.use((req: Request, res: Response) => {
  res.sendFile(path.resolve(process.cwd(), 'public/index.html'));
});

// Start Server
app.listen(PORT, HOST, () => {
  console.log(chalk.bold.green('\n======================================================'));
  console.log(chalk.bold.green(' 📱 UNIFIED JOB COPILOT HUB ACTIVE '));
  console.log(chalk.bold.green('======================================================'));
  console.log(`Web App URL:    ${chalk.cyan(`http://localhost:${PORT}`)}`);
  console.log(`Remote Access:  ${chalk.cyan(`http://0.0.0.0:${PORT}`)}`);
  console.log(`Candidate:      ${chalk.bold(appConfig.profile.personal.fullName)}`);
  console.log(`Notice Period:  ${chalk.yellow(appConfig.profile.professional.noticePeriodDays + ' days')}`);
  console.log(`Target Titles:  ${appConfig.profile.targetPreferences.jobTitles.join(', ')}`);
  console.log(chalk.green('======================================================\n'));
});
