import chalk from 'chalk';
import { appConfig } from './config/index.js';
import { linkedInPlatform } from './platforms/linkedin.platform.js';
import { browserManager } from './browser/browser.manager.js';

async function main() {
  console.log(chalk.bold.cyan('\n========================================='));
  console.log(chalk.bold.cyan(' 🚀 STEP 6: LINKEDIN EASY APPLY RUNNER '));
  console.log(chalk.bold.cyan('=========================================\n'));

  console.log(`Candidate: ${chalk.bold(appConfig.profile.personal.fullName)}`);
  console.log(`Target Titles: ${appConfig.profile.targetPreferences.jobTitles.join(', ')}`);
  console.log(`Target Cities: ${appConfig.profile.targetPreferences.locations.join(', ')}`);
  console.log(`Mode: ${appConfig.dryRun ? chalk.yellow('DRY RUN (Safe - will not submit)') : chalk.green('LIVE APPLY')}`);
  console.log(`Headless: ${appConfig.headless ? 'Yes' : 'No (Visible Browser Window)'}`);
  console.log(`User Data Directory: ${appConfig.userDataDir}\n`);

  try {
    await linkedInPlatform.run({ maxApplications: 5 });
  } catch (err: any) {
    console.error(chalk.red('LinkedIn execution error:'), err);
  } finally {
    console.log(chalk.gray('\nClosing browser session...'));
    await browserManager.close();
  }
}

main().catch((err) => {
  console.error(chalk.red('Fatal error:'), err);
  process.exit(1);
});

