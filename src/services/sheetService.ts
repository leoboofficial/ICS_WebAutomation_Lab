import {
  AssessmentType,
  DEFAULT_RUBRIC_CONFIG,
  DynamicRubricConfig,
  ExamModeConfig,
  Exercise,
  FacultyRecord,
  RubricAutoRule,
  RubricCriterion,
  StudentDraftRecord,
  StudentRecord,
  Submission,
  User,
  Violation,
  StudentLabRecordSubmission,
  LoginAuditRecord,
} from '../types';

/**
 * Service to communicate with Google Apps Script Web App (Code.gs)
 * Configured via environment variables (.env) or localStorage
 */
export class SheetService {
  /**
   * Fetch active exercises from Google Sheets via Apps Script GET with retry & status reporting
   */
  static async fetchActiveExercisesDetailed(
    sheetUrl: string
  ): Promise<{ ok: boolean; exercises: Exercise[]; error?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { ok: false, exercises: [], error: 'Google Sheet URL is not configured.' };
    }

    const mapExercises = (data: any[]): Exercise[] =>
      data.map((item: any, idx: number) => ({
        id: item.id || `EX_${idx + 1}`,
        title: item.title || `Exercise ${idx + 1}`,
        description: item.description || '',
        category: item.category || 'Basic Java & Operators',
        difficulty: (item.difficulty as 'Easy' | 'Medium' | 'Hard') || 'Easy',
        openTime: item.openTime || new Date(Date.now() - 3600000).toISOString(),
        closeTime: item.closeTime || new Date(Date.now() + 3600000 * 24 * 30).toISOString(),
        publicInput: item.publicInput !== undefined ? String(item.publicInput) : '',
        publicOutput: item.publicOutput !== undefined ? String(item.publicOutput) : '',
        privateInput: item.privateInput !== undefined ? String(item.privateInput) : '',
        privateOutput: item.privateOutput !== undefined ? String(item.privateOutput) : '',
        starterCode: item.starterCode || item.starter_code || item.starter || '',
        hints: item.hints !== undefined && item.hints !== null ? String(item.hints) : '',
        assessmentType: (String(item.assessmentType || 'LAB').trim().toUpperCase() === 'ESE'
          ? 'ESE'
          : 'LAB') as AssessmentType,
      }));

    let lastError = 'Failed to fetch exercises from Google Sheets.';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getActiveExercises&t=${Date.now()}`;
        const response = await fetch(url);
        if (response.ok) {
          const text = await response.text();
          let data: any = null;
          try {
            data = JSON.parse(text);
          } catch {
            lastError = 'Apps Script returned invalid JSON instead of exercises.';
          }
          if (Array.isArray(data)) {
            return { ok: true, exercises: mapExercises(data) };
          }
          if (data && typeof data.error === 'string') {
            lastError = data.error;
          }
        } else {
          lastError = `Apps Script returned HTTP ${response.status}.`;
        }
      } catch (err: any) {
        lastError = err?.message || 'Network error fetching exercises.';
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 650));
      }
    }

    console.warn('Failed to fetch active exercises from Google Sheets:', lastError);
    return { ok: false, exercises: [], error: lastError };
  }

  /**
   * Fetch active exercises from Google Sheets via Apps Script GET
   */
  static async fetchActiveExercises(sheetUrl: string): Promise<Exercise[]> {
    const res = await SheetService.fetchActiveExercisesDetailed(sheetUrl);
    return res.exercises;
  }

  /**
   * Helper login wrapper for AuthModal
   */
  static async login(
    email: string,
    regNo: string,
    sheetUrl: string,
    personalEmail?: string,
    deviceId?: string,
    portalRole?: 'FACULTY' | 'STUDENT'
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    return SheetService.verifyLogin(sheetUrl, email, regNo, personalEmail, deviceId, portalRole);
  }

  /**
   * Verify login strictly against Faculty and Students tabs in Google Sheets,
   * recording Student Personal Mail ID & Device ID in LoginAudit.
   */
  static async verifyLogin(
    sheetUrl: string,
    email: string,
    regNo?: string,
    personalEmail?: string,
    deviceId?: string,
    portalRole?: 'FACULTY' | 'STUDENT'
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, error: 'Google Apps Script URL (VITE_APPS_SCRIPT_URL) is not configured.' };
    }
    try {
      const params = new URLSearchParams({
        action: 'login',
        email: email.trim().toLowerCase(),
        regNo: (regNo || '').trim().toUpperCase(),
        personalEmail: (personalEmail || '').trim().toLowerCase(),
        deviceId: (deviceId || '').trim(),
        portalRole: portalRole || '',
      });
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}${params.toString()}&t=${Date.now()}`;
      const response = await fetch(url);
      if (!response.ok) {
        return {
          success: false,
          error: `Google Apps Script returned HTTP ${response.status}. Verify Web App deployment permissions ("Who has access: Anyone").`,
        };
      }
      const rawText = await response.text();
      let data: any;
      try {
        data = JSON.parse(rawText);
      } catch {
        return {
          success: false,
          error: 'Google Apps Script returned an HTML page instead of JSON. Re-deploy Code.gs with "Execute as: Me" and "Who has access: Anyone".',
        };
      }
      const cleanInputEmail = email.trim().toLowerCase();
      const cleanInputReg = (regNo || '').trim().toUpperCase();

