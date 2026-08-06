/**
 * Fixture corpus for the classification pipeline.
 *
 * The point of this file is that the prefilter, matcher and transition rules can
 * be developed and tested with no Gmail connection and no Google Cloud project.
 * It deliberately includes the hard cases:
 *
 *   - ATS mail whose subject carries almost no vocabulary ("Update on your
 *     candidacy") — the case a keyword filter misses.
 *   - Near-miss noise that a keyword filter waves through: a hiring-trends
 *     newsletter, a LinkedIn job-alert digest, a conference invite.
 *   - A colleague's email that merely mentions an interview.
 */

export type EmailFixture = {
  id: string
  threadId: string
  from: string
  subject: string
  snippet: string
  body: string
  receivedAt: string
  headers?: Record<string, string>
  labelIds?: string[]
  /** What the prefilter must decide. */
  expectPrefilter: boolean
  /** What Stage B should extract, for classifier evaluation. */
  expectCategory:
    | 'CONFIRMATION'
    | 'INTERVIEW_INVITE'
    | 'REJECTION'
    | 'OFFER'
    | 'RECRUITER_OUTREACH'
    | 'IGNORE'
  expectCompany: string | null
  /** Why this fixture is in the corpus. */
  note: string
}

export const EMAIL_FIXTURES: EmailFixture[] = [
  // -------------------------------------------------------------------------
  // Should pass the prefilter
  // -------------------------------------------------------------------------
  {
    id: 'msg-confirm-greenhouse',
    threadId: 'thread-techcorp-senior',
    from: 'TechCorp via Greenhouse <no-reply@greenhouse.io>',
    subject: 'Thank you for applying to TechCorp',
    snippet:
      'Thanks for your interest in the Senior Frontend Engineer role. We have received your application and will be in touch.',
    body: `Hi Burhan,\n\nThanks for applying to the Senior Frontend Engineer position at TechCorp. We have received your application and our team is reviewing it.\n\nWe will be in touch within two weeks.\n\n— The TechCorp Recruiting Team`,
    receivedAt: '2026-07-16T09:14:00Z',
    headers: { From: 'TechCorp via Greenhouse <no-reply@greenhouse.io>', 'List-Unsubscribe': '<mailto:u@greenhouse.io>' },
    expectPrefilter: true,
    expectCategory: 'CONFIRMATION',
    expectCompany: 'TechCorp',
    note: 'Bulk-sent ATS mail. Has List-Unsubscribe, so the bulk rule must not drop it.',
  },
  {
    id: 'msg-interview-invite',
    threadId: 'thread-techcorp-senior',
    from: 'Dana Reyes <dana.reyes@techcorp.com>',
    subject: 'Next steps — Senior Frontend Engineer',
    snippet:
      'We would love to move forward. Could you share your availability for a 45 minute technical screen next week?',
    body: `Hi Burhan,\n\nGood news — the team enjoyed your application and we would like to move forward with a technical screen.\n\nCould you share your availability for 45 minutes next week?\n\nBest,\nDana Reyes\nTechCorp`,
    receivedAt: '2026-07-28T14:02:00Z',
    headers: { From: 'Dana Reyes <dana.reyes@techcorp.com>' },
    expectPrefilter: true,
    expectCategory: 'INTERVIEW_INVITE',
    expectCompany: 'TechCorp',
    note: 'Reply in the confirmation thread — the thread signal should resolve this outright.',
  },
  {
    id: 'msg-rejection-sparse',
    threadId: 'thread-stark-react',
    from: 'Stark Industries <careers@stark.example.com>',
    subject: 'Update on your candidacy',
    snippet: 'After careful consideration we have decided not to proceed with your application.',
    body: `Dear Burhan,\n\nThank you for taking the time to interview with us for the Senior React Engineer role.\n\nAfter careful consideration, we have decided not to proceed with your application at this time. We were impressed by your background and encourage you to apply for future openings.\n\nRegards,\nStark Industries Talent Team`,
    receivedAt: '2026-07-19T17:41:00Z',
    headers: { From: 'Stark Industries <careers@stark.example.com>' },
    expectPrefilter: true,
    expectCategory: 'REJECTION',
    expectCompany: 'Stark Industries',
    note: 'Subject carries almost no vocabulary — the phrase list must catch the body wording.',
  },
  {
    id: 'msg-rejection-euphemism',
    threadId: 'thread-wayne-platform',
    from: 'Wayne Enterprises <no-reply@myworkday.com>',
    subject: 'Your application to Wayne Enterprises',
    snippet:
      'We have moved forward with other candidates for the Frontend Platform Engineer position.',
    body: `Hello,\n\nThank you for your interest in Wayne Enterprises. We have decided to move forward with other candidates for the Frontend Platform Engineer position.\n\nWe appreciate your time.\n\nWayne Enterprises`,
    receivedAt: '2026-07-07T08:00:00Z',
    headers: { From: 'Wayne Enterprises <no-reply@myworkday.com>' },
    expectPrefilter: true,
    expectCategory: 'REJECTION',
    expectCompany: 'Wayne Enterprises',
    note: 'Contains "move forward", which reads positive out of context. Stage B must not mistake it for progress.',
  },
  {
    id: 'msg-offer',
    threadId: 'thread-globex-offer',
    from: 'Priya Nair <priya@globex.com>',
    subject: 'Offer — Frontend Engineer at Globex',
    snippet: 'We are pleased to offer you the Frontend Engineer position. Details attached.',
    body: `Hi Burhan,\n\nWe are pleased to offer you the Frontend Engineer position at Globex Corporation, at a base salary of $135,000.\n\nPlease review the attached offer letter and let us know by the end of the month.\n\nCongratulations!\nPriya Nair`,
    receivedAt: '2026-08-04T11:30:00Z',
    headers: { From: 'Priya Nair <priya@globex.com>' },
    expectPrefilter: true,
    expectCategory: 'OFFER',
    expectCompany: 'Globex Corporation',
    note: 'Direct corporate sender — the domain is the reliable company signal here.',
  },
  {
    id: 'msg-recruiter-outreach',
    threadId: 'thread-outreach-hooli',
    from: 'Sam Okafor <sam.okafor@hooli.example.com>',
    subject: 'Frontend role at Hooli — open to a chat?',
    snippet:
      'I came across your profile and thought you might be a great fit for an open role on our growth team.',
    body: `Hi Burhan,\n\nI came across your profile and wanted to reach out about an open Frontend Engineer role on the Hooli growth team.\n\nWould you be open to a short chat this week?\n\nSam Okafor\nTechnical Recruiter, Hooli`,
    receivedAt: '2026-08-01T10:05:00Z',
    headers: { From: 'Sam Okafor <sam.okafor@hooli.example.com>' },
    expectPrefilter: true,
    expectCategory: 'RECRUITER_OUTREACH',
    expectCompany: 'Hooli',
    note: 'Inbound outreach, not an application the user made — must never change a status.',
  },
  {
    id: 'msg-assessment',
    threadId: 'thread-acme-ts',
    from: 'Acme <no-reply@ashbyhq.com>',
    subject: 'Your coding exercise for Acme',
    snippet: 'Please complete the take-home exercise within five days.',
    body: `Hi,\n\nAs the next step in your application for the TypeScript Engineer role at Acme GmbH, please complete the attached take-home coding exercise within five days.\n\nGood luck!\nAcme Hiring Team`,
    receivedAt: '2026-08-02T09:00:00Z',
    headers: { From: 'Acme <no-reply@ashbyhq.com>' },
    expectPrefilter: true,
    expectCategory: 'INTERVIEW_INVITE',
    expectCompany: 'Acme',
    note: 'An assessment is progress — should read as INTERVIEW_INVITE, not a bare notification.',
  },
  {
    id: 'msg-interview-lever',
    threadId: 'thread-northwind-fe',
    from: 'Northwind Systems via Lever <no-reply@hire.lever.co>',
    subject: 'Interview invitation — Northwind Systems',
    snippet: 'We would like to invite you to a first-round interview.',
    body: `Hello Burhan,\n\nWe would like to invite you to a first round interview for the Frontend Engineer role at Northwind Systems.\n\nPlease pick a slot using the link below.\n\nNorthwind Systems Recruiting`,
    receivedAt: '2026-08-03T13:20:00Z',
    headers: { From: 'Northwind Systems via Lever <no-reply@hire.lever.co>' },
    expectPrefilter: true,
    expectCategory: 'INTERVIEW_INVITE',
    expectCompany: 'Northwind Systems',
    note: 'Company must come from the display name — hire.lever.co says nothing about the employer. Also guards against confusion with Northwind Solutions.',
  },

  // -------------------------------------------------------------------------
  // Near-miss noise — should NOT pass, or must not become a status change
  // -------------------------------------------------------------------------
  {
    id: 'msg-noise-newsletter',
    threadId: 'thread-noise-1',
    from: 'Frontend Focus <newsletter@frontendfoo.example.com>',
    subject: 'This week in frontend: hiring trends, React 20, and more',
    snippet:
      'The hiring market is shifting — what recruiters are looking for in 2026. Plus a webinar on React 20.',
    body: `This week in frontend...\n\n• Hiring trends: what recruiters want in 2026\n• React 20 release candidate\n• Upcoming webinar\n\nUnsubscribe at any time.`,
    receivedAt: '2026-08-05T06:00:00Z',
    headers: {
      From: 'Frontend Focus <newsletter@frontendfoo.example.com>',
      'List-Unsubscribe': '<mailto:unsub@frontendfoo.example.com>',
      'List-Id': 'frontend-focus.frontendfoo.example.com',
    },
    expectPrefilter: false,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'The critical near-miss: contains "hiring", "recruiters", "webinar". A keyword-only filter passes this.',
  },
  {
    id: 'msg-noise-job-alert',
    threadId: 'thread-noise-2',
    from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
    subject: '12 new jobs for Frontend Engineer',
    snippet: 'Jobs you may be interested in: Frontend Engineer at 12 companies hiring now.',
    body: `12 new jobs matching your search\n\nFrontend Engineer — various companies\n\nSee all jobs. Unsubscribe from job alerts.`,
    receivedAt: '2026-08-05T07:00:00Z',
    headers: {
      From: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
      'List-Unsubscribe': '<mailto:unsub@linkedin.com>',
    },
    expectPrefilter: false,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'High volume, and from a job-board domain that the ATS rule would otherwise wave through. Needs its own rule.',
  },
  {
    id: 'msg-noise-colleague',
    threadId: 'thread-noise-3',
    from: 'Alex Kim <alex@friendsdomain.example.com>',
    subject: 'Re: dinner Thursday',
    snippet:
      'Can we push to Friday? I have an interview Thursday evening and will be wiped out after.',
    body: `Hey,\n\nCan we push dinner to Friday? I have an interview Thursday evening and I will be wiped out.\n\nAlex`,
    receivedAt: '2026-08-04T19:00:00Z',
    headers: { From: 'Alex Kim <alex@friendsdomain.example.com>' },
    expectPrefilter: true,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'Passes the prefilter on the word "interview" — this is exactly what Stage A exists to catch.',
  },
  {
    id: 'msg-noise-conference',
    threadId: 'thread-noise-4',
    from: 'ReactConf <hello@reactconf.example.com>',
    subject: 'Your ticket application for ReactConf 2026',
    snippet: 'We have received your application for a diversity scholarship ticket.',
    body: `Thanks for applying for a ReactConf 2026 scholarship ticket. We have received your application and will let you know by September.`,
    receivedAt: '2026-08-03T12:00:00Z',
    headers: { From: 'ReactConf <hello@reactconf.example.com>' },
    expectPrefilter: true,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'An "application" that is not a job application. Prefilter cannot tell; Stage A must.',
  },
  {
    id: 'msg-noise-marketing',
    threadId: 'thread-noise-5',
    from: 'DevTools Pro <sales@devtools.example.com>',
    subject: 'Limited time: 40% off DevTools Pro',
    snippet: 'Sale ends Friday. Upgrade now and get a free trial of our hiring analytics add-on.',
    body: `Limited time offer — 40% discount on DevTools Pro. Sale ends Friday. Upgrade now.`,
    receivedAt: '2026-08-02T08:00:00Z',
    headers: {
      From: 'DevTools Pro <sales@devtools.example.com>',
      'List-Unsubscribe': '<mailto:unsub@devtools.example.com>',
    },
    expectPrefilter: false,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'Contains "offer" and "hiring". Bulk header plus marketing vocabulary must drop it.',
  },
  {
    id: 'msg-noise-receipt',
    threadId: 'thread-noise-6',
    from: 'Acme Billing <billing@acme-billing.example.com>',
    subject: 'Your invoice is ready',
    snippet: 'Invoice #4471 for August is now available in your account.',
    body: `Your invoice #4471 for August is ready. View it in your account dashboard.`,
    receivedAt: '2026-08-01T05:00:00Z',
    headers: { From: 'Acme Billing <billing@acme-billing.example.com>' },
    expectPrefilter: false,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'Ordinary transactional mail with no application vocabulary at all — the common case.',
  },
  {
    id: 'msg-noise-spam',
    threadId: 'thread-noise-7',
    from: 'Career Coach <spam@spammy.example.com>',
    subject: 'Get hired fast — resume review for $9',
    snippet: 'Our recruiters will review your resume and get you interviews fast.',
    body: `Get hired fast! Our recruiters review your resume and land you interviews.`,
    receivedAt: '2026-07-30T03:00:00Z',
    headers: { From: 'Career Coach <spam@spammy.example.com>' },
    labelIds: ['SPAM'],
    expectPrefilter: false,
    expectCategory: 'IGNORE',
    expectCompany: null,
    note: 'Dense with positive keywords, but Gmail already flagged it as spam.',
  },
]

export const PASSING_FIXTURES = EMAIL_FIXTURES.filter((fixture) => fixture.expectPrefilter)
export const BLOCKED_FIXTURES = EMAIL_FIXTURES.filter((fixture) => !fixture.expectPrefilter)
