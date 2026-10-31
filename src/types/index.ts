export type JobPlatform = 'linkedin' | 'instahyre' | 'naukri';

export type ApplicationStatus = 'applied' | 'skipped' | 'failed' | 'dry_run';

export interface JobDetails {
  platform: JobPlatform;
  jobId: string;
  title: string;
  company: string;
  location: string;
  jobUrl: string;
  description: string;
  experienceRequired?: string;
  salaryText?: string;
  postedDate?: string;
}

export interface ScreenerQuestion {
  id: string;
  questionText: string;
  type: 'text' | 'number' | 'radio' | 'select' | 'boolean';
  options?: string[];
  required?: boolean;
}

export interface ScreenerAnswer {
  questionId: string;
  questionText: string;
  answer: string | number | boolean;
  confidence: number; // 0 to 1
  reasoning?: string;
}

export interface JobMatchResult {
  score: number; // 0 to 100
  recommendation: 'apply' | 'skip';
  summary: string;
  matchingSkills: string[];
  missingSkills: string[];
  concerns?: string[];
}

export interface ApplicationRecord {
  id?: number;
  platform: JobPlatform;
  jobId: string;
  jobTitle: string;
  company: string;
  jobUrl: string;
  matchScore: number;
  status: ApplicationStatus;
  notes?: string;
  screenshotPath?: string;
  appliedAt: string;
}

