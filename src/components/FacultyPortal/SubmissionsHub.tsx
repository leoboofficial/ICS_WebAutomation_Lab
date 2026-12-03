import React, { useState, useMemo } from 'react';
import {
  AssessmentType,
  DEFAULT_RUBRIC_CONFIG,
  DynamicRubricConfig,
  Submission,
  Exercise,
  StudentLabRecordSubmission,
  StudentRecord,
  User,
  Violation,
  LoginAuditRecord,
} from '../../types';
import {
  FileCode,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Search,
  Download,
  Terminal,
  Eye,
  Check,
  RotateCcw,
  FileSpreadsheet,
  X,
  Mail,
  Laptop,
  Award,
  Send,
  History,
} from 'lucide-react';
import { JavaRunnerService } from '../../services/javaRunner';
import { ExportResultsModal } from './ExportResultsModal';
import { exportConsolidatedMarksheetCSV } from '../../utils/exportUtils';
import { getLatestOfficialSubmitIds, getSubmissionStudentKey } from '../../utils/submissionHelpers';
import { RubricEvaluationModal } from './RubricEvaluationModal';

interface SubmissionsHubProps {
  submissions: Submission[];
  exercises: Exercise[];
  students?: StudentRecord[];
  violations?: Violation[];
  loginAudit?: LoginAuditRecord[];
  evaluations?: StudentLabRecordSubmission[];
  currentUser?: User;
  rubricConfig?: DynamicRubricConfig;
  onSaveEvaluation?: (evaluation: StudentLabRecordSubmission) => void;
}

