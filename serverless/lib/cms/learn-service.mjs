// Owner + public service methods for practice MCQs, mock tests and the blog (migration 0009).
// Mixed into createCmsService (service.mjs). Every owner method authorizes first (`owner`),
// validates second, and the SQL function re-checks owner + current session in its transaction.
// Student practice/mock calls do NOT pass through here: they are Data API RPCs (D18.2).
import { CmsError, uuid } from './validation.mjs';
import {
  ANNOUNCEMENT_STATUSES, BLOG_STATUSES, MOCK_STATUSES, PRACTICE_STATES, announcementInput, blogInput, idList, mcqInput,
  mockAccessInput, mockInput, slugOf, stateInput, versionOf,
} from './learn-validation.mjs';
import { planInput, textField } from './validation.mjs';
import { analyticsRange } from '../analytics.mjs';

export const REVIEW_STATUSES = ['pending', 'published', 'rejected'];
export const FEEDBACK_STATUSES = ['NEW', 'REVIEWED', 'RESOLVED'];

const need = (db, name) => {
  if (typeof db[name] !== 'function') throw new CmsError('NOT_CONFIGURED', 503, 'CMS must be configured');
  return db[name];
};

export const MAX_IMPORT_QUESTIONS = 200;

// D76-5: a placement id is a UUID, or empty / null for "none". Anything else is refused (never silently dropped).
export function placementInput({ subjectId, chapterId }) {
  const one = (v, name) => (v === undefined || v === null || v === '' ? null : uuid(v, name));
  return { subjectId: one(subjectId, 'subjectId'), chapterId: one(chapterId, 'chapterId') };
}

