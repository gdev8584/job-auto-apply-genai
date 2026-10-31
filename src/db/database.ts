import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { appConfig } from '../config/index.js';
import type { ApplicationRecord, JobPlatform } from '../types/index.js';

export interface CuratedJob {
  id?: number;
  platform: JobPlatform | string;
  jobId: string;
  title: string;
  company: string;
  location: string;
  experience?: string;
  jobUrl: string;
  description: string;
  matchScore: number;
  matchSummary: string;
  matchingSkills?: string[];
  missingSkills?: string[];
  coverNote?: string;
  status: 'new' | 'applied' | 'saved' | 'skipped';
  createdAt?: string;
}

export interface CustomPlatformRecord {
  id?: number;
  name: string;
  slug: string;
  searchUrl: string;
  loginUrl?: string;
  isActive: boolean;
  createdAt?: string;
}

export class JobDatabase {
  private db: Database.Database;

  constructor(customPath?: string) {
    const dbPath = customPath || appConfig.databasePath;
    const dbDir = path.dirname(dbPath);

    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    this.db = new Database(dbPath);
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      -- Curated Jobs Table (Aggregated across all platforms)
      CREATE TABLE IF NOT EXISTS curated_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL,
        job_id TEXT NOT NULL,
        title TEXT NOT NULL,
        company TEXT NOT NULL,
        location TEXT,
        experience TEXT,
        job_url TEXT NOT NULL,
        description TEXT,
        match_score INTEGER NOT NULL,
        match_summary TEXT,
        matching_skills TEXT, -- JSON array
        missing_skills TEXT,  -- JSON array
        cover_note TEXT,
        status TEXT NOT NULL DEFAULT 'new', -- 'new', 'applied', 'saved', 'skipped'
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(platform, job_id)
      );