export const SubmissionsHub: React.FC<SubmissionsHubProps> = ({
  submissions,
  exercises,
  students = [],
  violations = [],
  loginAudit = [],
  evaluations = [],
  currentUser,
  rubricConfig,
  onSaveEvaluation,
}) => {
  const [selectedSub, setSelectedSub] = useState<Submission | null>(null);
  const [filterExercise, setFilterExercise] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [submissionScope, setSubmissionScope] = useState<'ALL' | 'SUBMIT_ONLY' | 'HISTORY_ONLY'>('ALL');
  const [search, setSearch] = useState('');
  const [showExportModal, setShowExportModal] = useState(false);
  const [reTesting, setReTesting] = useState(false);
  const [reTestFeedback, setReTestFeedback] = useState<string | null>(null);
  const [evalTarget, setEvalTarget] = useState<{
    record: StudentLabRecordSubmission;
    evalMode: AssessmentType;
    focusedExerciseId: string;
  } | null>(null);

  const latestOfficialSubmitIds = useMemo(
    () => getLatestOfficialSubmitIds(submissions),
    [submissions]
  );

  const evaluationLookup = useMemo(() => {
    const map = new Map<string, StudentLabRecordSubmission>();
    evaluations.forEach((ev) => {
      const mode: AssessmentType = ev.assessmentType === 'ESE' ? 'ESE' : 'LAB';
      const key = `${(ev.regNo || ev.studentEmail || '').trim().toUpperCase()}::${mode}`;
      map.set(key, ev);
    });
    return map;
  }, [evaluations]);

  const openEvaluateForSubmission = (sub: Submission) => {
    if (!onSaveEvaluation || !currentUser) return;
    const evalMode: AssessmentType = sub.assessmentType === 'ESE' ? 'ESE' : 'LAB';
    const stuKey = getSubmissionStudentKey(sub);
    const existing = evaluationLookup.get(`${stuKey}::${evalMode}`);
    const modeExercises = exercises.filter(
      (ex) => (ex.assessmentType === 'ESE' ? 'ESE' : 'LAB') === evalMode
    );
    const modeExerciseIds = new Set(modeExercises.map((e) => e.id));
    const stuSubs = submissions.filter(
      (item) =>
        getSubmissionStudentKey(item) === stuKey &&
        item.submissionType !== 'RUN' &&
        ((item.assessmentType === 'ESE' ? 'ESE' : 'LAB') === evalMode ||
          modeExerciseIds.has(item.exerciseId))
    );
    const stuViolations = violations.filter(
      (v) => (v.regNo || v.studentEmail || '').trim().toUpperCase() === stuKey
    );
    const rosterStu = students.find(
      (st) => st.regNo.trim().toUpperCase() === stuKey
    );
    const passedCount = modeExercises.filter((ex) =>
      stuSubs.some((st) => st.exerciseId === ex.id && st.score === 100)
    ).length;

    const record: StudentLabRecordSubmission = existing || {
      id: `REC_AUTO_${evalMode}_${stuKey}`,
      timestamp: sub.timestamp,
      assessmentType: evalMode,
      studentEmail: sub.studentEmail,
      personalEmail: sub.personalEmail || '',
      deviceId: sub.deviceId || '',
      multiStudentAlert: sub.multiStudentAlert || '',
      regNo: (sub.regNo || stuKey).trim().toUpperCase(),
      studentName: sub.studentName || rosterStu?.name || `Student ${stuKey}`,
      completedExercisesCount: passedCount,
      totalExercisesCount: modeExercises.length,
      antiCheatingViolationsCount: stuViolations.length,
      status: 'PENDING_EVALUATION',
      isVerifiedAndApproved: false,
    };

    setEvalTarget({
      record,
      evalMode,
      focusedExerciseId: sub.exerciseId,
    });
  };

  const proxyLookup = useMemo(() => {
    const mailToRegs = new Map<string, Set<string>>();
    const devToRegs = new Map<string, Set<string>>();
    const track = (reg?: string, mail?: string, dev?: string) => {
      const r = (reg || '').trim().toUpperCase();
      if (!r) return;
      const m = (mail || '').trim().toLowerCase();
      const d = (dev || '').trim();
      if (m) {
        if (!mailToRegs.has(m)) mailToRegs.set(m, new Set());
        mailToRegs.get(m)!.add(r);
      }
      if (d && d !== 'UNKNOWN') {
        if (!devToRegs.has(d)) devToRegs.set(d, new Set());
        devToRegs.get(d)!.add(r);
      }
    };
    loginAudit.forEach((a) => track(a.regNo, a.personalEmail, a.deviceId));
    submissions.forEach((s) => track(s.regNo, s.personalEmail, s.deviceId));
    return { mailToRegs, devToRegs };
  }, [loginAudit, submissions]);

  const getProxyWarning = (s: Submission): string => {
    const r = (s.regNo || '').trim().toUpperCase();
    const shared = new Set<string>();
    const m = (s.personalEmail || '').trim().toLowerCase();
    const d = (s.deviceId || '').trim();
    if (m && proxyLookup.mailToRegs.has(m)) {
      proxyLookup.mailToRegs.get(m)!.forEach((reg) => {
        if (reg !== r) shared.add(reg);
      });
    }
    if (d && proxyLookup.devToRegs.has(d)) {
      proxyLookup.devToRegs.get(d)!.forEach((reg) => {
        if (reg !== r) shared.add(reg);
      });
    }
    if (shared.size > 0) {
      return `Shared with RegNo(s): ${Array.from(shared).join(', ')}`;
    }
    return s.multiStudentAlert || '';
  };

  const filtered = submissions.filter((s) => {
    const isOfficial = latestOfficialSubmitIds.has(s.id);
    if (submissionScope === 'SUBMIT_ONLY' && !isOfficial) return false;
    if (submissionScope === 'HISTORY_ONLY' && isOfficial) return false;
    const matchesEx = filterExercise === 'ALL' || s.exerciseId === filterExercise;
    const matchesStat = filterStatus === 'ALL' || s.status === filterStatus;
    const matchesSearch =
      s.studentEmail.toLowerCase().includes(search.toLowerCase()) ||
      (s.personalEmail && s.personalEmail.toLowerCase().includes(search.toLowerCase())) ||
      (s.deviceId && s.deviceId.toLowerCase().includes(search.toLowerCase())) ||
      s.regNo.toLowerCase().includes(search.toLowerCase()) ||
      (s.studentName && s.studentName.toLowerCase().includes(search.toLowerCase()));
    return matchesEx && matchesStat && matchesSearch;
  });

  const handleReTest = async () => {
    if (!selectedSub) return;
    const ex = exercises.find((e) => e.id === selectedSub.exerciseId);
    if (!ex) return;
    setReTesting(true);
    setReTestFeedback(null);
    const pubRes = await JavaRunnerService.execute(selectedSub.code, ex.publicInput, ex.publicOutput);
    const privRes = await JavaRunnerService.execute(selectedSub.code, ex.privateInput, ex.privateOutput);
    setReTesting(false);
    setReTestFeedback(
      `Re-Evaluation Result: Public=${pubRes.passed ? 'PASS' : 'FAIL'}, Private=${
        privRes.passed ? 'PASS' : 'FAIL'
      }`
    );
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'ALL TEST CASES PASSED':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-fit">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> 100/100 Passed
          </span>
        );
      case 'PARTIAL PASS':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1 w-fit">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> 50/100 Partial
          </span>
        );
      case 'COMPILATION ERROR':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200 flex items-center gap-1 w-fit">
            <Terminal className="w-3.5 h-3.5 text-purple-600" /> Compile Error
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1 w-fit">
            <XCircle className="w-3.5 h-3.5 text-rose-600" /> 0/100 Failed
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Student Submissions & Evaluation</h2>
          <p className="text-xs text-slate-500">
            Official records from the Google Sheet Submissions tab with code inspection & automated grading.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => exportConsolidatedMarksheetCSV(students, submissions, exercises, violations)}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 border border-slate-200 shadow-xs transition"
            title="Download consolidated student marksheet CSV"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Marksheet (CSV)</span>
          </button>
          <button
            onClick={() => setShowExportModal(true)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-2 shadow-xs transition"
          >
            <Download className="w-4 h-4 text-white" />
            <span>Export Results...</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by student name, registration number, or email..."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:bg-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={filterExercise}
              onChange={(e) => setFilterExercise(e.target.value)}
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
            >
              <option value="ALL">All Exercises</option>
              {exercises.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.id} - {ex.title}
                </option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="ALL TEST CASES PASSED">All Passed</option>
              <option value="PARTIAL PASS">Partial Pass</option>
              <option value="FAILED">Failed</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubmissionScope('ALL')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                submissionScope === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Submissions ({submissions.length})
            </button>
            <button
              type="button"
              onClick={() => setSubmissionScope('SUBMIT_ONLY')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                submissionScope === 'SUBMIT_ONLY'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              }`}
            >
              <Send className="w-3 h-3" />
              <span>Submit Code (Ready to Evaluate: {latestOfficialSubmitIds.size})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubmissionScope('HISTORY_ONLY')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                submissionScope === 'HISTORY_ONLY'
                  ? 'bg-slate-700 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <History className="w-3 h-3" />
              <span>
                Remaining / Earlier Attempts ({Math.max(0, submissions.length - latestOfficialSubmitIds.size)})
              </span>
            </button>
          </div>
          <span className="text-[11px] text-slate-500">
            Latest <strong>Submit Code</strong> per student &amp; exercise gets <strong>Evaluate + View Code</strong>; remaining attempts get <strong>View Code</strong>.
          </span>
        </div>
      </div>

      {/* Submissions Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase font-semibold text-[11px] border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Timestamp & ID</th>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Exercise</th>
                <th className="py-3 px-4">Evaluation Status</th>
                <th className="py-3 px-4">Score</th>
                <th className="py-3 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No submissions found matching criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const proxyWarn = getProxyWarning(s);
                  const isOfficialSubmit = latestOfficialSubmitIds.has(s.id);
                  const evalMode: AssessmentType = s.assessmentType === 'ESE' ? 'ESE' : 'LAB';
                  const existingEval = evaluationLookup.get(
                    `${getSubmissionStudentKey(s)}::${evalMode}`
                  );
                  const isAlreadyApproved = Boolean(
                    existingEval &&
                      (existingEval.isVerifiedAndApproved ||
                        existingEval.status === 'EVALUATED_APPROVED' ||
                        existingEval.status === 'APPROVED')
                  );
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                        <div>{s.timestamp}</div>
                        <span className="text-[10px] text-slate-400">{s.id}</span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{s.studentName || s.studentEmail}</div>
                        <div className="font-mono text-[11px] text-indigo-600">{s.regNo}</div>
                        {s.personalEmail && (
                          <div className="font-mono text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Mail className="w-2.5 h-2.5 text-slate-400" /> {s.personalEmail}
                          </div>
                        )}
                        {proxyWarn && (
                          <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-bold">
                            <AlertTriangle className="w-2.5 h-2.5 text-rose-600" /> {proxyWarn}
                          </span>
                        )}
                      </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800">{s.exerciseTitle || s.exerciseId}</div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] font-mono text-slate-400">{s.exerciseId}</span>
                        {isOfficialSubmit ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                            <Send className="w-2.5 h-2.5" /> Submit Code
                          </span>
                        ) : s.submissionType === 'RUN' ? (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            Practice Run
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            Earlier Attempt
                          </span>
                        )}
                      </div>
                      {s.qualityArtifact && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              s.qualityArtifact.qualityScore >= 85
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            Quality: {s.qualityArtifact.qualityScore}/100
                          </span>
                          {s.qualityArtifact.peerReview?.overallVerdict && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200">
                              Review: {s.qualityArtifact.peerReview.overallVerdict}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">{getStatusBadge(s.status)}</td>
                    <td className="py-3 px-4 font-bold text-slate-900 text-sm">
                      <span className={s.score === 100 ? 'text-emerald-600' : s.score > 0 ? 'text-amber-600' : 'text-rose-600'}>
                        {s.score}
                      </span>
                      <span className="text-slate-400 font-normal text-xs">/100</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => {
                            setSelectedSub(s);
                            setReTestFeedback(null);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Code
                        </button>
                        {isOfficialSubmit && onSaveEvaluation && currentUser && (
                          <button
                            onClick={() => openEvaluateForSubmission(s)}
                            className={`px-3 py-1.5 rounded-lg text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition ${
                              isAlreadyApproved
                                ? 'bg-emerald-600 hover:bg-emerald-700'
                                : 'bg-indigo-600 hover:bg-indigo-700'
                            }`}
                            title={
                              isAlreadyApproved
                                ? 'View code & re-grade student rubric evaluation'
                                : 'Evaluate this Submit Code submission with rubric & code view'
                            }
                          >
                            <Award className="w-3.5 h-3.5" />
                            <span>{isAlreadyApproved ? 'Re-Grade' : 'Evaluate'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Code Inspection & Test Details Modal */}
      {selectedSub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto shadow-2xl text-slate-900">
            <div className="sticky top-0 bg-white/95 backdrop-blur-md px-6 py-4 border-b border-slate-200 flex items-center justify-between z-10">
              <div className="flex items-center gap-3">
                <FileCode className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Submission Inspection: {selectedSub.studentName || selectedSub.regNo}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedSub.exerciseTitle}   Submitted on {selectedSub.timestamp}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedSub(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-6">
              {/* Submission Summary Banner */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <div className="text-[11px] text-slate-500">Student Info &amp; Identity</div>
                  <div className="text-sm font-semibold text-slate-900">{selectedSub.studentName}</div>
                  <div className="text-xs font-mono text-indigo-600">{selectedSub.regNo}</div>
                  {selectedSub.personalEmail && (
                    <div className="text-[11px] font-mono text-slate-600 mt-0.5 flex items-center gap-1">
                      <Mail className="w-3 h-3 text-slate-400" /> {selectedSub.personalEmail}
                    </div>
                  )}
                  {selectedSub.deviceId && (
                    <div className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                      <Laptop className="w-3 h-3 text-slate-400" /> {selectedSub.deviceId}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Evaluation Status</div>
                  <div className="mt-1">{getStatusBadge(selectedSub.status)}</div>
                </div>
                <div className="flex items-center sm:justify-end gap-2 flex-wrap">
                  <button
                    onClick={handleReTest}
                    disabled={reTesting}
                    className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 border border-slate-200 flex items-center gap-1.5 transition shadow-xs"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${reTesting ? 'animate-spin text-indigo-600' : ''}`} />
                    {reTesting ? 'Re-evaluating...' : 'Re-Run Test'}
                  </button>
                  {latestOfficialSubmitIds.has(selectedSub.id) && onSaveEvaluation && currentUser && (
                    <button
                      onClick={() => {
                        const target = selectedSub;
                        setSelectedSub(null);
                        openEvaluateForSubmission(target);
                      }}
                      className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Evaluate Student</span>
                    </button>
                  )}
                </div>
              </div>

              {reTestFeedback && (
                <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{reTestFeedback}</span>
                </div>
              )}

              {/* Submitted Java Code Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono">Submitted Source File: Main.java</span>
                  <span>{selectedSub.code.split('\n').length} lines</span>
                </div>
                <div className="bg-slate-50 rounded-xl p-4 font-mono text-xs text-slate-900 border border-slate-200 overflow-x-auto max-h-80 leading-relaxed">
                  <pre>{selectedSub.code}</pre>
                </div>
              </div>

              {/* Test Case Execution Output Logs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-emerald-700">Public Test Case Log</span>
                    <span className="text-[10px] font-mono text-slate-500">Standard Test</span>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-800 bg-white border border-slate-200 p-2.5 rounded-lg whitespace-pre-wrap">
                    {selectedSub.publicLog}
                  </pre>
                </div>
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-amber-700">Hidden / Private Test Case Log</span>
                    <span className="text-[10px] font-mono text-slate-500">Grading Test</span>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-800 bg-white border border-slate-200 p-2.5 rounded-lg whitespace-pre-wrap">
                    {selectedSub.privateLog}
                  </pre>
                </div>
              </div>

              {/* Part 1: Static Code Analysis Report & Peer Code Review */}
              {selectedSub.qualityArtifact && (
                <div className="space-y-4 border-t border-slate-200 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Part 1 Code Quality, Static Analysis &amp; Peer Review Report
                    </h4>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-md font-bold bg-slate-900 text-white">
                        Quality Score: {selectedSub.qualityArtifact.qualityScore}/100
                      </span>
                      <span className="px-2.5 py-0.5 rounded-md font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        Lint: {selectedSub.qualityArtifact.lintIssuesCount} · Static: {selectedSub.qualityArtifact.staticIssuesCount}
                      </span>
                    </div>
                  </div>

                  {selectedSub.qualityArtifact.reportEntries && selectedSub.qualityArtifact.reportEntries.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                      <div className="text-xs font-bold text-slate-700">
                        Documented Code-Quality Report ({selectedSub.qualityArtifact.reportEntries.length} entries)
                      </div>
                      <div className="space-y-1.5 max-h-44 overflow-y-auto">
                        {selectedSub.qualityArtifact.reportEntries.map((entry, idx) => (
                          <div key={entry.id || idx} className="bg-white border border-slate-200 rounded-lg p-2 text-[11px]">
                            <div className="font-mono font-bold text-indigo-700">[{entry.ruleId}] {entry.category} ({entry.severity})</div>
                            <div className="text-slate-800"><strong>Issue:</strong> {entry.detectedIssue}</div>
                            <div className="text-emerald-800"><strong>Fix:</strong> {entry.fixApplied}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedSub.qualityArtifact.peerReview && (
                    <div className="bg-violet-50/50 border border-violet-200 rounded-xl p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-violet-950">
                          Peer Code Review — Reviewer: {selectedSub.qualityArtifact.peerReview.reviewerName || 'Not specified'}{' '}
                          {selectedSub.qualityArtifact.peerReview.reviewerRegNo ? `(${selectedSub.qualityArtifact.peerReview.reviewerRegNo})` : ''}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-bold text-[10px]">
                          {selectedSub.qualityArtifact.peerReview.overallVerdict}
                        </span>
                      </div>
                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {selectedSub.qualityArtifact.peerReview.checklist.map((item) => (
                          <div key={item.id} className="bg-white border border-violet-200 rounded-lg p-2 text-[11px]">
                            <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                              <span>{item.criterion}</span>
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100">{item.status}</span>
                            </div>
                            {(item.comment || item.resolution) && (
                              <div className="text-slate-600 mt-1">
                                {item.comment && <span><strong>Comment:</strong> {item.comment} </span>}
                                {item.resolution && <span><strong>Resolution:</strong> {item.resolution}</span>}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Direct Rubric Evaluation Modal from Official Submit Code */}
      {evalTarget && onSaveEvaluation && currentUser && (
        <RubricEvaluationModal
          isOpen={!!evalTarget}
          onClose={() => setEvalTarget(null)}
          submission={evalTarget.record}
          assessmentType={evalTarget.evalMode}
          rubricCriteria={
            rubricConfig?.[evalTarget.evalMode]?.length
              ? rubricConfig[evalTarget.evalMode]
              : DEFAULT_RUBRIC_CONFIG[evalTarget.evalMode]
          }
          facultyUser={currentUser}
          exercises={exercises}
          studentSubmissions={submissions.filter(
            (sub) =>
              getSubmissionStudentKey(sub) === getSubmissionStudentKey(evalTarget.record) &&
              sub.submissionType !== 'RUN' &&
              (sub.assessmentType === 'ESE' ? 'ESE' : 'LAB') === evalTarget.evalMode
          )}
          studentViolations={violations.filter(
            (v) =>
              (v.regNo || v.studentEmail || '').trim().toUpperCase() ===
              getSubmissionStudentKey(evalTarget.record)
          )}
          rosterStudent={students.find(
            (st) => st.regNo.trim().toUpperCase() === getSubmissionStudentKey(evalTarget.record)
          )}
          focusedExerciseId={evalTarget.focusedExerciseId}
          onSaveEvaluation={onSaveEvaluation}
        />
      )}

      {/* Export Results Modal */}
      <ExportResultsModal
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        exercises={exercises}
        submissions={submissions}
        students={students}
        violations={violations}
      />
    </div>
  );
};
