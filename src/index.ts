import chalk from 'chalk';
import { appConfig } from './config/index.js';
import { instahyrePlatform } from './platforms/instahyre.platform.js';
import { naukriPlatform } from './platforms/naukri.platform.js';
import { linkedInPlatform } from './platforms/linkedin.platform.js';
import { browserManager } from './browser/browser.manager.js';
import { jobDb } from './db/database.js';

async function main() {
  console.log(chalk.bold.cyan('\n========================================================'));
  console.log(chalk.bold.cyan(' 🎯 GENAI AUTO-APPLY SYSTEM (LINKEDIN, NAUKRI, INSTAHYRE) '));
  console.log(chalk.bold.cyan('========================================================\n'));

  // Parse CLI args
  const args = process.argv.slice(2);
  let platformArg = 'all';
  let limitArg = 5;

  for (const arg of args) {
    if (arg.startsWith('--platform=')) {
      platformArg = arg.split('=')[1].toLowerCase();
    } else if (arg.startsWith('--limit=')) {
      limitArg = parseInt(arg.split('=')[1], 10) || 5;
    }
  }

  console.log(`Candidate:     ${chalk.bold(appConfig.profile.personal.fullName)}`);
  console.log(`Current Title: ${chalk.yellow(appConfig.profile.professional.currentJobTitle)}`);
  console.log(`Experience:    ${appConfig.profile.professional.totalYearsExperience} Years`);
  console.log(`Notice Period: ${appConfig.profile.professional.noticePeriodDays} Days`);
  console.log(`Target Titles: ${appConfig.profile.targetPreferences.jobTitles.join(', ')}`);
  console.log(`Target Cities: ${appConfig.profile.targetPreferences.locations.join(', ')}`);
  console.log(`Selected Mode: ${appConfig.dryRun ? chalk.yellow('DRY RUN (Safe - does not submit)') : chalk.green('LIVE APPLY')}`);
  console.log(`Target Limit:  ${chalk.cyan(limitArg + ' per platform')}\n`);

  try {
    if (platformArg === 'instahyre' || platformArg === 'all') {
      console.log(chalk.bold.magenta('\n>>> RUNNING INSTAHYRE MODULE <<<'));
      await instahyrePlatform.run({ maxApplications: limitArg });
    }

    if (platformArg === 'naukri' || platformArg === 'all') {
      console.log(chalk.bold.magenta('\n>>> RUNNING NAUKRI.COM MODULE <<<'));
      await naukriPlatform.run({ maxApplications: limitArg });
    }

    if (platformArg === 'linkedin' || platformArg === 'all') {
      console.log(chalk.bold.magenta('\n>>> RUNNING LINKEDIN EASY APPLY MODULE <<<'));
      await linkedInPlatform.run({ maxApplications: limitArg });
    }

    // Print summary stats
    const stats = jobDb.getStats();
    console.log(chalk.bold.green('\n========================================================'));
    console.log(chalk.bold.green(' 📊 RUN COMPLETE - DATABASE APPLICATION SUMMARY '));
    console.log(chalk.bold.green('========================================================'));
    console.log(`Total Applied:          ${chalk.cyan(stats.totalApplied)}`);
    console.log(`Total Dry-Run Verified: ${chalk.cyan(stats.totalDryRun)}`);
    console.log(`Total Skipped by AI:    ${chalk.cyan(stats.totalSkipped)}`);
    console.log(`Applied Today:          ${chalk.cyan(stats.appliedToday)}`);
    console.log(`Remaining Daily Quota:  ${chalk.green(stats.dailyQuotaRemaining)}`);
    console.log(chalk.green('========================================================\n'));
  } catch (err: any) {
    console.error(chalk.red('Orchestrator error:'), err);
  } finally {
    console.log(chalk.gray('Closing browser session...'));
    await browserManager.close();
  }
}

main().catch((err) => {
  console.error(chalk.red('Fatal application error:'), err);
  process.exit(1);
});

