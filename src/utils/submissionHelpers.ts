import { Submission } from '../types';

export function getSubmissionStudentKey(sub: Pick<Submission, 'regNo' | 'studentEmail'>): string {
  const reg = (sub.regNo || '').trim().toUpperCase();
  if (reg) return reg;
  return (sub.studentEmail || '').trim().toUpperCase();
}

/**
 * Identify the latest official "Submit Code" submission ID for each (student, exercise).
 * Submissions in state/sheet are ordered newest-first; when full ISO timestamps exist,
 * newer timestamps win and array order breaks ties.
 */
export function getLatestOfficialSubmitIds(submissions: Submission[]): Set<string> {
  const latestMap = new Map<string, { id: string; timeMs: number | null; index: number }>();

  submissions.forEach((sub, index) => {
    if (sub.submissionType === 'RUN') return;
    const stuKey = getSubmissionStudentKey(sub);
    const exKey = (sub.exerciseId || '').trim().toUpperCase();
    if (!stuKey || !exKey) return;

    const mapKey = `${stuKey}::${exKey}`;
    const parsedTime =
      sub.timestamp && /\d{4}-\d{2}-\d{2}/.test(sub.timestamp) ? Date.parse(sub.timestamp) : NaN;
    const timeMs = Number.isFinite(parsedTime) ? parsedTime : null;

    const existing = latestMap.get(mapKey);
    if (!existing) {
      latestMap.set(mapKey, { id: sub.id, timeMs, index });
      return;
    }

    if (timeMs !== null && existing.timeMs !== null) {
      if (timeMs > existing.timeMs) {
        latestMap.set(mapKey, { id: sub.id, timeMs, index });
      }
    }
    // Otherwise array is already newest-first, so keep the earlier index
  });

  return new Set(Array.from(latestMap.values()).map((entry) => entry.id));
}