      -- Custom Added Platforms Table
      CREATE TABLE IF NOT EXISTS custom_platforms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        search_url TEXT NOT NULL,
        login_url TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      -- Applications Table
      CREATE TABLE IF NOT EXISTS applications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL,
        job_id TEXT NOT NULL,
        job_title TEXT NOT NULL,
        company TEXT NOT NULL,
        job_url TEXT NOT NULL,
        match_score INTEGER NOT NULL,
        status TEXT NOT NULL,
        notes TEXT,
        screenshot_path TEXT,
        applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(platform, job_id)
      );

      CREATE TABLE IF NOT EXISTS blacklisted_companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_name TEXT UNIQUE NOT NULL COLLATE NOCASE,
        reason TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_curated_platform ON curated_jobs(platform);
      CREATE INDEX IF NOT EXISTS idx_curated_status ON curated_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_curated_score ON curated_jobs(match_score);
    `);

    // Blacklist from profile.json
    const profileBlacklist = appConfig.profile.targetPreferences.blacklistCompanies || [];
    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO blacklisted_companies (company_name, reason) VALUES (?, 'Configured in profile.json')
    `);
    
    for (const company of profileBlacklist) {
      if (company.trim()) {
        insertStmt.run(company.trim());
      }
    }
  }

  /**
   * Save or update a curated job into the feed
   */
  saveCuratedJob(job: CuratedJob): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO curated_jobs (
        platform, job_id, title, company, location, experience,
        job_url, description, match_score, match_summary,
        matching_skills, missing_skills, cover_note, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM curated_jobs WHERE platform = ? AND job_id = ?), CURRENT_TIMESTAMP))
    `);

    stmt.run(
      job.platform,
      job.jobId,
      job.title,
      job.company,
      job.location || 'India / Remote',
      job.experience || '3-5 years',
      job.jobUrl,
      job.description || '',
      job.matchScore,
      job.matchSummary || '',
      JSON.stringify(job.matchingSkills || []),
      JSON.stringify(job.missingSkills || []),
      job.coverNote || '',
      job.status || 'new',
      job.platform,
      job.jobId
    );
  }

  /**
   * Get curated jobs feed with filtering
   */
  getCuratedJobs(options: { platform?: string; status?: string; minScore?: number; limit?: number } = {}): CuratedJob[] {
    const { platform = 'all', status = 'all', minScore = 60, limit = 50 } = options;

    let query = `SELECT * FROM curated_jobs WHERE match_score >= ?`;
    const params: any[] = [minScore];

    if (platform !== 'all') {
      query += ` AND platform = ?`;
      params.push(platform);
    }

    if (status !== 'all') {
      query += ` AND status = ?`;
      params.push(status);
    } else {
      query += ` AND status != 'skipped'`;
    }

    query += ` ORDER BY match_score DESC, created_at DESC LIMIT ?`;
    params.push(limit);

    const rows = this.db.prepare(query).all(...params) as any[];

    return rows.map((r) => ({
      id: r.id,
      platform: r.platform,
      jobId: r.job_id,
      title: r.title,
      company: r.company,
      location: r.location,
      experience: r.experience,
      jobUrl: r.job_url,
      description: r.description,
      matchScore: r.match_score,
      matchSummary: r.match_summary,
      matchingSkills: r.matching_skills ? JSON.parse(r.matching_skills) : [],
      missingSkills: r.missing_skills ? JSON.parse(r.missing_skills) : [],
      coverNote: r.cover_note,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  /**
   * Update status of a curated job (e.g. marked as applied, saved, skipped)
   */
  updateCuratedJobStatus(jobId: string, platform: JobPlatform | string, status: 'new' | 'applied' | 'saved' | 'skipped'): void {
    this.db.prepare(`
      UPDATE curated_jobs SET status = ? WHERE job_id = ? AND platform = ?
    `).run(status, jobId, platform);

    if (status === 'applied') {
      const job = this.db.prepare(`SELECT * FROM curated_jobs WHERE job_id = ? AND platform = ?`).get(jobId, platform) as any;
      if (job) {
        this.recordApplication({
          platform: job.platform as JobPlatform,
          jobId: job.job_id,
          jobTitle: job.title,
          company: job.company,
          jobUrl: job.job_url,
          matchScore: job.match_score,
          status: 'applied',
          notes: job.match_summary,
          appliedAt: new Date().toISOString(),
        });
      }
    }
  }

  /**
   * Custom Platforms Management
   */
  addCustomPlatform(name: string, searchUrl: string, loginUrl?: string): CustomPlatformRecord {
    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || `p-${Date.now()}`;
    this.db.prepare(`
      INSERT OR REPLACE INTO custom_platforms (name, slug, search_url, login_url, is_active)
      VALUES (?, ?, ?, ?, 1)
    `).run(name.trim(), slug, searchUrl.trim(), loginUrl ? loginUrl.trim() : null);

    return {
      name: name.trim(),
      slug,
      searchUrl: searchUrl.trim(),
      loginUrl: loginUrl?.trim(),
      isActive: true,
    };
  }

  getCustomPlatforms(): CustomPlatformRecord[] {
    const rows = this.db.prepare(`SELECT * FROM custom_platforms WHERE is_active = 1 ORDER BY name ASC`).all() as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      searchUrl: r.search_url,
      loginUrl: r.login_url,
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
    }));
  }

  getCustomPlatformBySlug(slug: string): CustomPlatformRecord | null {
    const row = this.db.prepare(`SELECT * FROM custom_platforms WHERE slug = ? AND is_active = 1`).get(slug) as any;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      searchUrl: row.search_url,
      loginUrl: row.login_url,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
    };
  }

  deleteCustomPlatform(slug: string): boolean {
    const res = this.db.prepare(`DELETE FROM custom_platforms WHERE slug = ?`).run(slug);
    return res.changes > 0;
  }

  getPlatformCounts(): Record<string, number> {
    const rows = this.db.prepare(`
      SELECT platform, COUNT(*) as count 
      FROM curated_jobs 
      WHERE status != 'skipped' 
      GROUP BY platform
    `).all() as { platform: string; count: number }[];

    const counts: Record<string, number> = {
      all: 0,
      linkedin: 0,
      instahyre: 0,
      naukri: 0,
    };

    let total = 0;
    for (const row of rows) {
      counts[row.platform] = row.count;
      total += row.count;
    }
    counts.all = total;

    return counts;
  }

  hasJob(platform: JobPlatform | string, jobId: string): boolean {
    const row = this.db.prepare(`
      SELECT 1 FROM curated_jobs WHERE platform = ? AND job_id = ?
    `).get(platform, jobId);

    return Boolean(row);
  }

  hasAlreadyApplied(platform: JobPlatform | string, jobId: string): boolean {
    const row = this.db.prepare(`
      SELECT 1 FROM applications WHERE platform = ? AND job_id = ? AND status = 'applied'
    `).get(platform, jobId);

    return Boolean(row);
  }

  recordApplication(record: ApplicationRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO applications (
        platform, job_id, job_title, company, job_url, match_score, status, notes, screenshot_path, applied_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      record.platform,
      record.jobId,
      record.jobTitle,
      record.company,
      record.jobUrl,
      record.matchScore,
      record.status,
      record.notes || null,
      record.screenshotPath || null,
      record.appliedAt || new Date().toISOString()
    );
  }

  getTodayApplicationCount(platform?: JobPlatform): number {
    if (platform) {
      const row = this.db.prepare(`
        SELECT COUNT(*) as count FROM applications 
        WHERE platform = ? AND status = 'applied' AND date(applied_at) = date('now')
      `).get(platform) as { count: number };
      return row?.count || 0;
    }

    const row = this.db.prepare(`
      SELECT COUNT(*) as count FROM applications 
      WHERE status = 'applied' AND date(applied_at) = date('now')
    `).get() as { count: number };
    return row?.count || 0;
  }

  isCompanyBlacklisted(company: string): boolean {
    const clean = company.trim().toLowerCase();
    const row = this.db.prepare(`
      SELECT 1 FROM blacklisted_companies WHERE LOWER(company_name) = ?
    `).get(clean);

    return Boolean(row);
  }

  getRecentApplications(limit: number = 20): ApplicationRecord[] {
    const rows = this.db.prepare(`
      SELECT 
        id, platform, job_id as jobId, job_title as jobTitle, 
        company, job_url as jobUrl, match_score as matchScore, 
        status, notes, screenshot_path as screenshotPath, applied_at as appliedAt
      FROM applications 
      ORDER BY applied_at DESC 
      LIMIT ?
    `).all(limit) as ApplicationRecord[];

    return rows;
  }

  getStats() {
    const totalCurated = (this.db.prepare(`SELECT COUNT(*) as count FROM curated_jobs`).get() as any)?.count || 0;
    const totalApplied = (this.db.prepare(`SELECT COUNT(*) as count FROM applications WHERE status = 'applied'`).get() as any)?.count || 0;
    const totalDryRun = (this.db.prepare(`SELECT COUNT(*) as count FROM applications WHERE status = 'dry_run'`).get() as any)?.count || 0;
    const totalSkipped = (this.db.prepare(`SELECT COUNT(*) as count FROM applications WHERE status = 'skipped'`).get() as any)?.count || 0;
    const totalSaved = (this.db.prepare(`SELECT COUNT(*) as count FROM curated_jobs WHERE status = 'saved'`).get() as any)?.count || 0;
    const appliedToday = this.getTodayApplicationCount();

    return {
      totalCurated,
      totalApplied,
      totalDryRun,
      totalSkipped,
      totalSaved,
      appliedToday,
      dailyQuotaRemaining: Math.max(0, appConfig.maxDailyApplications - appliedToday),
    };
  }

  close() {
    this.db.close();
  }
}

export const jobDb = new JobDatabase();
