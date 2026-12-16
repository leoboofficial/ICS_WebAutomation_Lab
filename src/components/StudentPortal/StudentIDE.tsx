import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  CodeQualityReportEntry,
  Exercise,
  Submission,
  Violation,
  User,
  SystemSettings,
  ExecutionResult,
  PeerReviewRecord,
  QualityArtifactPayload,
} from '../../types';
import {
  Play,
  Send,
  RotateCcw,
  Maximize2,
  Minimize2,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Terminal,
  FileCode,
  Eye,
  Save,
  Check,
  ChevronLeft,
  ChevronRight,
  Wand2,
  Sparkles,
  ClipboardCheck,
  Plus,
  Trash2,
  FileWarning,
  Cloud,
  CloudOff,
  RefreshCw,
  Lightbulb,
  Calendar,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { JavaRunnerService } from '../../services/javaRunner';
import { SheetService } from '../../services/sheetService';
import { getOrCreateDeviceId, getSavedPersonalEmail } from '../../utils/deviceAudit';
import {
  analyzeJavaCodeQuality,
  createDefaultPeerReview,
  formatJavaCodeIndustryStyle,
  issuesToReportEntries,
} from '../../utils/javaQualityAnalyzer';

interface StudentIDEProps {
  currentUser: User;
  exercises: Exercise[];
  onSubmitCode: (submission: Submission, localViolations: Violation[]) => void;
  onRefreshExercises?: () => Promise<void> | void;
  onExitExam?: () => void;
  visibilityMismatchHint?: string | null;
  settings: SystemSettings;
  preselectedExerciseId?: string | null;
  isEseMode?: boolean;
}

interface CachedExerciseResults {
  publicTestResult: ExecutionResult | null;
  privateTestResult: ExecutionResult | null;
  officialStatus: string | null;
  consoleOutput?: string;
  consoleIsError?: boolean;
}

const DEFAULT_STARTER_CODE = `import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        \n    }\n}`;

const getStarterCode = (ex?: Exercise): string =>
  ex?.starterCode && ex.starterCode.trim().length > 0 ? ex.starterCode : DEFAULT_STARTER_CODE;

const formatScheduleDateTime = (raw?: string): string => {
  if (!raw || !raw.trim()) return 'Not set';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
};

export const StudentIDE: React.FC<StudentIDEProps> = ({
  currentUser,
  exercises,
  onSubmitCode,
  onRefreshExercises,
  onExitExam,
  visibilityMismatchHint,
  settings,
  preselectedExerciseId,
  isEseMode = false,
}) => {
  const now = Date.now();
  const activeExercises = exercises.filter((ex) => {
    const open = new Date(ex.openTime).getTime();
    const close = new Date(ex.closeTime).getTime();
    return now >= open && now <= close;
  });

  const studentDraftPrefix = (currentUser.regNo || currentUser.email || 'guest')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');

  const getDraftStorageKey = (exId: string) => `javalab_draft_${studentDraftPrefix}_${exId}`;

  const readStoredDraft = (
    exId: string
  ): { code: string; savedAt: string; updatedAtMs?: number } | null => {
    const key = getDraftStorageKey(exId);
    for (const store of [localStorage, sessionStorage]) {
      try {
        const raw = store.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.code === 'string') {
          return {
            code: parsed.code,
            savedAt: parsed.savedAt || '',
            updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : undefined,
          };
        }
      } catch {
        // Ignore storage read errors
      }
    }
    return null;
  };

  const formatSavedClock = (isoOrDate?: string | number | Date): string => {
    const d = isoOrDate ? new Date(isoOrDate) : new Date();
    if (Number.isNaN(d.getTime())) {
      return new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const writeStoredDraft = (
    exId: string,
    draftCode: string,
    opts?: { savedAt?: string; updatedAtMs?: number }
  ): { savedAt: string; updatedAtMs: number; persisted: boolean } => {
    const updatedAtMs = opts?.updatedAtMs ?? Date.now();
    const savedAt = opts?.savedAt || formatSavedClock(updatedAtMs);
    const key = getDraftStorageKey(exId);
    const payload = JSON.stringify({ code: draftCode, savedAt, updatedAtMs });

    const tryWrite = (store: Storage): boolean => {
      try {
        store.setItem(key, payload);
        return store.getItem(key) === payload;
      } catch {
        return false;
      }
    };

    if (tryWrite(localStorage)) {
      return { savedAt, updatedAtMs, persisted: true };
    }

    // Reclaim space from large non-draft caches if localStorage hit quota
    try {
      [
        'javalab_pro_evaluations',
        'javalab_pro_login_audit',
        'javalab_pro_submissions',
      ].forEach((cacheKey) => localStorage.removeItem(cacheKey));
    } catch {
      // Ignore cleanup errors
    }

    if (tryWrite(localStorage) || tryWrite(sessionStorage)) {
      return { savedAt, updatedAtMs, persisted: true };
    }

    return { savedAt: '', updatedAtMs: 0, persisted: false };
  };

  const removeStoredDraft = (exId: string) => {
    const key = getDraftStorageKey(exId);
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  };

  const initialEx =
    (preselectedExerciseId && exercises.find((e) => e.id === preselectedExerciseId)) ||
    activeExercises[0] ||
    exercises[0];

  const [selectedEx, setSelectedEx] = useState<Exercise | undefined>(initialEx);

  const [draftsByEx, setDraftsByEx] = useState<Record<string, string>>(() => {
    if (isEseMode) return {};
    const map: Record<string, string> = {};
    exercises.forEach((ex) => {
      const stored = readStoredDraft(ex.id);
      if (stored) {
        map[ex.id] = stored.code;
      }
    });
    return map;
  });

  const [savedTimeByEx, setSavedTimeByEx] = useState<Record<string, string>>(() => {
    if (isEseMode) return {};
    const map: Record<string, string> = {};
    exercises.forEach((ex) => {
      const stored = readStoredDraft(ex.id);
      if (stored?.savedAt) {
        map[ex.id] = stored.savedAt;
      }
    });
    return map;
  });

  const [resultsByEx, setResultsByEx] = useState<Record<string, CachedExerciseResults>>({});

  const [code, setCode] = useState<string>(() => {
    if (!initialEx) return DEFAULT_STARTER_CODE;
    if (isEseMode) return getStarterCode(initialEx);
    const stored = readStoredDraft(initialEx.id);
    return stored ? stored.code : getStarterCode(initialEx);
  });

  const [isRunningPublic, setIsRunningPublic] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [publicTestResult, setPublicTestResult] = useState<ExecutionResult | null>(null);
  const [privateTestResult, setPrivateTestResult] = useState<ExecutionResult | null>(null);
  const [officialStatus, setOfficialStatus] = useState<string | null>(null);
  const [activeConsoleTab, setActiveConsoleTab] = useState<'tests' | 'output' | 'quality' | 'peer' | 'violations'>('tests');

  // Part 1: Code Quality Report & Peer Review persisted per student + exercise
  const getQualityStorageKey = (exId: string) => `javalab_quality_${studentDraftPrefix}_${exId}`;

  const readStoredQuality = (
    exId: string
  ): { reportEntries: CodeQualityReportEntry[]; peerReview: PeerReviewRecord } | null => {
    try {
      const raw = localStorage.getItem(getQualityStorageKey(exId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        reportEntries: Array.isArray(parsed.reportEntries) ? parsed.reportEntries : [],
        peerReview: parsed.peerReview?.checklist ? parsed.peerReview : createDefaultPeerReview(),
      };
    } catch {
      return null;
    }
  };

  const [reportEntriesByEx, setReportEntriesByEx] = useState<Record<string, CodeQualityReportEntry[]>>(() => {
    const map: Record<string, CodeQualityReportEntry[]> = {};
    exercises.forEach((ex) => {
      const stored = readStoredQuality(ex.id);
      if (stored?.reportEntries) map[ex.id] = stored.reportEntries;
    });
    return map;
  });

  const [peerReviewByEx, setPeerReviewByEx] = useState<Record<string, PeerReviewRecord>>(() => {
    const map: Record<string, PeerReviewRecord> = {};
    exercises.forEach((ex) => {
      const stored = readStoredQuality(ex.id);
      if (stored?.peerReview) map[ex.id] = stored.peerReview;
    });
    return map;
  });

  const analysisResult = useMemo(() => analyzeJavaCodeQuality(code), [code]);

  const currentReportEntries: CodeQualityReportEntry[] = useMemo(() => {
    if (!selectedEx) return [];
    return reportEntriesByEx[selectedEx.id] || [];
  }, [reportEntriesByEx, selectedEx]);

  const currentPeerReview: PeerReviewRecord = useMemo(() => {
    if (!selectedEx) return createDefaultPeerReview();
    return peerReviewByEx[selectedEx.id] || createDefaultPeerReview();
  }, [peerReviewByEx, selectedEx]);

  const persistQualityForEx = (
    exId: string,
    reportEntries: CodeQualityReportEntry[],
    peerReview: PeerReviewRecord
  ) => {
    try {
      localStorage.setItem(
        getQualityStorageKey(exId),
        JSON.stringify({ reportEntries, peerReview })
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  const updateCurrentReportEntries = (next: CodeQualityReportEntry[]) => {
    if (!selectedEx) return;
    setReportEntriesByEx((prev) => ({ ...prev, [selectedEx.id]: next }));
    persistQualityForEx(selectedEx.id, next, currentPeerReview);
  };

  const updateCurrentPeerReview = (next: PeerReviewRecord) => {
    if (!selectedEx) return;
    setPeerReviewByEx((prev) => ({ ...prev, [selectedEx.id]: next }));
    persistQualityForEx(selectedEx.id, currentReportEntries, next);
  };

  const handleAutoFormatCode = () => {
    const formatted = formatJavaCodeIndustryStyle(code);
    handleCodeChange(formatted);
    setActiveConsoleTab('quality');
  };

  const handleImportDetectedIssues = () => {
    const imported = issuesToReportEntries(analysisResult.issues);
    updateCurrentReportEntries(imported);
  };

  const handleAddCustomReportRow = () => {
    const next: CodeQualityReportEntry[] = [
      ...currentReportEntries,
      {
        id: `QR_${Date.now()}`,
        ruleId: 'CUSTOM-01',
        category: 'STATIC_ANALYSIS',
        severity: 'MEDIUM',
        detectedIssue: '',
        fixApplied: '',
      },
    ];
    updateCurrentReportEntries(next);
  };

  const [useCustomInput, setUseCustomInput] = useState(false);
  const [customInputText, setCustomInputText] = useState('');
  const [customOutputText, setCustomOutputText] = useState('');
  const [consoleIsError, setConsoleIsError] = useState(false);

  const [justSaved, setJustSaved] = useState<'none' | 'cloud' | 'local'>('none');
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);
  const [cloudSavedTimeByEx, setCloudSavedTimeByEx] = useState<Record<string, string>>({});
  const [cloudSyncStatus, setCloudSyncStatus] = useState<
    'idle' | 'loading' | 'saving' | 'synced' | 'offline' | 'needs_deploy'
  >('idle');
  const [cloudSyncNotice, setCloudSyncNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const justSavedTimerRef = useRef<number | null>(null);

  const [localViolations, setLocalViolations] = useState<Violation[]>([]);
  const [recentViolationWarning, setRecentViolationWarning] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [showHints, setShowHints] = useState(true);

  const latestCodeRef = useRef(code);
  latestCodeRef.current = code;
  const selectedExRef = useRef(selectedEx);
  selectedExRef.current = selectedEx;
  const savedTimeRef = useRef(savedTimeByEx);
  savedTimeRef.current = savedTimeByEx;
  const draftsByExRef = useRef(draftsByEx);
  draftsByExRef.current = draftsByEx;
  const reportEntriesByExRef = useRef(reportEntriesByEx);
  reportEntriesByExRef.current = reportEntriesByEx;
  const peerReviewByExRef = useRef(peerReviewByEx);
  peerReviewByExRef.current = peerReviewByEx;
  const cloudSavedTimeRef = useRef(cloudSavedTimeByEx);
  cloudSavedTimeRef.current = cloudSavedTimeByEx;
  const editedSinceMountRef = useRef<Set<string>>(new Set());
  const cloudSyncedSignatureRef = useRef<Record<string, string>>({});

  const hasCloudConfig = Boolean(
    settings.googleSheetsUrl &&
      settings.googleSheetsUrl.startsWith('http') &&
      (currentUser.regNo || currentUser.email)
  );

  const buildCloudSignature = (
    draftCode: string,
    reportEntries?: CodeQualityReportEntry[],
    peerReview?: PeerReviewRecord
  ) =>
    JSON.stringify({
      c: draftCode,
      r: reportEntries || [],
      p: peerReview || null,
    });

  const saveDraftToCloud = async (
    exId: string,
    draftCode: string,
    opts?: { manual?: boolean; keepalive?: boolean }
  ): Promise<boolean> => {
    if (!hasCloudConfig) return false;

    const reportEntries = reportEntriesByExRef.current[exId] || [];
    const peerReview = peerReviewByExRef.current[exId];
    const sig = buildCloudSignature(draftCode, reportEntries, peerReview);

    if (!opts?.manual && cloudSyncedSignatureRef.current[exId] === sig) {
      return true;
    }

    if (opts?.manual) {
      setCloudSyncStatus('saving');
    }

    const res = await SheetService.saveDraft(
      settings.googleSheetsUrl,
      {
        exerciseId: exId,
        regNo: currentUser.regNo || '',
        studentEmail: currentUser.email || '',
        studentName: currentUser.name,
        code: draftCode,
        updatedAt: new Date().toISOString(),
        qualityState:
          reportEntries.length > 0 || peerReview
            ? { reportEntries, peerReview }
            : undefined,
      },
      { keepalive: opts?.keepalive }
    );

    if (res.success) {
      cloudSyncedSignatureRef.current[exId] = sig;
      const updatedMs = res.updatedAt ? Date.parse(res.updatedAt) : Date.now();
      const clock = formatSavedClock(Number.isNaN(updatedMs) ? Date.now() : updatedMs);
      writeStoredDraft(exId, draftCode, {
        savedAt: clock,
        updatedAtMs: Number.isNaN(updatedMs) ? Date.now() : updatedMs,
      });
      setSavedTimeByEx((prev) => ({ ...prev, [exId]: clock }));
      setCloudSavedTimeByEx((prev) => ({ ...prev, [exId]: clock }));
      setCloudSyncStatus('synced');
      setCloudSyncNotice(null);
      return true;
    }

    if (res.unsupported) {
      setCloudSyncStatus('needs_deploy');
      setCloudSyncNotice(
        'Apps Script needs New version deployment (Code.gs updated with StudentDrafts).'
      );
    } else {
      setCloudSyncStatus('offline');
      if (opts?.manual && res.error) {
        setCloudSyncNotice(`Google Sheet sync failed: ${res.error}`);
      }
    }
    return false;
  };

  const syncCloudDrafts = async (forceOverwrite = false) => {
    if (!hasCloudConfig || isEseMode) return;
    setCloudSyncStatus('loading');
    const res = await SheetService.fetchStudentDrafts(
      settings.googleSheetsUrl,
      currentUser.regNo,
      currentUser.email
    );

    if (res.unsupported) {
      setCloudSyncStatus('needs_deploy');
      setCloudSyncNotice(
        'Deploy updated Code.gs (New version) in Apps Script to enable Google Sheet drafts.'
      );
      return;
    }

    if (!res.success) {
      setCloudSyncStatus('offline');
      if (forceOverwrite && res.error) {
        setCloudSyncNotice(res.error);
      }
      return;
    }

    setCloudSyncStatus('synced');
    setCloudSyncNotice(null);

    if (res.drafts.length === 0) return;

    const nextDrafts: Record<string, string> = {};
    const nextSavedTimes: Record<string, string> = {};
    const nextCloudTimes: Record<string, string> = {};
    const nextReports: Record<string, CodeQualityReportEntry[]> = {};
    const nextPeers: Record<string, PeerReviewRecord> = {};

    res.drafts.forEach((d) => {
      const cloudMs = d.updatedAt ? Date.parse(d.updatedAt) : 0;
      const validCloudMs = Number.isNaN(cloudMs) ? 0 : cloudMs;
      const clock = formatSavedClock(d.updatedAt || Date.now());
      nextCloudTimes[d.exerciseId] = clock;

      const sig = buildCloudSignature(
        d.code,
        d.qualityState?.reportEntries,
        d.qualityState?.peerReview
      );
      cloudSyncedSignatureRef.current[d.exerciseId] = sig;

      const localStored = readStoredDraft(d.exerciseId);
      const isLocallyEdited = editedSinceMountRef.current.has(d.exerciseId);
      const shouldApply =
        forceOverwrite ||
        (!isLocallyEdited &&
          (!localStored ||
            !localStored.updatedAtMs ||
            validCloudMs >= localStored.updatedAtMs));

      if (shouldApply) {
        writeStoredDraft(d.exerciseId, d.code, {
          savedAt: clock,
          updatedAtMs: validCloudMs || Date.now(),
        });
        nextDrafts[d.exerciseId] = d.code;
        nextSavedTimes[d.exerciseId] = clock;

        if (d.qualityState) {
          const rep = Array.isArray(d.qualityState.reportEntries)
            ? d.qualityState.reportEntries
            : [];
          const peer = d.qualityState.peerReview?.checklist
            ? d.qualityState.peerReview
            : createDefaultPeerReview();
          nextReports[d.exerciseId] = rep;
          nextPeers[d.exerciseId] = peer;
          persistQualityForEx(d.exerciseId, rep, peer);
        }

        if (selectedExRef.current?.id === d.exerciseId) {
          setCode(d.code);
        }
      }
    });

    setCloudSavedTimeByEx((prev) => ({ ...prev, ...nextCloudTimes }));
    if (Object.keys(nextDrafts).length > 0) {
      setDraftsByEx((prev) => {
        const merged = { ...prev, ...nextDrafts };
        draftsByExRef.current = merged;
        return merged;
      });
    }
    if (Object.keys(nextSavedTimes).length > 0) {
      setSavedTimeByEx((prev) => ({ ...prev, ...nextSavedTimes }));
    }
    if (Object.keys(nextReports).length > 0) {
      setReportEntriesByEx((prev) => ({ ...prev, ...nextReports }));
    }
    if (Object.keys(nextPeers).length > 0) {
      setPeerReviewByEx((prev) => ({ ...prev, ...nextPeers }));
    }
  };

  // Auto-load saved drafts from Google Sheet when student logs in or Sheet URL becomes ready (Regular Lab only)
  useEffect(() => {
    if (!hasCloudConfig || isEseMode) return;
    syncCloudDrafts(false);
  }, [settings.googleSheetsUrl, studentDraftPrefix, isEseMode]);

  // Hydrate drafts (Lab only) when exercises list changes and keep selectedEx valid
  useEffect(() => {
    if (exercises.length === 0) {
      if (isEseMode && selectedEx) {
        setSelectedEx(undefined);
        setCode(DEFAULT_STARTER_CODE);
      }
      return;
    }

    if (!isEseMode) {
      setDraftsByEx((prev) => {
        const next = { ...prev };
        let changed = false;
        exercises.forEach((ex) => {
          if (next[ex.id] === undefined) {
            const stored = readStoredDraft(ex.id);
            if (stored) {
              next[ex.id] = stored.code;
              changed = true;
            }
          }
        });
        if (changed) draftsByExRef.current = next;
        return changed ? next : prev;
      });

      setSavedTimeByEx((prev) => {
        const next = { ...prev };
        let changed = false;
        exercises.forEach((ex) => {
          if (!next[ex.id]) {
            const stored = readStoredDraft(ex.id);
            if (stored?.savedAt) {
              next[ex.id] = stored.savedAt;
              changed = true;
            }
          }
        });
        return changed ? next : prev;
      });
    }

    if (selectedEx) {
      const fresh = exercises.find((e) => e.id === selectedEx.id);
      if (fresh) {
        if (fresh !== selectedEx) {
          setSelectedEx(fresh);
          if (isEseMode && !editedSinceMountRef.current.has(fresh.id)) {
            setCode(getStarterCode(fresh));
          }
        }
      } else {
        const fallback = activeExercises[0] || exercises[0];
        if (fallback) handleSelectExercise(fallback);
      }
    } else {
      const fallback = activeExercises[0] || exercises[0];
      if (fallback) handleSelectExercise(fallback);
    }
  }, [exercises, isEseMode]);

  // Switch exercise when parent preselects one
  useEffect(() => {
    if (preselectedExerciseId) {
      const found = exercises.find((e) => e.id === preselectedExerciseId);
      if (found && found.id !== selectedEx?.id) {
        handleSelectExercise(found);
      }
    }
  }, [preselectedExerciseId, exercises]);

  // Debounced local auto-save + background Google Sheet cloud sync (Regular Lab only)
  useEffect(() => {
    if (!selectedEx || isEseMode) return;
    const exId = selectedEx.id;
    const starter = getStarterCode(selectedEx);
    const hasExistingDraft = Boolean(
      savedTimeRef.current[exId] || cloudSavedTimeRef.current[exId] || readStoredDraft(exId)
    );

    if (code === starter && !hasExistingDraft) return;

    const localTimer = setTimeout(() => {
      const { savedAt, persisted } = writeStoredDraft(exId, code);
      if (persisted) {
        setDraftSaveError(null);
        setSavedTimeByEx((prev) => ({ ...prev, [exId]: savedAt }));
      } else {
        setDraftSaveError('Browser storage blocked or full — using Google Sheet sync.');
      }
    }, 300);

    const cloudTimer = hasCloudConfig
      ? setTimeout(() => {
          void saveDraftToCloud(exId, code);
        }, 2500)
      : null;

    return () => {
      clearTimeout(localTimer);
      if (cloudTimer) clearTimeout(cloudTimer);
    };
  }, [code, selectedEx?.id, hasCloudConfig, isEseMode]);

  useEffect(() => {
    if (isEseMode) return;
    const flushCurrentDraft = (useKeepalive = false) => {
      const cur = selectedExRef.current;
      if (!cur) return;
      const curCode = latestCodeRef.current;
      const starter = getStarterCode(cur);
      const hasExisting = Boolean(
        savedTimeRef.current[cur.id] || cloudSavedTimeRef.current[cur.id] || readStoredDraft(cur.id)
      );
      if (curCode !== starter || hasExisting) {
        writeStoredDraft(cur.id, curCode);
        if (hasCloudConfig) {
          void saveDraftToCloud(cur.id, curCode, { keepalive: useKeepalive });
        }
      }
    };

    const handlePageHide = () => flushCurrentDraft(true);
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushCurrentDraft(true);
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      flushCurrentDraft(true);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [studentDraftPrefix, hasCloudConfig, isEseMode]);

  // Helper to switch between programs cleanly without losing unsaved code or results
  const handleSelectExercise = (targetEx: Exercise) => {
    const current = selectedExRef.current;
    if (current && current.id !== targetEx.id) {
      const currentCode = latestCodeRef.current;
      const starter = getStarterCode(current);
      if (isEseMode) {
        if (editedSinceMountRef.current.has(current.id)) {
          setDraftsByEx((prev) => {
            const updated = { ...prev, [current.id]: currentCode };
            draftsByExRef.current = updated;
            return updated;
          });
        }
      } else {
        const hadDraft = Boolean(
          savedTimeRef.current[current.id] ||
            cloudSavedTimeRef.current[current.id] ||
            readStoredDraft(current.id)
        );

        if (currentCode !== starter || hadDraft) {
          setDraftsByEx((prev) => {
            const updated = { ...prev, [current.id]: currentCode };
            draftsByExRef.current = updated;
            return updated;
          });
          const { savedAt, persisted } = writeStoredDraft(current.id, currentCode);
          if (persisted) {
            setSavedTimeByEx((prev) => ({ ...prev, [current.id]: savedAt }));
          }
          if (hasCloudConfig) {
            void saveDraftToCloud(current.id, currentCode);
          }
        }
      }
    }

    const stored = isEseMode ? null : readStoredDraft(targetEx.id);
    const nextCode = isEseMode
      ? (editedSinceMountRef.current.has(targetEx.id) && draftsByExRef.current[targetEx.id] !== undefined
          ? draftsByExRef.current[targetEx.id]
          : getStarterCode(targetEx))
      : (draftsByExRef.current[targetEx.id] ?? stored?.code ?? getStarterCode(targetEx));
    const cachedResults = resultsByEx[targetEx.id];

    setSelectedEx(targetEx);
    setCode(nextCode);
    setDraftSaveError(null);
    setPublicTestResult(cachedResults?.publicTestResult ?? null);
    setPrivateTestResult(cachedResults?.privateTestResult ?? null);
    setOfficialStatus(cachedResults?.officialStatus ?? null);
    setCustomOutputText(cachedResults?.consoleOutput ?? '');
    setConsoleIsError(Boolean(cachedResults?.consoleIsError));
    setConfirmReset(false);
  };

  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    if (selectedEx) {
      editedSinceMountRef.current.add(selectedEx.id);
      setDraftsByEx((prev) => {
        const updated = { ...prev, [selectedEx.id]: newCode };
        draftsByExRef.current = updated;
        return updated;
      });
    }
  };

  const handleManualSaveDraft = async () => {
    if (!selectedEx || isEseMode) return;
    const exId = selectedEx.id;
    const currentCode = latestCodeRef.current;
    const { savedAt, persisted } = writeStoredDraft(exId, currentCode);
    persistQualityForEx(exId, currentReportEntries, currentPeerReview);
    setDraftsByEx((prev) => {
      const updated = { ...prev, [exId]: currentCode };
      draftsByExRef.current = updated;
      return updated;
    });

    if (persisted) {
      setDraftSaveError(null);
      setSavedTimeByEx((prev) => ({ ...prev, [exId]: savedAt }));
    }

    let cloudSaved = false;
    if (hasCloudConfig) {
      setIsSavingDraft(true);
      cloudSaved = await saveDraftToCloud(exId, currentCode, { manual: true });
      setIsSavingDraft(false);
    }

    if (justSavedTimerRef.current !== null) {
      window.clearTimeout(justSavedTimerRef.current);
    }

    if (cloudSaved) {
      setDraftSaveError(null);
      setJustSaved('cloud');
      justSavedTimerRef.current = window.setTimeout(() => setJustSaved('none'), 2200);
    } else if (persisted) {
      setJustSaved('local');
      justSavedTimerRef.current = window.setTimeout(() => setJustSaved('none'), 2200);
    } else {
      setJustSaved('none');
      setDraftSaveError('Could not save draft to Google Sheet or browser storage.');
    }
  };

  const isExamPassed = Boolean(
    isEseMode &&
      (officialStatus === 'ALL TEST CASES PASSED' ||
        publicTestResult?.passed ||
        privateTestResult?.passed)
  );

  const lockEseKeyboard = () => {
    try {
      const kb = (navigator as any).keyboard;
      if (kb && typeof kb.lock === 'function') {
        kb.lock(['Escape']).catch(() => {});
      }
    } catch {
      // Keyboard Lock API unsupported
    }
  };

  const unlockEseKeyboard = () => {
    try {
      const kb = (navigator as any).keyboard;
      if (kb && typeof kb.unlock === 'function') {
        kb.unlock();
      }
    } catch {
      // Ignore
    }
  };

  const handleFinishAndExitExam = () => {
    unlockEseKeyboard();
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    if (onExitExam) {
      onExitExam();
    }
  };

  useEffect(() => {
    const recordViolation = (type: Violation['type'], details: string, severity: 'low' | 'medium' | 'high' = 'medium') => {
      const newVio: Violation = {
        id: 'VIO_LOC_' + Date.now(),
        timestamp: new Date().toLocaleTimeString(),
        studentEmail: currentUser.email,
        personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
        deviceId: currentUser.deviceId || getOrCreateDeviceId(),
        regNo: currentUser.regNo || 'STUDENT',
        studentName: currentUser.name,
        exerciseId: selectedEx?.id || 'EX_GENERAL',
        exerciseTitle: selectedEx?.title || 'General Exam',
        type,
        details,
        severity,
      };
      setLocalViolations((prev) => [newVio, ...prev]);
      setRecentViolationWarning(`Anti-Cheating Triggered: ${type} - ${details}`);
      setActiveConsoleTab('violations');
      setTimeout(() => {
        setRecentViolationWarning(null);
      }, 5000);
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active && isEseMode) {
        lockEseKeyboard();
      }
      if (!active && settings.enforceFullscreen && !(isEseMode && isExamPassed)) {
        recordViolation('FULLSCREEN_EXIT', 'Exited mandatory exam fullscreen mode', 'medium');
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);

    if (!isEseMode) {
      return () => {
        document.removeEventListener('fullscreenchange', handleFullscreenChange);
      };
    }

    if (settings.enforceFullscreen) {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
      lockEseKeyboard();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const keyLower = (e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // Block Esc key
      if (e.key === 'Escape' || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      // Block Alt+Tab / Alt shortcuts
      if (e.altKey || e.key === 'Alt') {
        e.preventDefault();
        e.stopPropagation();
        recordViolation('TAB_SWITCH', 'Blocked Alt / Alt+Tab shortcut in ESE mode', 'high');
        return false;
      }

      // Block DevTools (F12, Ctrl+Shift+I/J/C/K, Ctrl+U)
      if (
        e.key === 'F12' ||
        e.keyCode === 123 ||
        (ctrlOrMeta && e.shiftKey && (keyLower === 'i' || keyLower === 'j' || keyLower === 'c' || keyLower === 'k')) ||
        (ctrlOrMeta && keyLower === 'u')
      ) {
        e.preventDefault();
        e.stopPropagation();
        recordViolation('DEVTOOLS_ATTEMPT', 'Blocked DevTools / Inspect shortcut in ESE mode', 'high');
        return false;
      }

      // Block Print, New Tab/Window, Close, Refresh, F5, F11
      if (
        e.key === 'F5' ||
        e.key === 'F11' ||
        (ctrlOrMeta && (keyLower === 'p' || keyLower === 't' || keyLower === 'n' || keyLower === 'w' || keyLower === 'r'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        recordViolation('DEVTOOLS_ATTEMPT', `Blocked restricted shortcut (${e.key}) in ESE mode`, 'high');
        return false;
      }

      // Block Copy / Cut / Paste keyboard shortcuts
      if (ctrlOrMeta && (keyLower === 'c' || keyLower === 'v' || keyLower === 'x')) {
        e.preventDefault();
        e.stopPropagation();
        if (keyLower === 'v') {
          recordViolation('PASTE', 'Blocked paste keyboard shortcut in ESE mode', 'high');
        } else {
          recordViolation('COPY', `Blocked ${keyLower === 'c' ? 'copy' : 'cut'} shortcut in ESE mode`, 'high');
        }
        return false;
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleClipboardBlock = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'paste') {
        recordViolation('PASTE', 'Clipboard paste blocked during ESE exam mode', 'high');
      } else {
        recordViolation('COPY', `Clipboard ${e.type} blocked during ESE exam mode`, 'high');
      }
    };

    const handleBeforePrint = (e: Event) => {
      e.preventDefault();
    };

    const handleVisibilityOrBlur = () => {
      if (isExamPassed) return;
      if (document.visibilityState === 'hidden') {
        recordViolation('TAB_SWITCH', 'Browser tab switched or minimized during ESE exam', 'high');
      }
    };

    const handleWindowBlur = () => {
      if (isExamPassed) return;
      recordViolation('TAB_SWITCH', 'Exam window lost focus during ESE exam', 'high');
    };

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('copy', handleClipboardBlock, true);
    document.addEventListener('cut', handleClipboardBlock, true);
    document.addEventListener('paste', handleClipboardBlock, true);
    window.addEventListener('beforeprint', handleBeforePrint, true);
    document.addEventListener('visibilitychange', handleVisibilityOrBlur);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('copy', handleClipboardBlock, true);
      document.removeEventListener('cut', handleClipboardBlock, true);
      document.removeEventListener('paste', handleClipboardBlock, true);
      window.removeEventListener('beforeprint', handleBeforePrint, true);
      document.removeEventListener('visibilitychange', handleVisibilityOrBlur);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [selectedEx, currentUser, settings, isEseMode, isExamPassed]);

  const handleCodePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (settings.blockCopyPaste || isEseMode) {
      e.preventDefault();
      const pastedData = e.clipboardData.getData('text');
      const snippet = pastedData.slice(0, 30).replace(/\n/g, ' ');
      const newVio: Violation = {
        id: 'VIO_LOC_' + Date.now(),
        timestamp: new Date().toLocaleTimeString(),
        studentEmail: currentUser.email,
        personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
        deviceId: currentUser.deviceId || getOrCreateDeviceId(),
        regNo: currentUser.regNo || 'STUDENT',
        studentName: currentUser.name,
        exerciseId: selectedEx?.id || 'EX_GENERAL',
        exerciseTitle: selectedEx?.title || 'General Exam',
        type: 'PASTE',
        details: `Clipboard paste intercepted (${pastedData.length} chars: "${snippet}...")`,
        severity: 'high',
      };
      setLocalViolations((prev) => [newVio, ...prev]);
      setRecentViolationWarning('Paste Action Blocked: Direct code pasting is restricted during this lab assessment!');
      setActiveConsoleTab('violations');
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      if (isEseMode) {
        lockEseKeyboard();
      }
    } else if (!isEseMode || isExamPassed) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  };

  const handleRunPublic = async () => {
    if (selectedEx && !isEseMode) {
      const { savedAt, persisted } = writeStoredDraft(selectedEx.id, code);
      if (persisted) {
        setDraftSaveError(null);
        setSavedTimeByEx((prev) => ({ ...prev, [selectedEx.id]: savedAt }));
      }
    }

    if (useCustomInput) {
      setIsRunningPublic(true);
      setActiveConsoleTab('output');
      const res = await JavaRunnerService.execute(code, customInputText, '', {
        remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
        apiSecret: settings.apiSecret,
        forceBuiltin: settings.useBuiltinRunner,
      });
      const outputMsg = res.isError ? res.log : res.actualOutput || res.log;
      setCustomOutputText(outputMsg);
      setConsoleIsError(Boolean(res.isError));
      if (selectedEx) {
        setResultsByEx((prev) => ({
          ...prev,
          [selectedEx.id]: {
            publicTestResult: prev[selectedEx.id]?.publicTestResult ?? publicTestResult,
            privateTestResult: prev[selectedEx.id]?.privateTestResult ?? privateTestResult,
            officialStatus: prev[selectedEx.id]?.officialStatus ?? officialStatus,
            consoleOutput: outputMsg,
            consoleIsError: Boolean(res.isError),
          },
        }));
      }
      setIsRunningPublic(false);
      return;
    }

    setIsRunningPublic(true);
    setActiveConsoleTab('tests');
    if (!selectedEx) {
      setIsRunningPublic(false);
      return;
    }

    const result = await JavaRunnerService.execute(code, selectedEx.publicInput, selectedEx.publicOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });
    const consoleMsg = result.isError ? result.log : result.actualOutput || result.log;
    setPublicTestResult(result);
    setCustomOutputText(consoleMsg);
    setConsoleIsError(Boolean(result.isError));
    setResultsByEx((prev) => ({
      ...prev,
      [selectedEx.id]: {
        publicTestResult: result,
        privateTestResult: prev[selectedEx.id]?.privateTestResult ?? null,
        officialStatus: prev[selectedEx.id]?.officialStatus ?? null,
        consoleOutput: consoleMsg,
        consoleIsError: Boolean(result.isError),
      },
    }));
    setIsRunningPublic(false);
  };

  const handleSubmitCode = async () => {
    if (!selectedEx) return;

    if (!isEseMode) {
      const { savedAt, persisted } = writeStoredDraft(selectedEx.id, code);
      if (persisted) {
        setDraftSaveError(null);
        setSavedTimeByEx((prev) => ({ ...prev, [selectedEx.id]: savedAt }));
      }
    }

    setIsSubmitting(true);
    setActiveConsoleTab('tests');

    const pubRes = await JavaRunnerService.execute(code, selectedEx.publicInput, selectedEx.publicOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });

    const privRes = await JavaRunnerService.execute(code, selectedEx.privateInput, selectedEx.privateOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });

    setPublicTestResult(pubRes);
    setPrivateTestResult(privRes);

    let status: Submission['status'] = 'FAILED';
    let score = 0;
    if (pubRes.passed && privRes.passed) {
      status = 'ALL TEST CASES PASSED';
      score = 100;
    } else if (pubRes.passed || privRes.passed) {
      status = 'PARTIAL PASS';
      score = 50;
    } else if (pubRes.isTimeout || privRes.isTimeout) {
      status = 'TIME LIMIT EXCEEDED';
      score = 0;
    } else if (pubRes.isError || privRes.isError) {
      status = 'COMPILATION ERROR';
      score = 0;
    }

    const consoleMsg = pubRes.isError ? pubRes.log : pubRes.actualOutput || pubRes.log;
    setOfficialStatus(status);
    setCustomOutputText(consoleMsg);
    setConsoleIsError(Boolean(pubRes.isError || privRes.isError));

    setResultsByEx((prev) => ({
      ...prev,
      [selectedEx.id]: {
        publicTestResult: pubRes,
        privateTestResult: privRes,
        officialStatus: status,
        consoleOutput: consoleMsg,
        consoleIsError: Boolean(pubRes.isError || privRes.isError),
      },
    }));

    const liveAnalysis = analyzeJavaCodeQuality(code);
    const qualityArtifact: QualityArtifactPayload = {
      qualityScore: liveAnalysis.qualityScore,
      lintIssuesCount: liveAnalysis.issues.filter((i) => i.category !== 'STATIC_ANALYSIS').length,
      staticIssuesCount: liveAnalysis.issues.filter((i) => i.category === 'STATIC_ANALYSIS').length,
      issuesSummary: liveAnalysis.issues.slice(0, 15),
      reportEntries:
        currentReportEntries.length > 0
          ? currentReportEntries
          : issuesToReportEntries(liveAnalysis.issues.slice(0, 8)),
      peerReview: currentPeerReview,
    };

    const submissionPayload: Submission = {
      id: 'SUB_' + Date.now(),
      timestamp: new Date().toLocaleTimeString(),
      studentEmail: currentUser.email,
      personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
      deviceId: currentUser.deviceId || getOrCreateDeviceId(),
      multiStudentAlert: currentUser.multiStudentAlert || '',
      regNo: currentUser.regNo || '',
      studentName: currentUser.name,
      exerciseId: selectedEx.id,
      exerciseTitle: selectedEx.title,
      assessmentType: selectedEx.assessmentType || 'LAB',
      code,
      status,
      publicPassed: pubRes.passed,
      privatePassed: privRes.passed,
      publicLog: pubRes.log,
      privateLog: privRes.log,
      score,
      submissionType: 'SUBMIT',
      qualityArtifact,
    };

    onSubmitCode(submissionPayload, localViolations);
    setIsSubmitting(false);
  };

  const handleResetBoilerplate = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    const starter = getStarterCode(selectedEx);
    setCode(starter);
    setConfirmReset(false);
    if (selectedEx) {
      const exId = selectedEx.id;
      if (!isEseMode) {
        removeStoredDraft(exId);
      }
      editedSinceMountRef.current.delete(exId);
      delete cloudSyncedSignatureRef.current[exId];
      if (!isEseMode && hasCloudConfig) {
        void SheetService.deleteDraft(
          settings.googleSheetsUrl,
          exId,
          currentUser.regNo,
          currentUser.email
        );
      }
      setDraftSaveError(null);
      setDraftsByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        draftsByExRef.current = copy;
        return copy;
      });
      setSavedTimeByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        return copy;
      });
      setCloudSavedTimeByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        return copy;
      });
      setResultsByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        return copy;
      });
      setPublicTestResult(null);
      setPrivateTestResult(null);
      setOfficialStatus(null);
      setCustomOutputText('');
      setConsoleIsError(false);
    }
  };

  const currentIndex = selectedEx ? exercises.findIndex((e) => e.id === selectedEx.id) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < exercises.length - 1;

  const handlePrevExercise = () => {
    if (hasPrev) {
      handleSelectExercise(exercises[currentIndex - 1]);
    }
  };

  const handleNextExercise = () => {
    if (hasNext) {
      handleSelectExercise(exercises[currentIndex + 1]);
    }
  };

  const currentSavedTime = selectedEx ? savedTimeByEx[selectedEx.id] : undefined;
  const currentCloudSavedTime = selectedEx ? cloudSavedTimeByEx[selectedEx.id] : undefined;

  return (
    <div className="space-y-4">
      {/* Proctoring HUD Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Proctoring Guard Active
          </div>
          <div className="text-xs text-slate-600 hidden sm:flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="text-slate-400 font-mono">Candidate:</span>
              <span className="font-semibold text-slate-900">{currentUser.name}</span>
              {currentUser.regNo && <span className="text-indigo-600 font-mono text-[11px]">({currentUser.regNo})</span>}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div
            onClick={() => setActiveConsoleTab('violations')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              localViolations.length > 0
                ? 'bg-rose-50 text-rose-700 border border-rose-200 animate-pulse'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Violations Logged: {localViolations.length}</span>
          </div>

          {!isEseMode && (
            <button
              onClick={toggleFullscreen}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition border ${
                isFullscreen
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
              }`}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isFullscreen ? 'Exit Fullscreen' : 'Lock Fullscreen Exam'}</span>
            </button>
          )}

          {isEseMode && !isFullscreen && !isExamPassed && (
            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition shadow-xs"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Enter Fullscreen Exam</span>
            </button>
          )}

          {isExamPassed && (
            <button
              type="button"
              onClick={handleFinishAndExitExam}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition shadow-sm animate-pulse"
              title="Test cases passed! Click here to finish and exit the exam."
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Finish &amp; Exit Exam</span>
            </button>
          )}
        </div>
      </div>

      {recentViolationWarning && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-lg animate-bounce">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{recentViolationWarning}</span>
          </div>
          <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-800">
            Recorded in Violations Sheet
          </span>
        </div>
      )}

      {/* Main Grid: Left Exercise Selector & Description, Right IDE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Exercises & Spec */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <FileCode className="w-4 h-4 text-indigo-600" />
                {isEseMode ? `Assigned ESE Questions (${exercises.length})` : `Scheduled Questions (${exercises.length})`}
              </h3>
              {hasCloudConfig ? (
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      if (onRefreshExercises) {
                        await onRefreshExercises();
                      }
                      if (!isEseMode) {
                        await syncCloudDrafts(true);
                      }
                    })();
                  }}
                  disabled={cloudSyncStatus === 'loading'}
                  className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition disabled:opacity-50"
                  title={isEseMode ? 'Reload assigned ESE questions from Google Sheet' : 'Reload scheduled questions and your saved drafts from Google Sheet'}
                >
                  <RefreshCw className={`w-3 h-3 ${cloudSyncStatus === 'loading' ? 'animate-spin' : ''}`} />
                  <span>{cloudSyncStatus === 'loading' ? 'Syncing...' : 'Sync Sheet'}</span>
                </button>
              ) : (
                !isEseMode && <span className="text-[10px] text-slate-400">Local drafts</span>
              )}
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {exercises.length === 0 ? (
                <div className="text-center py-4 px-2 space-y-2">
                  <div className="text-slate-500 text-xs font-medium">
                    {visibilityMismatchHint || 'No questions scheduled yet.'}
                  </div>
                  {hasCloudConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          if (onRefreshExercises) {
                            await onRefreshExercises();
                          }
                          if (!isEseMode) {
                            await syncCloudDrafts(true);
                          }
                        })();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold inline-flex items-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reload Questions from Sheet</span>
                    </button>
                  )}
                </div>
              ) : (
                exercises.map((ex, idx) => {
                  const isSelected = selectedEx?.id === ex.id;
                  const exResult = resultsByEx[ex.id];
                  const hasCloudDraft = !isEseMode && Boolean(cloudSavedTimeByEx[ex.id]);
                  const hasDraft = !isEseMode && Boolean(hasCloudDraft || savedTimeByEx[ex.id] || draftsByEx[ex.id]);
                  const isPassed = exResult?.officialStatus === 'ALL TEST CASES PASSED' || exResult?.publicTestResult?.passed;
                  return (
                    <button
                      key={ex.id}
                      onClick={() => handleSelectExercise(ex)}
                      className={`w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between ${
                        isSelected
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="truncate mr-2">
                        <div className="text-xs font-bold truncate flex items-center gap-1.5">
                          <span className="text-[10px] font-mono text-indigo-600">Q{idx + 1}.</span>
                          <span className="truncate">{ex.title}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono flex items-center gap-2">
                          <span>{ex.id} · {ex.category}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPassed ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                            PASS
                          </span>
                        ) : hasCloudDraft ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 border border-sky-200 flex items-center gap-0.5">
                            <Cloud className="w-2.5 h-2.5" />
                            <span>SHEET</span>
                          </span>
                        ) : hasDraft ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200">
                            SAVED
                          </span>
                        ) : null}
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                            ex.difficulty === 'Easy'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : ex.difficulty === 'Medium'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {ex.difficulty}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {!selectedEx ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2 shadow-xs">
              <FileCode className="w-8 h-8 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-slate-900">No Exercise Selected</h4>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-mono text-xs text-indigo-600 font-bold">{selectedEx.id}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-xs text-slate-500">{selectedEx.category}</span>
                </div>
                <h2 className="text-lg font-bold text-slate-900">{selectedEx.title}</h2>
              </div>
              <div className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                {selectedEx.description}
              </div>

              {/* Per-Exercise Hints & Step-by-Step Guide */}
              {selectedEx.hints && selectedEx.hints.trim().length > 0 && (
                <div className="bg-amber-50/80 border border-amber-200 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowHints((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-amber-900 hover:bg-amber-100/60 transition"
                  >
                    <span className="flex items-center gap-1.5">
                      <Lightbulb className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Hints &amp; What To Do</span>
                    </span>
                    {showHints ? (
                      <ChevronUp className="w-4 h-4 text-amber-700" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-amber-700" />
                    )}
                  </button>
                  {showHints && (
                    <div className="px-3.5 pb-3 pt-1 text-xs text-amber-950 leading-relaxed whitespace-pre-line border-t border-amber-200/70">
                      {selectedEx.hints}
                    </div>
                  )}
                </div>
              )}

              {/* Sample Public Test Case */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span className="flex items-center gap-1.5 text-emerald-700">
                    <Eye className="w-3.5 h-3.5" /> Sample Test Case (Public)
                  </span>
                </div>
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 font-mono text-xs space-y-2">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block font-sans">Input:</span>
                    <pre className="text-slate-800 text-[11px] whitespace-pre-wrap">{selectedEx.publicInput}</pre>
                  </div>
                  <div className="border-t border-slate-200 pt-2">
                    <span className="text-[10px] text-slate-500 uppercase block font-sans">Expected Output:</span>
                    <pre className="text-emerald-700 font-bold text-[11px] whitespace-pre-wrap">{selectedEx.publicOutput}</pre>
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 space-y-1.5 pt-2.5 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="w-3 h-3 text-indigo-500 shrink-0" /> Opens:
                  </span>
                  <span className="font-mono text-slate-700">
                    {formatScheduleDateTime(selectedEx.openTime)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3 h-3 text-rose-500 shrink-0" /> Closes:
                  </span>
                  <span className="font-mono text-slate-700">
                    {formatScheduleDateTime(selectedEx.closeTime)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Code Editor & Console */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
            {/* Program Toggle & Switcher Bar (Regular Lab mode only) */}
            {!isEseMode && exercises.length > 0 && (
              <div className="bg-slate-100/80 px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider shrink-0">
                    Program:
                  </span>
                  <select
                    value={selectedEx?.id || ''}
                    onChange={(e) => {
                      const next = exercises.find((ex) => ex.id === e.target.value);
                      if (next) handleSelectExercise(next);
                    }}
                    className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500 max-w-xs truncate"
                  >
                    {exercises.map((ex, idx) => (
                      <option key={ex.id} value={ex.id}>
                        Q{idx + 1}: {ex.title} ({ex.id})
                        {cloudSavedTimeByEx[ex.id]
                          ? ' [Sheet Saved]'
                          : savedTimeByEx[ex.id]
                          ? ' [Local]'
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePrevExercise}
                    disabled={!hasPrev}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="text-[11px] font-mono font-semibold text-slate-600 px-2">
                    {currentIndex >= 0 ? `${currentIndex + 1} / ${exercises.length}` : `0 / ${exercises.length}`}
                  </span>
                  <button
                    type="button"
                    onClick={handleNextExercise}
                    disabled={!hasNext}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 transition"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Editor Toolbar */}
            <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono font-semibold text-slate-800 flex items-center gap-1.5">
                  <FileCode className="w-4 h-4 text-orange-500" />
                  Main.java
                </span>
                <span className="text-[10px] text-slate-500 font-mono">JDK 17 Compatible</span>
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab('quality')}
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition ${
                    analysisResult.qualityScore >= 85
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : analysisResult.qualityScore >= 60
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                  title="Live Industry Coding Standard & Static Analysis Score"
                >
                  Quality: {analysisResult.qualityScore}/100 ({analysisResult.issues.length} issues)
                </button>
                {!isEseMode && (
                  <>
                    {draftSaveError ? (
                      <span className="text-[10px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md font-medium">
                        {draftSaveError}
                      </span>
                    ) : cloudSyncNotice ? (
                      <span
                        className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-medium flex items-center gap-1"
                        title={cloudSyncNotice}
                      >
                        <CloudOff className="w-3 h-3 shrink-0" />
                        <span className="truncate max-w-52">{cloudSyncNotice}</span>
                      </span>
                    ) : currentCloudSavedTime ? (
                      <span className="text-[10px] text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md font-medium flex items-center gap-1">
                        <Cloud className="w-3 h-3 text-sky-600" />
                        <span>Sheet Saved {currentCloudSavedTime}</span>
                      </span>
                    ) : currentSavedTime ? (
                      <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-medium">
                        Local Saved {currentSavedTime}
                      </span>
                    ) : null}
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAutoFormatCode}
                  disabled={!selectedEx}
                  className="px-2.5 py-1 text-xs rounded-lg font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition flex items-center gap-1"
                  title="Normalize indentation to 4 spaces, K&R braces, and keyword spacing"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Auto-Format</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab('quality')}
                  disabled={!selectedEx}
                  className="px-2.5 py-1 text-xs rounded-lg font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition flex items-center gap-1"
                  title="Inspect Lint, Static Analysis & Code-Quality Report"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Analyze</span>
                </button>
                {!isEseMode && (
                  <button
                    type="button"
                    onClick={() => void handleManualSaveDraft()}
                    disabled={!selectedEx || isSavingDraft}
                    className={`px-2.5 py-1 text-xs rounded-lg font-semibold transition border flex items-center gap-1 disabled:opacity-60 ${
                      justSaved !== 'none'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                    title={
                      hasCloudConfig
                        ? 'Save current code to Google Sheet so you can resume from any computer'
                        : 'Save current code draft locally'
                    }
                  >
                    {isSavingDraft ? (
                      <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                    ) : justSaved !== 'none' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : hasCloudConfig ? (
                      <Cloud className="w-3.5 h-3.5 text-sky-600" />
                    ) : (
                      <Save className="w-3.5 h-3.5 text-indigo-600" />
                    )}
                    <span>
                      {isSavingDraft
                        ? 'Saving...'
                        : justSaved === 'cloud'
                        ? 'Saved to Sheet!'
                        : justSaved === 'local'
                        ? 'Saved Locally'
                        : 'Save Draft'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setUseCustomInput(!useCustomInput)}
                  className={`px-2.5 py-1 text-xs rounded-lg font-medium transition border ${
                    useCustomInput
                      ? 'bg-amber-50 text-amber-800 border-amber-300 font-semibold'
                      : 'bg-white text-slate-600 border-slate-300 hover:text-slate-900'
                  }`}
                >
                  Custom Input: {useCustomInput ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={handleResetBoilerplate}
                  className={`px-2.5 py-1 text-xs rounded-lg transition flex items-center gap-1 border ${
                    confirmReset
                      ? 'bg-rose-50 text-rose-700 border-rose-300 font-semibold'
                      : 'text-slate-600 border-transparent hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                  title="Reset code to starter boilerplate"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{confirmReset ? 'Confirm Reset?' : 'Reset'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunPublic}
                  disabled={isRunningPublic || isSubmitting}
                  className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 border border-slate-300 transition shadow-xs disabled:opacity-50"
                >
                  <Play className={`w-3.5 h-3.5 text-emerald-600 ${isRunningPublic ? 'animate-spin' : ''}`} />
                  <span>{isRunningPublic ? 'Running...' : 'Run Public Tests'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSubmitCode}
                  disabled={isSubmitting || isRunningPublic}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition disabled:opacity-50"
                >
                  <Send className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-pulse' : ''}`} />
                  <span>{isSubmitting ? 'Evaluating...' : 'Submit Code'}</span>
                </button>
              </div>
            </div>

            <div className="relative bg-slate-50/50 font-mono text-xs">
              <textarea
                value={code}
                onChange={(e) => handleCodeChange(e.target.value)}
                onPaste={handleCodePaste}
                rows={16}
                spellCheck={false}
                placeholder="public class Main { public static void main(String[] args) { ... } }"
                className="w-full bg-slate-50/30 focus:bg-white text-slate-900 p-4 font-mono text-xs leading-relaxed focus:outline-none resize-y selection:bg-indigo-600 selection:text-white border-none transition"
                style={{ tabSize: 4 }}
              />
            </div>

            {useCustomInput && (
              <div className="border-t border-slate-200 bg-amber-50/40 p-3 space-y-2">
                <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                  Custom Standard Input (System.in):
                </div>
                <textarea
                  rows={2}
                  value={customInputText}
                  onChange={(e) => setCustomInputText(e.target.value)}
                  placeholder="Enter custom input values to feed into Scanner..."
                  className="w-full bg-white border border-amber-200 rounded-lg p-2 font-mono text-xs text-slate-900 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Test Execution & Output Results Console */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setActiveConsoleTab('tests')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'tests'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Test Cases</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('output')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'output'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Console</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('quality')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'quality'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileWarning className="w-3.5 h-3.5 text-amber-600" />
                  <span>Lint &amp; Static Analysis ({analysisResult.issues.length})</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('peer')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'peer'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardCheck className="w-3.5 h-3.5 text-violet-600" />
                  <span>Peer Review Checklist</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('violations')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'violations'
                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                  <span>Proctoring ({localViolations.length})</span>
                </button>
              </div>
              {officialStatus && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">Official Result:</span>
                  <span
                    className={`text-xs font-black px-2.5 py-0.5 rounded-md ${
                      officialStatus === 'ALL TEST CASES PASSED'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : officialStatus === 'PARTIAL PASS'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {officialStatus}
                  </span>
                </div>
              )}
            </div>

            {/* Tab 1: Test Cases */}
            {activeConsoleTab === 'tests' && (
              <div className="p-4 space-y-3">
                {isExamPassed && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Test case(s) passed! Review your output below and click Finish &amp; Exit Exam to close the exam.</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleFinishAndExitExam}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition shadow-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Finish &amp; Exit Exam</span>
                    </button>
                  </div>
                )}
                {!publicTestResult && !privateTestResult ? (
                  <div className="text-center py-6 text-slate-400 text-xs">
                    Click <strong className="text-slate-700">"Run Public Tests"</strong> to test sample cases, or <strong className="text-slate-700">"Submit Code"</strong> to evaluate all test cases.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {publicTestResult && (
                      <div
                        className={`p-3.5 rounded-xl border ${
                          publicTestResult.passed
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-rose-50/70 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            {publicTestResult.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600" />
                            )}
                            Public Test Case #1
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                              publicTestResult.passed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {publicTestResult.passed
                              ? 'PASSED'
                              : publicTestResult.isTimeout
                              ? 'TIMEOUT'
                              : publicTestResult.isError
                              ? 'ERROR'
                              : 'FAILED'}
                          </span>
                        </div>
                        <div className="space-y-2 text-[11px] font-mono">
                          {(publicTestResult.isError || (!publicTestResult.passed && !publicTestResult.actualOutput && publicTestResult.log)) && (
                            <div className="bg-slate-900 text-rose-300 rounded-lg p-2.5 border border-rose-300 overflow-x-auto">
                              <div className="text-[10px] uppercase tracking-wider text-rose-400 font-sans font-bold mb-1">
                                Compilation / Runtime Error Details:
                              </div>
                              <pre className="whitespace-pre-wrap break-words leading-relaxed">{publicTestResult.log}</pre>
                            </div>
                          )}
                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-sans block mb-0.5">Expected Output:</span>
                            <pre className="bg-white/80 border border-slate-200 rounded-lg p-2 text-slate-900 font-semibold whitespace-pre-wrap break-words">
                              {publicTestResult.expectedOutput || '(Empty)'}
                            </pre>
                          </div>
                          {(!publicTestResult.isError || publicTestResult.actualOutput) && (
                            <div>
                              <span className="text-[10px] text-slate-500 uppercase font-sans block mb-0.5">Your Output:</span>
                              <pre
                                className={`bg-white/80 border rounded-lg p-2 font-semibold whitespace-pre-wrap break-words ${
                                  publicTestResult.passed
                                    ? 'border-emerald-200 text-emerald-700'
                                    : 'border-rose-200 text-rose-700'
                                }`}
                              >
                                {publicTestResult.actualOutput ? publicTestResult.actualOutput : '(No output printed)'}
                              </pre>
                            </div>
                          )}
                          {publicTestResult.executionTimeMs !== undefined && (
                            <div className="text-[10px] text-slate-500 font-sans">
                              Execution time: {publicTestResult.executionTimeMs} ms
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {privateTestResult && (
                      <div
                        className={`p-3.5 rounded-xl border ${
                          privateTestResult.passed
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-rose-50/70 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            {privateTestResult.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600" />
                            )}
                            Hidden Grading Test Case #2
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                              privateTestResult.passed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {privateTestResult.passed
                              ? 'PASSED'
                              : privateTestResult.isTimeout
                              ? 'TIMEOUT'
                              : privateTestResult.isError
                              ? 'ERROR'
                              : 'FAILED'}
                          </span>
                        </div>
                        <div className="space-y-2 text-[11px] font-mono">
                          <div className="text-slate-600">
                            Hidden Evaluation Result:{' '}
                            <span className={privateTestResult.passed ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                              {privateTestResult.passed
                                ? 'All constraints satisfied'
                                : privateTestResult.isTimeout
                                ? 'Time limit exceeded'
                                : privateTestResult.isError
                                ? 'Compilation / Runtime Error'
                                : 'Output mismatch'}
                            </span>
                          </div>
                          {privateTestResult.isError && privateTestResult.log && (
                            <div className="bg-slate-900 text-rose-300 rounded-lg p-2.5 border border-rose-300 overflow-x-auto">
                              <pre className="whitespace-pre-wrap break-words leading-relaxed">{privateTestResult.log}</pre>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 font-sans">
                            Private inputs remain hidden to ensure grading integrity.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Console Output */}
            {activeConsoleTab === 'output' && (
              <div className={`p-4 bg-slate-900 font-mono text-xs min-h-28 ${consoleIsError ? 'text-rose-300' : 'text-emerald-400'}`}>
                {customOutputText ? (
                  <pre className="whitespace-pre-wrap break-words">{customOutputText}</pre>
                ) : (
                  <div className="text-slate-500">
                    Console output or compiler errors will appear here after running your code.
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Part 1 — Lint, Static Code Analysis & Code-Quality Report */}
            {activeConsoleTab === 'quality' && (
              <div className="p-4 space-y-5">
                {/* Score Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-900 text-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-300 font-semibold">Quality Score</div>
                    <div className="text-xl font-black mt-0.5">{analysisResult.qualityScore} / 100</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Naming</div>
                    <div className="text-base font-black text-indigo-700">{analysisResult.namingScore} / 25</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Formatting</div>
                    <div className="text-base font-black text-blue-700">{analysisResult.formattingScore} / 25</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Javadoc</div>
                    <div className="text-base font-black text-emerald-700">{analysisResult.commentingScore} / 20</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Static Analysis</div>
                    <div className="text-base font-black text-amber-700">{analysisResult.staticAnalysisScore} / 30</div>
                  </div>
                </div>

                {/* Live Detected Issues */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Detected Style &amp; Static Analysis Issues ({analysisResult.issues.length})
                    </h4>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAutoFormatCode}
                        className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Wand2 className="w-3 h-3" /> Auto-Format Indentation
                      </button>
                      <button
                        type="button"
                        onClick={handleImportDetectedIssues}
                        disabled={analysisResult.issues.length === 0}
                        className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold disabled:opacity-40"
                      >
                        Import into Quality Report
                      </button>
                    </div>
                  </div>

                  {analysisResult.issues.length === 0 ? (
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Clean! Zero Google Java Style or static analysis defects detected.</span>
                    </div>
                  ) : (
                    <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                      {analysisResult.issues.map((issue, i) => (
                        <div
                          key={`${issue.line}_${issue.ruleId}_${i}`}
                          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-800">
                                Line {issue.line}
                              </span>
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {issue.ruleId}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  issue.severity === 'HIGH'
                                    ? 'bg-rose-100 text-rose-800'
                                    : issue.severity === 'MEDIUM'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-200 text-slate-700'
                                }`}
                              >
                                {issue.severity} · {issue.category}
                              </span>
                            </div>
                            <div className="font-semibold text-slate-900">{issue.message}</div>
                            <div className="text-[11px] text-slate-600">Fix: {issue.suggestion}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Editable Code-Quality Report (Issues & Fixes) */}
                <div className="space-y-2 border-t border-slate-200 pt-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Student Code-Quality Report (Detected Issues &amp; Fixes)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Submitted with your code and included in your Practical Lab Record PDF.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddCustomReportRow}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5 text-indigo-600" /> Add Row
                    </button>
                  </div>

                  {currentReportEntries.length === 0 ? (
                    <div className="p-3 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-500 text-center">
                      Click <strong>Import into Quality Report</strong> above (before or after refactoring) or <strong>Add Row</strong> to document issues and fixes.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {currentReportEntries.map((entry, idx) => (
                        <div key={entry.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
                          <div className="md:col-span-2">
                            <input
                              type="text"
                              value={entry.ruleId}
                              onChange={(e) => {
                                const copy = [...currentReportEntries];
                                copy[idx] = { ...entry, ruleId: e.target.value };
                                updateCurrentReportEntries(copy);
                              }}
                              placeholder="Rule ID"
                              className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-[11px] font-mono"
                            />
                          </div>
                          <div className="md:col-span-5">
                            <input
                              type="text"
                              value={entry.detectedIssue}
                              onChange={(e) => {
                                const copy = [...currentReportEntries];
                                copy[idx] = { ...entry, detectedIssue: e.target.value };
                                updateCurrentReportEntries(copy);
                              }}
                              placeholder="Detected issue description"
                              className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs"
                            />
                          </div>
                          <div className="md:col-span-4">
                            <input
                              type="text"
                              value={entry.fixApplied}
                              onChange={(e) => {
                                const copy = [...currentReportEntries];
                                copy[idx] = { ...entry, fixApplied: e.target.value };
                                updateCurrentReportEntries(copy);
                              }}
                              placeholder="Fix applied & verification"
                              className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs"
                            />
                          </div>
                          <div className="md:col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                updateCurrentReportEntries(currentReportEntries.filter((_, i) => i !== idx));
                              }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                              title="Remove row"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tab 4: Part 1 — Peer Code Review Exercise & Checklist */}
            {activeConsoleTab === 'peer' && (
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-violet-50/60 border border-violet-200 rounded-xl p-3">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-600 block mb-1">
                      Peer Reviewer Name
                    </label>
                    <input
                      type="text"
                      value={currentPeerReview.reviewerName}
                      onChange={(e) =>
                        updateCurrentPeerReview({ ...currentPeerReview, reviewerName: e.target.value })
                      }
                      placeholder="e.g., Arjun Kumar"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-600 block mb-1">
                      Reviewer Reg No
                    </label>
                    <input
                      type="text"
                      value={currentPeerReview.reviewerRegNo}
                      onChange={(e) =>
                        updateCurrentPeerReview({ ...currentPeerReview, reviewerRegNo: e.target.value })
                      }
                      placeholder="e.g., 2411012"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-600 block mb-1">
                      Overall Review Verdict
                    </label>
                    <select
                      value={currentPeerReview.overallVerdict}
                      onChange={(e) =>
                        updateCurrentPeerReview({
                          ...currentPeerReview,
                          overallVerdict: e.target.value as PeerReviewRecord['overallVerdict'],
                        })
                      }
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="PENDING">PENDING REVIEW</option>
                      <option value="CHANGES_REQUESTED">CHANGES REQUESTED</option>
                      <option value="APPROVED">APPROVED (STANDARDS MET)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  {currentPeerReview.checklist.map((item, idx) => (
                    <div key={item.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {idx + 1}. {item.criterion}
                        </span>
                        <select
                          value={item.status}
                          onChange={(e) => {
                            const nextChecklist = [...currentPeerReview.checklist];
                            nextChecklist[idx] = {
                              ...item,
                              status: e.target.value as 'PASS' | 'NEEDS_FIX' | 'N_A',
                            };
                            updateCurrentPeerReview({ ...currentPeerReview, checklist: nextChecklist });
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
                            item.status === 'PASS'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                              : item.status === 'NEEDS_FIX'
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-white text-slate-600 border-slate-300'
                          }`}
                        >
                          <option value="PASS">PASS</option>
                          <option value="NEEDS_FIX">NEEDS FIX</option>
                          <option value="N_A">N/A</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={item.comment}
                          onChange={(e) => {
                            const nextChecklist = [...currentPeerReview.checklist];
                            nextChecklist[idx] = { ...item, comment: e.target.value };
                            updateCurrentPeerReview({ ...currentPeerReview, checklist: nextChecklist });
                          }}
                          placeholder="Reviewer comment (e.g., Rename variable `x` to `itemPrice`)"
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={item.resolution}
                          onChange={(e) => {
                            const nextChecklist = [...currentPeerReview.checklist];
                            nextChecklist[idx] = { ...item, resolution: e.target.value };
                            updateCurrentPeerReview({ ...currentPeerReview, checklist: nextChecklist });
                          }}
                          placeholder="Author resolution (e.g., Renamed to camelCase & added Javadoc)"
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tab 3: Local Proctoring Violations */}
            {activeConsoleTab === 'violations' && (
              <div className="p-4 space-y-2">
                <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>Proctoring Incidents Logged This Session:</span>
                  <span className="text-[11px] text-slate-500">
                    Will be synced to Google Sheet upon submission
                  </span>
                </div>
                {localViolations.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>Clean session! No clipboard paste or fullscreen exits recorded.</span>
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {localViolations.map((v) => (
                      <div
                        key={v.id}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span className="font-semibold text-rose-700 font-mono">[{v.type}]</span>
                          <span className="text-slate-700">{v.details}</span>
                        </div>
                        <span className="text-[10px] text-slate-500 font-mono">{v.timestamp}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