      if (data.role && data.role !== 'UNAUTHORIZED') {
        if (portalRole === 'FACULTY' && data.role !== 'FACULTY') {
          return {
            success: false,
            error: `Access Denied: Official Email (${cleanInputEmail}) is not authorized in the Faculty sheet. Please contact the administrator.`,
          };
        }
        if (portalRole === 'STUDENT' && data.role !== 'STUDENT') {
          return {
            success: false,
            error: `Access Denied: Official Email (${cleanInputEmail}) or Reg No (${cleanInputReg}) mismatch. Please check credentials with your course teacher.`,
          };
        }
        return {
          success: true,
          user: {
            role: data.role,
            email: data.email,
            personalEmail: data.personalEmail || personalEmail?.trim().toLowerCase(),
            deviceId: data.deviceId || deviceId,
            multiStudentAlert: data.multiStudentAlert || '',
            name: data.name,
            regNo: data.regNo,
            department: data.department,
            verifiedViaSheet: true,
          },
        };
      }

      const rawError = String(data.error || '');
      if (portalRole === 'FACULTY') {
        const facultyError =
          rawError && !rawError.includes('Students sheet') && !rawError.includes('Reg No')
            ? rawError
            : `Access Denied: Official Email (${cleanInputEmail}) is not authorized in the Faculty sheet. Please contact the administrator.`;
        return { success: false, error: facultyError };
      }

