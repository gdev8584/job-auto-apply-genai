import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { CandidateProfileSchema, type CandidateProfile } from './profile.schema.js';

// Load environment variables
dotenv.config();

const ROOT_DIR = process.cwd(); //current working directory
const PROFILE_PATH = path.resolve(ROOT_DIR, 'config/profile.json');

function loadCandidateProfile(): CandidateProfile {
  if (!fs.existsSync(PROFILE_PATH)) {
    throw new Error(
      `Candidate profile file not found at ${PROFILE_PATH}. Please make sure config/profile.json exists.`
    );
  }

  const fileRaw = fs.readFileSync(PROFILE_PATH, 'utf-8');
  const parsedJson = JSON.parse(fileRaw);

  const validationResult = CandidateProfileSchema.safeParse(parsedJson);
  if (!validationResult.success) {
    const errorDetails = validationResult.error.format();
    throw new Error(
      `Invalid config/profile.json structure:\n${JSON.stringify(errorDetails, null, 2)}`
    );
  }

  return validationResult.data;
}

export const appConfig = {
  // Gemini AI Key
  geminiApiKey: process.env.GEMINI_API_KEY || '',

  // Automation settings
  dryRun: process.env.DRY_RUN !== 'false', // Default to true for safety!
  maxDailyApplications: parseInt(process.env.MAX_DAILY_APPLICATIONS || '25', 10),
  minMatchScore: parseInt(process.env.MIN_MATCH_SCORE || '70', 10),
  headless: process.env.HEADLESS === 'true',
  userDataDir: path.resolve(ROOT_DIR, process.env.USER_DATA_DIR || './browser-profile'),
  databasePath: path.resolve(ROOT_DIR, 'data/job_applications.db'),

  // Candidate Profile
  profile: loadCandidateProfile(),

  hasGeminiKey(): boolean {
    return Boolean(this.geminiApiKey && this.geminiApiKey.trim().length > 0 && this.geminiApiKey !== 'your_gemini_api_key_here');
  }
};

