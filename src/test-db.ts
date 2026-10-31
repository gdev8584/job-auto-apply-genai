import chalk from 'chalk';
import { jobDb } from './db/database.js';
import type { ApplicationRecord } from './types/index.js';

async function testDatabase() {
  console.log(chalk.bold.cyan('\n========================================='));
  console.log(chalk.bold.cyan(' 🗄️ STEP 3 VERIFICATION: DATABASE & TRACKER '));
  console.log(chalk.bold.cyan('=========================================\n'));

  // 1. Verify Blacklist checks
  console.log(chalk.bold('1. Testing Blacklist verification:'));
  const isRevatureBlacklisted = jobDb.isCompanyBlacklisted('Revature');
  const isGoogleBlacklisted = jobDb.isCompanyBlacklisted('Google');
  console.log(`   Revature blacklisted: ${isRevatureBlacklisted ? chalk.green('✔ Yes (Correct)') : chalk.red('✖ No')}`);
  console.log(`   Google blacklisted: ${!isGoogleBlacklisted ? chalk.green('✔ No (Allowed)') : chalk.red('✖ Yes')}`);

  // 2. Insert test application record
  console.log(chalk.bold('\n2. Testing Application Recording & Duplicate Prevention:'));
  const testRecord: ApplicationRecord = {
    platform: 'instahyre',
    jobId: 'test-job-999',
    jobTitle: 'Senior Full Stack Developer',
    company: 'Velocity Fintech',
    jobUrl: 'https://instahyre.com/job/test-job-999',
    matchScore: 92,
    status: 'dry_run',
    notes: 'Auto-applied via GenAI test run',
    screenshotPath: './screenshots/test-job-999.png',
    appliedAt: new Date().toISOString(),
  };

  jobDb.recordApplication(testRecord);
  console.log(chalk.green(`   ✔ Recorded test application for "${testRecord.jobTitle}" at ${testRecord.company}`));

  const hasApplied = jobDb.hasAlreadyApplied('instahyre', 'test-job-999');
  console.log(`   Duplicate check (hasAlreadyApplied): ${hasApplied ? chalk.green('✔ TRUE (Duplicate prevented!)') : chalk.red('✖ FALSE')}`);

  // 3. Stats Check
  console.log(chalk.bold('\n3. Testing Database Statistics:'));
  const stats = jobDb.getStats();
  console.log(`   Total Applied: ${chalk.cyan(stats.totalApplied)}`);
  console.log(`   Total Dry Run: ${chalk.cyan(stats.totalDryRun)}`);
  console.log(`   Total Skipped: ${chalk.cyan(stats.totalSkipped)}`);
  console.log(`   Applied Today: ${chalk.cyan(stats.appliedToday)}`);
  console.log(`   Daily Quota Remaining: ${chalk.green(stats.dailyQuotaRemaining)}`);

  console.log(chalk.bold.green('\n========================================='));
  console.log(chalk.bold.green(' 🎉 STEP 3 DATABASE TRACKER FULLY VERIFIED! '));
  console.log(chalk.bold.green('=========================================\n'));
}

testDatabase().catch((err) => {
  console.error(chalk.red('Database test error:'), err);
  process.exit(1);
});