      const studentError =
        rawError && !rawError.includes('in the Students sheet')
          ? rawError
          : `Access Denied: Official Email (${cleanInputEmail}) or Reg No (${cleanInputReg}) mismatch. Please check credentials with your course teacher.`;
      return { success: false, error: studentError };
    } catch (err: any) {
      return { success: false, error: `Connection to Google Sheet failed: ${err.message}` };
    }
  }

  /**
   * Post a new exercise to the Exercises tab (with GET fallback if CORS redirect is blocked)
   */
  static async saveExercise(sheetUrl: string, exercise: Exercise): Promise<{ success: boolean; message?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, message: 'Google Sheets URL is not configured' };
    }

    const payload = {
      id: exercise.id,
      title: exercise.title,
      description: exercise.description,
      category: exercise.category || 'Basic Java & Operators',
      difficulty: exercise.difficulty || 'Easy',
      openTime: exercise.openTime,
      closeTime: exercise.closeTime,
      publicInput: exercise.publicInput !== undefined ? String(exercise.publicInput) : '',
      publicOutput: exercise.publicOutput !== undefined ? String(exercise.publicOutput) : '',
      privateInput: exercise.privateInput !== undefined ? String(exercise.privateInput) : '',
      privateOutput: exercise.privateOutput !== undefined ? String(exercise.privateOutput) : '',
      starterCode: exercise.starterCode || '',
      hints: exercise.hints || '',
      assessmentType: exercise.assessmentType || 'LAB',
    };

    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'saveExercise',
          payload,
        }),
      });

      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (err) {
      console.warn('POST saveExercise network warning, trying GET fallback:', err);
    }

    try {
      const encodedPayload = encodeURIComponent(JSON.stringify(payload));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=saveExercise&payload=${encodedPayload}&t=${Date.now()}`;
      const response = await fetch(getUrl);
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (fallbackErr) {
      console.warn('GET fallback saveExercise failed:', fallbackErr);
    }

    return { success: false, message: 'Could not connect to Google Apps Script. Check Web App deployment permissions.' };
  }

  /**
   * Save submission and batch sync proctoring violations to Submissions and Violations tabs
   */
  static async saveSubmission(
    sheetUrl: string,
    submission: Submission,
    violations: Violation[]
  ): Promise<boolean> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return false;
    const payload = {
      submission: {
        timestamp: submission.timestamp || new Date().toISOString(),
        studentEmail: submission.studentEmail,
        personalEmail: submission.personalEmail || '',
        deviceId: submission.deviceId || '',
        regNo: submission.regNo,
        studentName: submission.studentName || '',
        exerciseId: submission.exerciseId,
        exerciseTitle: submission.exerciseTitle || '',
        assessmentType: submission.assessmentType || 'LAB',
        status: submission.status,
        score: submission.score,
        sourceCode: submission.code,
        submissionType: submission.submissionType || 'SUBMIT',
        qualityArtifact: submission.qualityArtifact || null,
      },
      violations: violations.map((v) => ({
        timestamp: v.timestamp,
        studentEmail: v.studentEmail || submission.studentEmail,
        personalEmail: v.personalEmail || submission.personalEmail || '',
        deviceId: v.deviceId || submission.deviceId || '',
        regNo: v.regNo || submission.regNo,
        studentName: v.studentName || submission.studentName || '',
        exerciseId: v.exerciseId || submission.exerciseId,
        type: v.type,
        details: v.details,
        severity: v.severity,
      })),
    };

    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'submit',
          payload,
        }),
      });
      if (response.ok) {
        return true;
      }
    } catch (err) {
      console.warn('POST saveSubmission failed, trying GET fallback:', err);
    }

    try {
      const compactPayload = {
        ...payload,
        submission: {
          ...payload.submission,
          sourceCode: (payload.submission.sourceCode || '').slice(0, 1200),
        },
      };
      const encoded = encodeURIComponent(JSON.stringify(compactPayload));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=submit&payload=${encoded}&t=${Date.now()}`;
      const res = await fetch(getUrl);
      if (res.ok) return true;
    } catch (getErr) {
      console.warn('Failed to sync submission to Google Sheet:', getErr);
    }
    return false;
  }

  /**
   * Student: Submit full Lab Record to Google Sheet for Faculty Rubric Evaluation
   */
  static async submitLabRecord(
    sheetUrl: string,
    record: StudentLabRecordSubmission
  ): Promise<{ success: boolean; message?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, message: 'Google Sheet URL not configured' };
    }

    const payload = {
      id: record.id,
      studentEmail: record.studentEmail,
      personalEmail: record.personalEmail || record.loggedGmail || '',
      deviceId: record.deviceId || '',
      multiStudentAlert: record.multiStudentAlert || '',
      regNo: record.regNo,
      studentName: record.studentName,
      completedExercisesCount: record.completedExercisesCount,
      totalExercisesCount: record.totalExercisesCount,
      antiCheatingViolationsCount: record.antiCheatingViolationsCount,
      assessmentType: record.assessmentType || 'LAB',
      timestamp: record.timestamp || new Date().toISOString(),
    };

    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'submitLabRecord', payload }),
      });
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (err) {
      console.warn('POST submitLabRecord failed, trying GET fallback:', err);
    }

    try {
      const encoded = encodeURIComponent(JSON.stringify(payload));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=submitLabRecord&payload=${encoded}&t=${Date.now()}`;
      const response = await fetch(getUrl);
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (getErr) {
      console.warn('GET fallback submitLabRecord failed:', getErr);
    }

    return { success: false, message: 'Could not sync record to Google Sheet.' };
  }

  /**
   * Faculty: Save 10-Mark Rubric Evaluation to Google Sheet (Evaluations tab)
   */
  static async saveEvaluation(
    sheetUrl: string,
    evaluation: StudentLabRecordSubmission
  ): Promise<{ success: boolean; message?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, message: 'Google Sheet URL not configured' };
    }

    const payload = {
      id: evaluation.id,
      studentEmail: evaluation.studentEmail,
      personalEmail: evaluation.personalEmail || evaluation.loggedGmail || '',
      deviceId: evaluation.deviceId || '',
      multiStudentAlert: evaluation.multiStudentAlert || '',
      regNo: evaluation.regNo,
      studentName: evaluation.studentName,
      status: evaluation.status,
      assessmentType: evaluation.assessmentType || 'LAB',
      rubrics: evaluation.rubrics,
      dynamicScores: evaluation.dynamicScores || {},
      maxTotalMarks: evaluation.maxTotalMarks,
      antiCheatingViolationsCount: evaluation.antiCheatingViolationsCount,
      facultyRemarks: evaluation.facultyRemarks,
      evaluatedBy: evaluation.evaluatedBy,
      evaluatedAt: evaluation.evaluatedAt || new Date().toISOString(),
    };

    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'saveEvaluation', payload }),
      });
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (err) {
      console.warn('POST saveEvaluation failed, trying GET fallback:', err);
    }

    try {
      const encoded = encodeURIComponent(JSON.stringify(payload));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=saveEvaluation&payload=${encoded}&t=${Date.now()}`;
      const response = await fetch(getUrl);
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) {
          return { success: true, message: data.message };
        }
      }
    } catch (getErr) {
      console.warn('GET fallback saveEvaluation failed:', getErr);
    }

    return { success: false, message: 'Failed to record evaluation in Google Sheet.' };
  }

  /**
   * Fetch all rubric evaluations from Google Sheets
   */
  static async fetchEvaluations(sheetUrl: string): Promise<StudentLabRecordSubmission[]> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return [];
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getEvaluations&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          return data.map((item: any) => ({
            ...item,
            assessmentType: (String(item.assessmentType || 'LAB').trim().toUpperCase() === 'ESE'
              ? 'ESE'
              : 'LAB') as AssessmentType,
          }));
        }
      }
    } catch (err) {
      console.warn('Failed to fetch evaluations from Google Sheets:', err);
    }
    return [];
  }

  /**
   * Fetch student submissions from Google Sheets Submissions tab
   */
  static async fetchSubmissions(sheetUrl: string): Promise<Submission[]> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return [];
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getSubmissions&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          return data.map((item: any) => {
            let qualityArtifact = item.qualityArtifact;
            if (!qualityArtifact && typeof item.qualityArtifactJson === 'string' && item.qualityArtifactJson.trim()) {
              try {
                qualityArtifact = JSON.parse(item.qualityArtifactJson);
              } catch {
                qualityArtifact = undefined;
              }
            }
            return {
              ...item,
              assessmentType: (String(item.assessmentType || 'LAB').trim().toUpperCase() === 'ESE'
                ? 'ESE'
                : 'LAB') as AssessmentType,
              submissionType:
                String(item.submissionType || 'SUBMIT').trim().toUpperCase() === 'RUN'
                  ? 'RUN'
                  : 'SUBMIT',
              qualityArtifact,
            };
          });
        }
      }
    } catch (err) {
      console.warn('Failed to fetch submissions from Google Sheets:', err);
    }
    return [];
  }

  /**
   * Fetch all student LoginAudit records (Mail ID & Device ID tracking) from Google Sheets
   */
  static async fetchLoginAudit(sheetUrl: string): Promise<LoginAuditRecord[]> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return [];
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getLoginAudit&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          return data;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch LoginAudit from Google Sheets:', err);
    }
    return [];
  }

  /**
   * Fetch enrolled students directly from Students tab in Google Sheets
   */
  static async fetchStudents(sheetUrl: string): Promise<StudentRecord[]> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return [];
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getStudents&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          return data;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch students from Google Sheets:', err);
    }
    return [];
  }

  /**
   * Save/enroll a student in the Students tab in Google Sheets
   */
  static async saveStudent(sheetUrl: string, student: StudentRecord): Promise<{ success: boolean; message?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, message: 'Google Sheet URL not configured' };
    }
    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'addStudent', payload: student }),
      });
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) return { success: true, message: data.message };
      }
    } catch (err) {
      console.warn('POST addStudent failed, trying GET fallback:', err);
    }
    try {
      const encoded = encodeURIComponent(JSON.stringify(student));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=addStudent&payload=${encoded}&t=${Date.now()}`;
      const response = await fetch(getUrl);
      if (response.ok) {
        const data = await response.json().catch(() => null);
        if (data && data.success) return { success: true, message: data.message };
      }
    } catch (fallbackErr) {
      console.warn('GET fallback addStudent failed:', fallbackErr);
    }
    return { success: false, message: 'Failed to save student to Google Sheet.' };
  }

  /**
   * Shared helper for Coordinator / Faculty action requests (POST with GET fallback)
   */
  private static async callAppsScriptAction(
    sheetUrl: string,
    action: string,
    payload: any
  ): Promise<any> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, error: 'Google Apps Script URL (VITE_APPS_SCRIPT_URL) is not configured.' };
    }
    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload }),
      });
      if (response.ok) {
        const text = await response.text();
        try {
          return JSON.parse(text);
        } catch {
          return {
            success: false,
            error: 'Apps Script returned HTML instead of JSON. Deploy Code.gs as a New version with "Who has access: Anyone".',
          };
        }
      }
    } catch (err) {
      console.warn(`POST ${action} failed, trying GET fallback:`, err);
    }

    try {
      const encoded = encodeURIComponent(JSON.stringify(payload || {}));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=${encodeURIComponent(action)}&payload=${encoded}&t=${Date.now()}`;
      const response = await fetch(getUrl);
      if (response.ok) {
        const text = await response.text();
        try {
          return JSON.parse(text);
        } catch {
          return {
            success: false,
            error: 'Apps Script returned HTML instead of JSON. Deploy Code.gs as a New version.',
          };
        }
      }
    } catch (fallbackErr: any) {
      return { success: false, error: `Connection failed: ${fallbackErr.message}` };
    }
    return { success: false, error: 'Unable to reach Google Apps Script Web App.' };
  }

  static async coordinatorLogin(
    sheetUrl: string,
    username: string,
    password: string
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    const data = await SheetService.callAppsScriptAction(sheetUrl, 'coordinatorLogin', {
      username: username.trim(),
      password,
    });
    if (data && data.success) {
      return {
        success: true,
        user: {
          role: 'COORDINATOR',
          username: data.username || 'coordinator',
          email: data.officialEmail || data.email || '',
          name: data.name || 'Course Coordinator',
          department: data.department || 'Course Administration',
          verifiedViaSheet: true,
          mustChangePassword: Boolean(data.mustChangePassword),
        },
      };
    }
    return { success: false, error: data?.error || 'Invalid Coordinator credentials.' };
  }

  static async coordinatorChangePassword(
    sheetUrl: string,
    currentPassword: string,
    newPassword: string,
    officialEmail?: string
  ): Promise<{ success: boolean; officialEmail?: string; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'coordinatorChangePassword', {
      currentPassword,
      newPassword,
      officialEmail: (officialEmail || '').trim().toLowerCase(),
    });
  }

  static async coordinatorSendOtp(
    sheetUrl: string,
    email: string
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'coordinatorSendOtp', {
      email: email.trim().toLowerCase(),
    });
  }

  static async coordinatorVerifyOtp(
    sheetUrl: string,
    email: string,
    otp: string
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'coordinatorVerifyOtp', {
      email: email.trim().toLowerCase(),
      otp: otp.trim(),
    });
  }

  static async coordinatorResetPassword(
    sheetUrl: string,
    email: string,
    otp: string,
    newPassword: string
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'coordinatorResetPassword', {
      email: email.trim().toLowerCase(),
      otp: otp.trim(),
      newPassword,
    });
  }

  static async fetchFaculty(sheetUrl: string): Promise<FacultyRecord[]> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return [];
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getFaculty&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          return data;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch faculty list from Google Sheets:', err);
    }
    return [];
  }

  static async saveFaculty(
    sheetUrl: string,
    handler: FacultyRecord,
    originalEmail?: string
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'saveFaculty', {
      email: handler.email.trim().toLowerCase(),
      name: handler.name.trim(),
      department: handler.department.trim(),
      originalEmail: originalEmail ? originalEmail.trim().toLowerCase() : undefined,
    });
  }

  /**
   * Fetch live Exam Mode configuration (LAB vs ESE Practical Mode)
   */
  static async fetchExamConfig(sheetUrl: string): Promise<ExamModeConfig> {
    const fallback: ExamModeConfig = {
      eseEnabled: false,
      eseTitle: 'End Semester Practical Examination',
    };
    if (!sheetUrl || !sheetUrl.startsWith('http')) return fallback;
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getExamConfig&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data && typeof data.eseEnabled !== 'undefined') {
          return {
            eseEnabled: Boolean(data.eseEnabled),
            eseTitle: String(data.eseTitle || 'End Semester Practical Examination'),
            updatedBy: data.updatedBy || '',
            updatedAt: data.updatedAt || '',
          };
        }
      }
    } catch (err) {
      console.warn('Failed to fetch ExamConfig from Google Sheets:', err);
    }
    return fallback;
  }

  /**
   * Faculty: Save Exam Mode toggle (ESE ON/OFF) & Exam Title to ExamConfig tab
   */
  static async saveExamConfig(
    sheetUrl: string,
    config: ExamModeConfig
  ): Promise<{ success: boolean; eseEnabled?: boolean; eseTitle?: string; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'saveExamConfig', {
      eseEnabled: Boolean(config.eseEnabled),
      eseTitle: (config.eseTitle || 'End Semester Practical Examination').trim(),
      updatedBy: config.updatedBy || 'Faculty Admin',
    });
  }

  /**
   * Fetch dynamic LAB and ESE Rubric criteria from RubricTemplates tab
   */
  static async fetchRubricTemplates(sheetUrl: string): Promise<DynamicRubricConfig> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return DEFAULT_RUBRIC_CONFIG;
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getRubricTemplates&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data && (Array.isArray(data.LAB) || Array.isArray(data.ESE))) {
          const sanitizeList = (list: any[], fallbackList: RubricCriterion[]): RubricCriterion[] => {
            if (!Array.isArray(list) || list.length === 0) return fallbackList;
            return list
              .filter((c) => c && String(c.label || '').trim().length > 0)
              .map((c, idx) => ({
                id: String(c.id || `crit_${idx + 1}`).trim(),
                label: String(c.label).trim(),
                description: String(c.description || '').trim(),
                maxMarks: Math.max(0.5, Number(c.maxMarks) || 1),
                autoRule: (c.autoRule || 'MANUAL') as RubricAutoRule,
              }));
          };

          return {
            LAB: sanitizeList(data.LAB, DEFAULT_RUBRIC_CONFIG.LAB),
            ESE: sanitizeList(data.ESE, DEFAULT_RUBRIC_CONFIG.ESE),
          };
        }
      }
    } catch (err) {
      console.warn('Failed to fetch RubricTemplates from Google Sheets:', err);
    }
    return DEFAULT_RUBRIC_CONFIG;
  }

  /**
   * Faculty: Save customized LAB & ESE Rubric criteria to RubricTemplates tab
   */
  static async saveRubricTemplates(
    sheetUrl: string,
    config: DynamicRubricConfig
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'saveRubricTemplates', config);
  }

  /**
   * Student: Fetch all cloud-saved code drafts from StudentDrafts tab for cross-device sync
   */
  static async fetchStudentDrafts(
    sheetUrl: string,
    regNo?: string,
    email?: string
  ): Promise<{ success: boolean; drafts: StudentDraftRecord[]; unsupported?: boolean; error?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, drafts: [], error: 'Google Sheet URL not configured.' };
    }
    const cleanReg = (regNo || '').trim().toUpperCase();
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanReg && !cleanEmail) {
      return { success: true, drafts: [] };
    }

    try {
      const params = new URLSearchParams({
        action: 'getStudentDrafts',
        regNo: cleanReg,
        email: cleanEmail,
      });
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}${params.toString()}&t=${Date.now()}`;
      const response = await fetch(url);
      if (response.ok) {
        const text = await response.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          return { success: false, drafts: [], error: 'Apps Script returned invalid JSON.' };
        }
        if (data && typeof data.error === 'string' && data.error.toLowerCase().includes('unknown action')) {
          return { success: false, drafts: [], unsupported: true, error: data.error };
        }
        const rawDrafts = Array.isArray(data) ? data : Array.isArray(data?.drafts) ? data.drafts : null;
        if (rawDrafts) {
          const drafts: StudentDraftRecord[] = rawDrafts
            .filter((d: any) => d && d.exerciseId)
            .map((d: any) => ({
              exerciseId: String(d.exerciseId).trim(),
              regNo: String(d.regNo || cleanReg).trim().toUpperCase(),
              studentEmail: String(d.studentEmail || cleanEmail).trim().toLowerCase(),
              studentName: d.studentName ? String(d.studentName) : '',
              code: d.code !== undefined && d.code !== null ? String(d.code) : '',
              updatedAt: String(d.updatedAt || ''),
              qualityState: d.qualityState && typeof d.qualityState === 'object' ? d.qualityState : undefined,
            }));
          return { success: true, drafts };
        }
      }
    } catch (err: any) {
      console.warn('Failed to fetch student drafts from Google Sheets:', err);
      return { success: false, drafts: [], error: err?.message || 'Network error' };
    }
    return { success: false, drafts: [], error: 'Unable to fetch drafts from Google Sheet.' };
  }

  /**
   * Student: Save/upsert current exercise code & quality notes to StudentDrafts tab in Google Sheet
   */
  static async saveDraft(
    sheetUrl: string,
    draft: StudentDraftRecord,
    options?: { keepalive?: boolean }
  ): Promise<{ success: boolean; updatedAt?: string; unsupported?: boolean; error?: string }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) {
      return { success: false, error: 'Google Sheet URL not configured.' };
    }
    const payload = {
      exerciseId: draft.exerciseId,
      regNo: (draft.regNo || '').trim().toUpperCase(),
      studentEmail: (draft.studentEmail || '').trim().toLowerCase(),
      studentName: draft.studentName || '',
      code: draft.code,
      qualityState: draft.qualityState || null,
    };

    try {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'saveDraft', payload }),
        keepalive: Boolean(options?.keepalive),
      });
      if (response.ok) {
        const text = await response.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          return { success: false, error: 'Apps Script returned HTML instead of JSON.' };
        }
        if (data?.error && String(data.error).toLowerCase().includes('unknown action')) {
          return { success: false, unsupported: true, error: data.error };
        }
        if (data?.success) {
          return { success: true, updatedAt: data.updatedAt || new Date().toISOString() };
        }
        return { success: false, error: data?.error || 'Failed to save draft to Google Sheet.' };
      }
    } catch (err) {
      console.warn('POST saveDraft failed, trying GET fallback if payload fits URL limit:', err);
    }

    try {
      const encoded = encodeURIComponent(JSON.stringify(payload));
      const getUrl = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=saveDraft&payload=${encoded}&t=${Date.now()}`;
      if (getUrl.length < 7000) {
        const response = await fetch(getUrl);
        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data?.error && String(data.error).toLowerCase().includes('unknown action')) {
            return { success: false, unsupported: true, error: data.error };
          }
          if (data?.success) {
            return { success: true, updatedAt: data.updatedAt || new Date().toISOString() };
          }
        }
      }
    } catch (fallbackErr: any) {
      return { success: false, error: fallbackErr?.message || 'Network error saving draft.' };
    }

    return { success: false, error: 'Could not sync draft to Google Sheet.' };
  }

  /**
   * Student: Delete a cloud-saved draft when boilerplate is explicitly reset
   */
  static async deleteDraft(
    sheetUrl: string,
    exerciseId: string,
    regNo?: string,
    studentEmail?: string
  ): Promise<{ success: boolean }> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return { success: false };
    const res = await SheetService.callAppsScriptAction(sheetUrl, 'deleteDraft', {
      exerciseId,
      regNo: (regNo || '').trim().toUpperCase(),
      studentEmail: (studentEmail || '').trim().toLowerCase(),
    });
    return { success: Boolean(res?.success) };
  }

  static async fetchEseMappings(sheetUrl: string): Promise<Record<string, string[]>> {
    if (!sheetUrl || !sheetUrl.startsWith('http')) return {};
    try {
      const url = `${sheetUrl}${sheetUrl.includes('?') ? '&' : '?'}action=getEseMappings&t=${Date.now()}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') return data;
      }
    } catch (e) {
      console.warn('Failed to fetch ESE mappings:', e);
    }
    return {};
  }

  static async saveEseMapping(
    sheetUrl: string,
    regNo: string,
    exerciseIds: string[],
    updatedBy?: string
  ): Promise<{ success: boolean; message?: string }> {
    return SheetService.callAppsScriptAction(sheetUrl, 'saveEseMapping', {
      regNo: regNo.trim().toUpperCase(),
      exerciseIds,
      updatedBy: updatedBy || 'Faculty Admin',
    });
  }
}
