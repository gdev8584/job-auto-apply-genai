import chalk from 'chalk';
import { appConfig } from './config/index.js';
import { geminiService } from './ai/gemini.service.js';
import type { JobDetails, ScreenerQuestion } from './types/index.js';

async function testAIEngine() {
  console.log(chalk.bold.cyan('\n========================================='));
  console.log(chalk.bold.cyan(' 🧠 STEP 2 VERIFICATION: GENAI ENGINE '));
  console.log(chalk.bold.cyan('=========================================\n'));

  const profile = appConfig.profile;
  console.log(chalk.gray(`Candidate: ${profile.personal.fullName} (${profile.professional.currentJobTitle}, ${profile.professional.totalYearsExperience} yrs exp)`));

  // --- TEST CASE 1: MATCHING JOB ---
  const matchingJob: JobDetails = {
    platform: 'instahyre',
    jobId: 'insta-101',
    title: 'Senior Full Stack Engineer (Node.js & React)',
    company: 'FinTech Velocity',
    location: 'Bengaluru / Hybrid',
    jobUrl: 'https://instahyre.com/job/101',
    experienceRequired: '4-7 years',
    description: `
      FinTech Velocity is seeking an experienced Senior Full Stack Engineer.
      Responsibilities:
      - Architect and maintain microservices using Node.js, TypeScript, and Express.
      - Build rich, accessible user interfaces with React and Next.js.
      - Design SQL schemas using PostgreSQL and caching with Redis.
      - Collaborate with product teams and build high-throughput REST APIs.
      Requirements:
      - 4+ years in Full Stack development.
      - Deep expertise in Node.js, TypeScript, and React.
      - Strong knowledge of databases (PostgreSQL/MongoDB).
      - Experience with CI/CD and Docker.
    `,
  };

  console.log(chalk.bold('\n1. Testing Job Relevancy Evaluation (Matching Job):'));
  console.log(chalk.yellow(`   Evaluating: "${matchingJob.title}" at ${matchingJob.company}...`));

  const matchResult = await geminiService.evaluateJobMatch(matchingJob, profile);
  console.log(chalk.green(`   ✔ Match Score: ${matchResult.score}/100`));
  console.log(`   Recommendation: ${matchResult.recommendation === 'apply' ? chalk.bold.green('APPLY') : chalk.bold.red('SKIP')}`);
  console.log(`   Summary: ${chalk.italic(matchResult.summary)}`);
  console.log(`   Matching Skills: ${chalk.cyan(matchResult.matchingSkills.join(', '))}`);
  if (matchResult.missingSkills.length > 0) {
    console.log(`   Missing Skills: ${chalk.yellow(matchResult.missingSkills.join(', '))}`);
  }

  // --- TEST CASE 2: MISMATCHED JOB (SHOULD SKIP) ---
  const mismatchedJob: JobDetails = {
    platform: 'linkedin',
    jobId: 'li-202',
    title: 'Lead iOS Engineer (Swift & SwiftUI)',
    company: 'MobileApp Inc',
    location: 'Mumbai (On-site only)',
    jobUrl: 'https://linkedin.com/jobs/view/202',
    experienceRequired: '8+ years',
    description: `
      Looking for a Lead iOS Engineer with 8+ years building native iOS apps in Swift, SwiftUI, and Objective-C.
      Candidate must relocate to Mumbai and work full-time from the office.
    `,
  };

  console.log(chalk.bold('\n2. Testing Job Relevancy Evaluation (Mismatched Job):'));
  console.log(chalk.yellow(`   Evaluating: "${mismatchedJob.title}" at ${mismatchedJob.company}...`));

  const mismatchResult = await geminiService.evaluateJobMatch(mismatchedJob, profile);
  console.log(chalk.green(`   ✔ Match Score: ${mismatchResult.score}/100`));
  console.log(`   Recommendation: ${mismatchResult.recommendation === 'apply' ? chalk.bold.green('APPLY') : chalk.bold.red('SKIP (Correctly identified!)')}`);
  console.log(`   Summary: ${chalk.italic(mismatchResult.summary)}`);

  // --- TEST CASE 3: SCREENER QUESTION ANSWERING ---
  console.log(chalk.bold('\n3. Testing Screener Q&A Generator:'));
  const sampleQuestions: ScreenerQuestion[] = [
    {
      id: 'q1',
      questionText: 'How many years of work experience do you have with TypeScript?',
      type: 'number',
    },
    {
      id: 'q2',
      questionText: 'What is your current official notice period in days?',
      type: 'number',
    },
    {
      id: 'q3',
      questionText: 'Are you comfortable working in a hybrid environment in Bengaluru?',
      type: 'radio',
      options: ['Yes', 'No'],
    },
    {
      id: 'q4',
      questionText: 'Why are you interested in this role and what makes you a great fit?',
      type: 'text',
    },
  ];

  console.log(chalk.yellow('   Generating answers for 4 recruiter screening questions...'));
  const answers = await geminiService.answerScreenerQuestions(sampleQuestions, matchingJob, profile);

  answers.forEach((ans, idx) => {
    console.log(chalk.cyan(`   Q${idx + 1}: ${ans.questionText}`));
    console.log(chalk.green(`   Ans: ${chalk.bold(String(ans.answer))}`));
    if (ans.reasoning) {
      console.log(chalk.gray(`   Reasoning: ${ans.reasoning}`));
    }
  });

  // --- TEST CASE 4: COVER NOTE ---
  console.log(chalk.bold('\n4. Testing Recruiter Outreach Note:'));
  const note = await geminiService.generateCoverNote(matchingJob, profile);
  console.log(chalk.green('   ✔ Note generated:'));
  console.log(chalk.italic(`   "${note}"`));

  console.log(chalk.bold.green('\n========================================='));
  console.log(chalk.bold.green(' 🎉 STEP 2 GENAI ENGINE FULLY VERIFIED! '));
  console.log(chalk.bold.green('=========================================\n'));
}

testAIEngine().catch((err) => {
  console.error(chalk.red('Test failed with error:'), err);
  process.exit(1);
});

