import { jobDb } from './db/database.js';

console.log('Seeding initial curated jobs...');

jobDb.saveCuratedJob({
  platform: 'linkedin',
  jobId: 'li-razorpay-backend-101',
  title: 'Senior Backend Developer (Node.js & TypeScript)',
  company: 'Razorpay',
  location: 'Bengaluru / Hybrid',
  experience: '4-6 years',
  jobUrl: 'https://www.linkedin.com/jobs/search/?keywords=Node.js%20Developer%20Razorpay',
  description: 'Building high-throughput payment microservices in Node.js, TypeScript, PostgreSQL, and Redis. 4+ years of relevant experience.',
  matchScore: 94,
  matchSummary: 'Devanand is an exceptional match with 4 years specializing in Node.js, TypeScript, microservices architecture, and PostgreSQL.',
  matchingSkills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'REST APIs', 'Docker'],
  missingSkills: ['Payment Gateway domain'],
  coverNote: 'Dear Razorpay Hiring Team,\n\nWith 4 years of experience building high-performance backend systems in Node.js and TypeScript, I am eager to apply for the Senior Backend Developer position. My expertise in scalable microservices, PostgreSQL, and clean APIs directly complements Razorpay\'s infrastructure. I can transition within a 45-day notice period. Thank you for your time, and I look forward to connecting.\n\nBest regards,\nDevanand Giri',
  status: 'new'
});

jobDb.saveCuratedJob({
  platform: 'instahyre',
  jobId: 'insta-swiggy-api-202',
  title: 'Backend Engineer - Scalable APIs',
  company: 'Swiggy',
  location: 'Bengaluru / Hybrid',
  experience: '3-6 years',
  jobUrl: 'https://www.instahyre.com/candidate/opportunities/',
  description: 'Looking for a Backend Engineer skilled in Node.js, Express, MongoDB, and AWS to scale distributed order fulfillment services.',
  matchScore: 92,
  matchSummary: 'High alignment with candidate profile. 4 years in backend, strong Node.js, Express, MongoDB, and cloud infrastructure experience.',
  matchingSkills: ['Node.js', 'Express', 'MongoDB', 'AWS', 'REST APIs'],
  missingSkills: ['Event-driven Kafka streaming'],
  coverNote: 'Dear Swiggy Hiring Team,\n\nI am writing to express my strong interest in the Backend Engineer role. Having spent 4 years designing high-throughput REST APIs with Node.js and MongoDB, I am confident in my ability to contribute to Swiggy\'s fast-moving platform. I am based in Bengaluru and available within 45 days. Thank you for considering my profile.\n\nBest regards,\nDevanand Giri',
  status: 'new'
});

jobDb.saveCuratedJob({
  platform: 'naukri',
  jobId: 'naukri-phonepe-node-303',
  title: 'Node.js Backend Developer',
  company: 'PhonePe',
  location: 'Bengaluru, India',
  experience: '4-7 years',
  jobUrl: 'https://www.naukri.com/it-jobs?k=PhonePe%20Node.js%20Developer',
  description: 'PhonePe is hiring Backend Developers with hands-on Node.js, TypeScript, database optimization, and high availability systems.',
  matchScore: 90,
  matchSummary: 'Strong match with 4 years in Node.js backend development, relational databases, and clean architecture practices.',
  matchingSkills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Git', 'Linux'],
  missingSkills: ['Large scale distributed caching'],
  coverNote: 'Dear PhonePe Team,\n\nWith 4 years of core backend engineering experience using Node.js, TypeScript, and relational databases, I would love to contribute to PhonePe\'s technology team. My background in building clean, resilient APIs aligns well with your team\'s standards. Available on a 45-day notice period.\n\nBest regards,\nDevanand Giri',
  status: 'new'
});

console.log('✔ Successfully seeded initial jobs into curated feed!');

