import { GoogleGenAI } from '@google/genai';
import { appConfig } from '../config/index.js';
import type { CandidateProfile } from '../config/profile.schema.js';
import type { JobDetails, JobMatchResult, ScreenerQuestion, ScreenerAnswer } from '../types/index.js';

export class GeminiService {
  private ai: GoogleGenAI;
  private primaryModels = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
  ];

  constructor(apiKey?: string) {
    const key = apiKey || appConfig.geminiApiKey;
    if (!key) {
      throw new Error('GEMINI_API_KEY is missing. Please set it in your .env file.');
    }
    this.ai = new GoogleGenAI({ apiKey: key });
  }

  /**
   * Helper that calls Gemini models with automatic fallback across models on 503/429
   */
  public async generateJson<T>(prompt: string, systemInstruction?: string): Promise<T> {
    let lastError: any = null;

    for (const model of this.primaryModels) {
      try {
        const response = await this.ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            systemInstruction: systemInstruction || 'You are an expert AI career consultant and technical job application evaluator. Always respond with strict, valid JSON matching the requested structure.',
            temperature: 0.2, // Low temperature for consistent, factual parsing
          },
        });

        const rawText = response.text?.trim() || '{}';
        return JSON.parse(rawText) as T;
      } catch (err: any) {
        lastError = err;
        // If it's a 503 (high demand) or 429 (rate limit) or 404, try next fallback model
        const errMsg = String(err?.message || '');
        if (errMsg.includes('503') || errMsg.includes('429') || errMsg.includes('404') || errMsg.includes('UNAVAILABLE')) {
          continue;
        }
        throw err;
      }
    }

    throw new Error(`All Gemini models failed. Last error: ${lastError?.message || lastError}`);
  }

  /**
   * Evaluates how well candidate profile matches a Job Description
   */
  async evaluateJobMatch(job: JobDetails, profile: CandidateProfile): Promise<JobMatchResult> {
    const prompt = `
Analyze the candidate's profile against the given Job Description and determine the match quality.

=== CANDIDATE PROFILE ===
Full Name: ${profile.personal.fullName}
Current Title: ${profile.professional.currentJobTitle}
Total Experience: ${profile.professional.totalYearsExperience} years
Summary: ${profile.professional.summary}
Primary Skills: ${profile.professional.primarySkills.join(', ')}
Secondary Skills: ${profile.professional.secondarySkills.join(', ')}
Tools/Frameworks: ${profile.professional.toolsAndFrameworks.join(', ')}
Target Job Titles: ${profile.targetPreferences.jobTitles.join(', ')}
Target Locations: ${profile.targetPreferences.locations.join(', ')}
Work Modes: ${profile.targetPreferences.workModes.join(', ')}

=== JOB DETAILS ===
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Platform: ${job.platform}
Experience Required: ${job.experienceRequired || 'Not specified'}
Job Description:
${job.description.slice(0, 4000)}

=== INSTRUCTIONS ===
1. Evaluate skill alignment, experience alignment, and role fit.
2. Provide a score between 0 and 100.
3. Recommend "apply" if score >= ${profile.targetPreferences.minAcceptableScore || 70}, otherwise "skip".
4. Identify matching skills and missing/required skills.
5. Identify any hard dealbreakers or concerns (e.g. requires 10+ years, requires on-site relocation candidate does not want).

Respond ONLY in JSON with this exact schema:
{
  "score": number,
  "recommendation": "apply" | "skip",
  "summary": string,
  "matchingSkills": string[],
  "missingSkills": string[],
  "concerns": string[]
}
`;

    return this.generateJson<JobMatchResult>(prompt);
  }

  /**
   * Generates intelligent, tailored answers for screening/application form questions
   */
  async answerScreenerQuestions(
    questions: ScreenerQuestion[],
    job: JobDetails,
    profile: CandidateProfile
  ): Promise<ScreenerAnswer[]> {
    if (questions.length === 0) return [];

    const prompt = `
You need to answer recruiter screening questions on behalf of the candidate for a job application.

=== CANDIDATE PROFILE ===
Name: ${profile.personal.fullName}
Email: ${profile.personal.email}
Phone: ${profile.personal.phone}
City/Country: ${profile.personal.city}, ${profile.personal.country}
Current Title: ${profile.professional.currentJobTitle}
Total Experience: ${profile.professional.totalYearsExperience} years
Current CTC: ${profile.professional.currentCTC || '15 LPA'}
Expected CTC: ${profile.professional.expectedCTC}
Notice Period: ${profile.professional.noticePeriodDays} days
Primary Skills: ${profile.professional.primarySkills.join(', ')}
Secondary Skills: ${profile.professional.secondarySkills.join(', ')}
Work Authorization: ${profile.screeningAnswers.authorizedToWork ? 'Authorized to work' : 'Requires sponsorship'}
Requires Sponsorship: ${profile.screeningAnswers.requiresSponsorship}
Willing to Relocate: ${profile.screeningAnswers.willingToRelocate}
Custom Saved Q&A:
${JSON.stringify(profile.screeningAnswers.customQA, null, 2)}

=== JOB CONTEXT ===
Role: ${job.title} at ${job.company} (${job.location})

=== SCREENING QUESTIONS TO ANSWER ===
${JSON.stringify(questions, null, 2)}

=== INSTRUCTIONS ===
For each question:
1. Provide the exact answer based strictly on candidate data.
2. If question is numeric (e.g. years of experience with Node.js), output a realistic number.
3. If question is multiple choice / radio / select with provided 'options', pick the most suitable option from that options list.
4. If question asks for text explanation / cover note / why join us, write a concise, professional 1-3 sentence response.
5. Confidence should be a float between 0.0 and 1.0.

Respond ONLY in JSON with an array of answers matching this schema:
[
  {
    "questionId": string,
    "questionText": string,
    "answer": string | number | boolean,
    "confidence": number,
    "reasoning": string
  }
]
`;

    return this.generateJson<ScreenerAnswer[]>(prompt);
  }

  /**
   * Generates a tailored short note or cover letter snippet
   */
  async generateCoverNote(job: JobDetails, profile: CandidateProfile): Promise<string> {
    let lastError: any = null;

    const prompt = `
Write a crisp, polite, and persuasive 3-4 sentence message from candidate ${profile.personal.fullName} to the hiring team at ${job.company} for the ${job.title} position.

Candidate Highlights:
- Current Role: ${profile.professional.currentJobTitle} (${profile.professional.totalYearsExperience} yrs experience)
- Core Strengths: ${profile.professional.primarySkills.slice(0, 5).join(', ')}
- Notice Period: ${profile.professional.noticePeriodDays} days

Rules:
- Keep it under 100 words.
- Professional, humble, and enthusiastic.
- Do NOT use generic placeholders like [Your Name] or [Company Name], use the real values.
- Return plain text only.
`;

    for (const model of this.primaryModels) {
      try {
        const response = await this.ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            temperature: 0.4,
          },
        });
        return response.text?.trim() || '';
      } catch (err: any) {
        lastError = err;
        continue;
      }
    }

    throw new Error(`Failed to generate cover note: ${lastError?.message || lastError}`);
  }
}

export const geminiService = new GeminiService();

