import chalk from 'chalk';
import { chromium } from 'playwright';
import { appConfig } from './config/index.js';

async function testSetup() {
  console.log(chalk.bold.cyan('\n========================================='));
  console.log(chalk.bold.cyan(' 🚀 STEP 1 VERIFICATION & HEALTH CHECK '));
  console.log(chalk.bold.cyan('=========================================\n'));

  // 1. Verify Profile & Config Loading
  try {
    const profile = appConfig.profile;
    console.log(chalk.green('✔ Candidate profile loaded successfully!'));
    console.log(`   Candidate: ${chalk.bold(profile.personal.fullName)} (${profile.personal.email})`);
    console.log(`   Title: ${chalk.yellow(profile.professional.currentJobTitle)}`);
    console.log(`   Experience: ${profile.professional.totalYearsExperience} years`);
    console.log(`   Primary Skills: ${profile.professional.primarySkills.slice(0, 5).join(', ')}...`);
    console.log(`   Target Titles: ${profile.targetPreferences.jobTitles.join(', ')}`);
    console.log(`   Target Locations: ${profile.targetPreferences.locations.join(', ')}`);
  } catch (error: any) {
    console.error(chalk.red('✖ Failed to load candidate profile:'), error.message);
    process.exit(1);
  }

  // 2. Verify Automation Environment Settings
  console.log('\n' + chalk.bold('⚙ Automation Settings:'));
  console.log(`   DRY_RUN: ${appConfig.dryRun ? chalk.yellow('ENABLED (Safe mode)') : chalk.red('DISABLED (Live applying)')}`);
  console.log(`   MAX_DAILY_APPLICATIONS: ${chalk.cyan(appConfig.maxDailyApplications)}`);
  console.log(`   MIN_MATCH_SCORE: ${chalk.cyan(appConfig.minMatchScore + '%')}`);
  console.log(`   HEADLESS: ${chalk.cyan(appConfig.headless)}`);
  console.log(`   USER_DATA_DIR: ${chalk.gray(appConfig.userDataDir)}`);

  // 3. Check Gemini API Key status
  console.log('\n' + chalk.bold('🔑 Gemini API Status:'));
  if (appConfig.hasGeminiKey()) {
    console.log(chalk.green('✔ GEMINI_API_KEY is configured.'));
  } else {
    console.log(chalk.yellow('⚠ GEMINI_API_KEY is not set yet in .env (You can add it anytime from https://aistudio.google.com/app/apikey).'));
  }

  // 4. Verify Playwright Chromium Browser Engine
  console.log('\n' + chalk.bold('🌐 Browser Automation Engine Check:'));
  try {
    process.stdout.write('   Launching Playwright Chromium test instance... ');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.setContent('<h1>Job Automation Engine Ready</h1>');
    const heading = await page.textContent('h1');
    await browser.close();

    if (heading === 'Job Automation Engine Ready') {
      console.log(chalk.green('✔ Playwright Chromium is installed and working!'));
    } else {
      console.log(chalk.red('✖ Unexpected browser output.'));
    }
  } catch (error: any) {
    console.error(chalk.red('\n✖ Browser launch failed:'), error.message);
    process.exit(1);
  }

  console.log(chalk.bold.green('\n========================================='));
  console.log(chalk.bold.green(' 🎉 STEP 1 SETUP VERIFIED SUCCESSFULLY! '));
  console.log(chalk.bold.green('=========================================\n'));
}

testSetup().catch((err) => {
  console.error(chalk.red('Unexpected error during verification:'), err);
  process.exit(1);
});

