import { z } from 'zod';

export const CandidateProfileSchema = z.object({
  personal: z.object({
    fullName: z.string().min(1, 'Full name is required'),
    email: z.string().email('Invalid email address'),
    phone: z.string().min(8, 'Phone number is required'),
    city: z.string().min(1, 'City is required'),
    country: z.string().default('India'),
    linkedinUrl: z.string().url().optional().or(z.literal('')),
    githubUrl: z.string().url().optional().or(z.literal('')),
    portfolioUrl: z.string().url().optional().or(z.literal('')),
    resumePath: z.string().min(1, 'Resume file path is required'),
  }),
  professional: z.object({
    currentJobTitle: z.string().min(1, 'Current title is required'),
    totalYearsExperience: z.number().min(0),
    currentCompany: z.string().optional().or(z.literal('')),
    currentCTC: z.string().optional().or(z.literal('')), // e.g. "12 LPA" or "1200000"
    expectedCTC: z.string().min(1, 'Expected CTC is required'), // e.g. "18 LPA"
    noticePeriodDays: z.number().min(0).default(30),
    summary: z.string().min(20, 'Brief professional summary is required'),
    primarySkills: z.array(z.string()).min(1, 'At least one primary skill required'),
    secondarySkills: z.array(z.string()).default([]),
    toolsAndFrameworks: z.array(z.string()).default([]),
  }),
  targetPreferences: z.object({
    jobTitles: z.array(z.string()).min(1, 'Target job titles required'),
    locations: z.array(z.string()).min(1, 'Target locations required'),
    workModes: z.array(z.string()).default(['remote', 'hybrid', 'on-site']),
    minAcceptableScore: z.number().min(0).max(100).default(70),
    blacklistCompanies: z.array(z.string()).default([]),
  }),
  screeningAnswers: z.object({
    authorizedToWork: z.boolean().default(true),
    requiresSponsorship: z.boolean().default(false),
    willingToRelocate: z.boolean().default(false),
    customQA: z.record(z.string()).default({}),
  }),
});

export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;

