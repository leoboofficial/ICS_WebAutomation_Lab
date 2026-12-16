import React, { useState, useEffect, useMemo } from 'react';
import { StudentRecord, Exercise } from '../../types';
import { GraduationCap, Check, BookOpen, Search, Users } from 'lucide-react';

interface EseMappingManagerProps {
  students: StudentRecord[];
  exercises: Exercise[];
  eseMappings: Record<string, string[]>;
  onSaveEseMapping: (regNo: string, exerciseIds: string[]) => void;
}

export const EseMappingManager: React.FC<EseMappingManagerProps> = ({
  students,
  exercises,
  eseMappings,
  onSaveEseMapping,
}) => {
  const eseExercises = useMemo(
    () => exercises.filter((e) => (e.assessmentType || 'LAB').trim().toUpperCase() === 'ESE'),
    [exercises]
  );
  const [showAllExercises, setShowAllExercises] = useState(false);
  const availableExercises = showAllExercises || eseExercises.length === 0 ? exercises : eseExercises;

  const [studentSearch, setStudentSearch] = useState('');
  const [selectedRegNo, setSelectedRegNo] = useState<string>(
    () => (students[0]?.regNo || '').trim().toUpperCase()
  );
  const [assignedMap, setAssignedMap] = useState<Record<string, string[]>>(() => eseMappings || {});

  useEffect(() => {
    setAssignedMap(eseMappings || {});
  }, [eseMappings]);

  useEffect(() => {
    if (!selectedRegNo && students.length > 0) {
      setSelectedRegNo((students[0].regNo || '').trim().toUpperCase());
    }
  }, [students, selectedRegNo]);

  const normalizedSelectedReg = selectedRegNo.trim().toUpperCase();
  const currentAssignedIds = assignedMap[normalizedSelectedReg] || [];

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.regNo.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const handleToggleExercise = (exerciseId: string) => {
    if (!normalizedSelectedReg) return;
    const current = new Set(currentAssignedIds);
    if (current.has(exerciseId)) {
      current.delete(exerciseId);
    } else {
      current.add(exerciseId);
    }
    const nextList = Array.from(current);
    const updated = { ...assignedMap, [normalizedSelectedReg]: nextList };
    setAssignedMap(updated);
    onSaveEseMapping(normalizedSelectedReg, nextList);
  };

  const handleAssignAllToAll = () => {
    const targetList = eseExercises.length > 0 ? eseExercises : availableExercises;
    const allExIds = targetList.map((e) => e.id);
    const updated: Record<string, string[]> = { ...assignedMap };
    students.forEach((s) => {
      const reg = (s.regNo || '').trim().toUpperCase();
      if (!reg) return;
      updated[reg] = allExIds;
      onSaveEseMapping(reg, allExIds);
    });
    setAssignedMap(updated);
  };

  const handleClearStudentMapping = () => {
    if (!normalizedSelectedReg) return;
    const updated = { ...assignedMap, [normalizedSelectedReg]: [] };
    setAssignedMap(updated);
    onSaveEseMapping(normalizedSelectedReg, []);
  };

  const selectedStudentObj = students.find(
    (s) => (s.regNo || '').trim().toUpperCase() === normalizedSelectedReg
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-rose-600" />
            ESE Student-Exercise Mapping
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Map specific ESE Practical exercises to individual students. In ESE Exam mode, students see only their faculty-mapped exercises.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {exercises.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAllExercises((prev) => !prev)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border transition ${
                showAllExercises
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {showAllExercises ? 'Showing All Exercises' : `ESE Only (${eseExercises.length})`}
            </button>
          )}
          {availableExercises.length > 0 && (
            <button
              type="button"
              onClick={handleAssignAllToAll}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition shadow-xs"
            >
              Assign All {eseExercises.length > 0 ? 'ESE' : 'Listed'} Exercises to All Students
            </button>
          )}
        </div>
      </div>

      {availableExercises.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
          <BookOpen className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-bold text-slate-800">No Practical Questions Found</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Please create or schedule exercises with Assessment Type set to <strong>ESE</strong> in the &quot;Exercises &amp; Test Cases&quot; tab before mapping them to students.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Student List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700 uppercase">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-rose-600" />
                  Enrolled Students ({students.length})
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search student name or RegNo..."
                  className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                />
              </div>
            </div>
            <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
              {filteredStudents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No students match your search.
                </div>
              ) : (
                filteredStudents.map((s) => {
                  const reg = (s.regNo || '').trim().toUpperCase();
                  const isSelected = reg === normalizedSelectedReg;
                  const count = (assignedMap[reg] || []).length;
                  return (
                    <button
                      key={reg}
                      onClick={() => setSelectedRegNo(reg)}
                      className={`w-full text-left p-3.5 transition flex items-center justify-between ${
                        isSelected
                          ? 'bg-rose-50/80 border-l-4 border-rose-600 text-slate-900 font-bold'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-bold text-slate-900">{s.name}</div>
                        <div className="text-[11px] font-mono text-indigo-600">{reg}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          count > 0
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {count} Mapped
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Exercise Mapping Panel */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Configuring Mappings For
                </div>
                <h3 className="text-lg font-black text-slate-900">
                  {selectedStudentObj?.name || normalizedSelectedReg || 'Select a Student'}
                  {normalizedSelectedReg && (
                    <span className="text-xs font-mono font-normal text-indigo-600 ml-2">
                      ({normalizedSelectedReg})
                    </span>
                  )}
                </h3>
              </div>
              {currentAssignedIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearStudentMapping}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition"
                >
                  Clear All ({currentAssignedIds.length})
                </button>
              )}
            </div>

            {eseExercises.length === 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                No exercises are currently tagged as <strong>ESE</strong>, so all exercises from the sheet are listed below for mapping.
              </div>
            )}

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="text-xs font-bold text-slate-700">
                Click Exercises to Assign / Unassign for {normalizedSelectedReg}:
              </div>
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {availableExercises.map((ex) => {
                  const isAssigned = currentAssignedIds.includes(ex.id);
                  const isEseType = (ex.assessmentType || 'LAB').trim().toUpperCase() === 'ESE';
                  return (
                    <div
                      key={ex.id}
                      onClick={() => handleToggleExercise(ex.id)}
                      className={`p-3.5 rounded-xl border cursor-pointer transition flex items-center justify-between ${
                        isAssigned
                          ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950 font-semibold shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="pr-3">
                        <div className="text-xs font-bold flex flex-wrap items-center gap-2">
                          <span className="font-mono text-indigo-600">{ex.id}</span>
                          <span>{ex.title}</span>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${
                              isEseType
                                ? 'bg-rose-100 text-rose-700 border border-rose-200'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {isEseType ? 'ESE' : 'LAB'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {ex.category} · {ex.difficulty}
                        </div>
                      </div>
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition ${
                          isAssigned ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-transparent'
                        }`}
                      >
                        <Check className="w-4 h-4" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