// D85 (0034): a Previous Papers subject edit — a name (1–140 characters) and/or a display position; omitted keeps it.
export function paperSubjectInput(raw, { partial = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CmsError('INVALID_INPUT', 422, 'Invalid subject');
  const title = partial && raw.title === undefined ? null : textField(raw.title, 'subject name');
  let sortOrder = null;
  if (raw.sortOrder !== undefined && raw.sortOrder !== null) {
    if (!Number.isSafeInteger(raw.sortOrder) || Math.abs(raw.sortOrder) > 100000) throw new CmsError('INVALID_INPUT', 422, 'Invalid position');
    sortOrder = raw.sortOrder;
  }
  if (partial && title === null && sortOrder === null) throw new CmsError('INVALID_INPUT', 422, 'Nothing to change');
  return { title, sortOrder };
}

export function learnMethods(owner, db) {
  const call = (name, ...args) => need(db, name)(...args);
  return {
    // ---- D85 (0034): Previous Papers subjects; papers move between them, never deleted with them
    async createPaperSubject(request, raw) {
      await owner(request);
      return call('createPaperSubject', paperSubjectInput(raw).title);
    },
    async updatePaperSubject(request, id, raw) {
      await owner(request);
      const p = paperSubjectInput(raw, { partial: true });
      return call('updatePaperSubject', uuid(id), p.title, p.sortOrder);
    },
    async deletePaperSubject(request, id) {
      await owner(request);
      return call('deletePaperSubject', uuid(id));
    },
    async setPaperSubject(request, id, raw) {
      await owner(request);
      return call('setPaperSubject', uuid(id), versionOf(raw), uuid(raw?.subjectId, 'subjectId'));
    },

    // ---- practice (REQ-CMS-05)
    async practiceList(request, chapterId) {
      await owner(request);
      return call('practiceList', uuid(chapterId, 'chapterId'));
    },
    async createPractice(request, raw) {
      await owner(request);
      return call('createPractice', mcqInput(raw, { kind: 'practice' }));
    },
    async updatePractice(request, id, raw) {
      await owner(request);
      return call('updatePractice', uuid(id), versionOf(raw), mcqInput(raw, { kind: 'practice', partial: true }));
    },
    async setPracticeState(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, PRACTICE_STATES, 'state');
      return call('setPracticeState', uuid(id), s.version, s.value);
    },
    async deletePractice(request, id, versionText) {
      await owner(request);
      return call('deletePractice', uuid(id), versionOf({ version: Number(versionText) }));
    },

    // ---- mock tests (REQ-CMS-06/07, D25.2 item 4)
    async mockList(request) {
      await owner(request);
      return call('mockList');
    },
    async getMock(request, id) {
      await owner(request);
      return call('getMock', uuid(id));
    },
    async createMock(request, raw) {
      await owner(request);
      return call('createMock', mockInput(raw));
    },
    async updateMock(request, id, raw) {
      await owner(request);
      const v = versionOf(raw);
      const { version: _v, ...rest } = raw;
      return call('updateMock', uuid(id), v, mockInput(rest, true));
    },
    async setMockStatus(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, MOCK_STATUSES);
      return call('setMockStatus', uuid(id), s.version, s.value);
    },
    // D76-1 (0030): a whole test (rules, course links, questions) in ONE transaction, optionally published. Every question
    // passes the same validation as one added by hand; the SQL re-checks owner, session and each question.
    async importMock(request, raw) {
      await owner(request);
      const questions = raw && Array.isArray(raw.questions) ? raw.questions : null;
      if (!questions || questions.length < 1 || questions.length > MAX_IMPORT_QUESTIONS) {
        throw new CmsError('INVALID_QUESTIONS', 422, `Between 1 and ${MAX_IMPORT_QUESTIONS} questions`);
      }
      const { questions: _q, publish, subjectId, chapterId, ...rules } = raw;
      return call('importMock', { ...mockInput(rules), ...placementInput({ subjectId, chapterId }),
        questions: questions.map((q) => mcqInput(q, { kind: 'mock' })) }, publish === true);
    },
    // D76-5 (0031): Subject -> Chapter placement (both optional; a chapter implies its subject; null clears).
    async setMockPlacement(request, id, raw) {
      await owner(request);
      const p = placementInput(raw || {});
      return call('setMockPlacement', uuid(id), p.subjectId, p.chapterId);
    },
    async setMockCourses(request, id, raw) {
      await owner(request);
      return call('setMockCourses', uuid(id), idList(raw?.courseIds, 'courseIds'));
    },
    async releaseMockResults(request, id, raw) {
      await owner(request);
      return call('releaseMockResults', uuid(id), versionOf(raw));
    },
    async addMockQuestion(request, mockId, raw) {
      await owner(request);
      return call('addMockQuestion', uuid(mockId, 'mockId'), mcqInput(raw, { kind: 'mock' }));
    },
    async updateMockQuestion(request, id, raw) {
      await owner(request);
      return call('updateMockQuestion', uuid(id), mcqInput(raw, { kind: 'mock', partial: true }));
    },
    async deleteMock(request, id, versionText) {   // D80/D82: any test, attempts included (0033); orders are kept
      await owner(request);
      return call('deleteMock', uuid(id), versionOf({ version: Number(versionText) }));
    },
    async deleteMockQuestion(request, id) {
      await owner(request);
      return call('deleteMockQuestion', uuid(id));
    },
    async reorderMockQuestions(request, mockId, raw) {
      await owner(request);
      return call('reorderMockQuestions', uuid(mockId, 'mockId'), idList(raw?.ids));
    },
    async createMockPlan(request, mockId, raw) {
      await owner(request);
      return call('createMockPlan', uuid(mockId, 'mockId'), planInput(raw));
    },
    async updateMockPlan(request, id, raw) {
      await owner(request);
      return call('updateMockPlan', uuid(id), versionOf(raw), planInput(raw, true));
    },
    async setMockPlanArchived(request, id, raw) {
      await owner(request);
      if (typeof raw?.archived !== 'boolean') throw new CmsError('INVALID_INPUT', 422, 'Invalid archived flag');
      return call('setMockPlanArchived', uuid(id), versionOf(raw), raw.archived);
    },
    async studentMockAccess(request, studentId) {
      await owner(request);
      return call('studentMockAccess', uuid(studentId, 'studentId'));
    },
    async changeMockAccess(request, studentId, raw) {
      await owner(request);
      const sid = uuid(studentId, 'studentId');
      const a = mockAccessInput(raw);
      return a.action === 'grant' ? call('grantMockAccess', sid, a) : call('revokeMockAccess', sid, a);
    },

    // ---- blog (REQ-WEB-05, REQ-CMS-08)
    async blogList(request) {
      await owner(request);
      return call('blogList');
    },
    async createBlog(request, raw) {
      await owner(request);
      return call('createBlog', blogInput(raw));
    },
    async updateBlog(request, id, raw) {
      await owner(request);
      const v = versionOf(raw);
      const { version: _v, ...rest } = raw;
      return call('updateBlog', uuid(id), v, blogInput(rest, true));
    },
    async setBlogStatus(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, BLOG_STATUSES);
      return call('setBlogStatus', uuid(id), s.version, s.value);
    },
    async deleteBlog(request, id, versionText) {
      await owner(request);
      return call('deleteBlog', uuid(id), versionOf({ version: Number(versionText) }));
    },

    // ---- announcements (D36-1, migration 0015)
    async announcementList(request) {
      await owner(request);
      return call('announcementList');
    },
    async createAnnouncement(request, raw) {
      await owner(request);
      return call('createAnnouncement', announcementInput(raw));
    },
    async updateAnnouncement(request, id, raw) {
      await owner(request);
      const v = versionOf(raw);
      const { version: _v, ...rest } = raw;
      return call('updateAnnouncement', uuid(id), v, announcementInput(rest, true));
    },
    async setAnnouncementStatus(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, ANNOUNCEMENT_STATUSES);
      return call('setAnnouncementStatus', uuid(id), s.version, s.value);
    },
    async deleteAnnouncement(request, id, versionText) {
      await owner(request);
      return call('deleteAnnouncement', uuid(id), versionOf({ version: Number(versionText) }));
    },

    // ---- owner analytics + moderation (REQ-ANALYTICS-01, D38-11; migration 0017)
    async ownerAnalytics(request, from, to) {
      await owner(request);
      const r = analyticsRange(from, to);
      return call('ownerAnalytics', r.from, r.to);
    },
    async setReviewStatus(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, REVIEW_STATUSES);
      return call('setReviewStatus', uuid(id), s.version, s.value);
    },
    async setFeedbackStatus(request, id, raw) {
      await owner(request);
      const s = stateInput(raw, FEEDBACK_STATUSES);
      return call('setFeedbackStatus', uuid(id), s.version, s.value);
    },
    /** Opted-in visitor beacon (no session); `payload` is already validated by analyticsBatch(). */
    async analyticsIngest(payload) {
      return call('analyticsIngest', payload);
    },
    async publicReviews(courseId) {
      const out = await call('publicReviews', uuid(courseId, 'course'));
      if (!out) throw new CmsError('NOT_FOUND', 404, 'Not found');
      return out;
    },

    // ---- public (no session; D22.1 edge cache). A missing post is a 404 (never cached).
    async publicAnnouncements() {
      const out = await call('publicAnnouncements');
      return { announcements: Array.isArray(out) ? out : [] };
    },
    async publicMocks() {
      const out = await call('publicMocks');
      return { mocks: Array.isArray(out?.mocks) ? out.mocks : [] };
    },
    async publicBlogList() {
      const out = await call('publicBlogList');
      return Array.isArray(out) ? out : [];
    },
    async publicBlogPost(slug) {
      const post = await call('publicBlogPost', slugOf(slug));
      if (!post) throw new CmsError('NOT_FOUND', 404, 'Not found');
      return post;
    },
  };
}
