import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  UserPlus,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { Student } from '../types';
import { AddStudentModal } from '../components/AddStudentModal';

interface StudentsPageProps {
  onSelectStudent: (id: number) => void;
}

export const StudentsPage: React.FC<StudentsPageProps> = ({ onSelectStudent }) => {
  const [students, setStudents] = useState<Student[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [syncingMap, setSyncingMap] = useState<Record<number, boolean>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isInitialMount = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const allStudentsRef = useRef<Student[] | null>(null);
  const unfilteredTotalRef = useRef<number>(0);

  const filterLocally = (list: Student[], query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.github_username.toLowerCase().includes(q) ||
        (s.display_name && s.display_name.toLowerCase().includes(q))
    );
  };

  const fetchStudents = async (
    targetPage = page,
    targetLimit = limit,
    targetQuery = searchQuery,
    showFullLoading = false
  ) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (showFullLoading) {
      setIsLoading(true);
    } else {
      setIsFetching(true);
    }

    try {
      const cleanQuery = targetQuery.trim();
      const data = await api.getStudents(
        {
          q: cleanQuery || undefined,
          page: targetPage,
          limit: targetLimit,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;

      if (!cleanQuery) {
        unfilteredTotalRef.current = data.total;
        allStudentsRef.current = data.total <= targetLimit ? data.items : null;
      }

      setStudents(data.items);
      setTotal(data.total);
      setPages(data.pages);
      setPage(data.page);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Failed to fetch students:', err);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsFetching(false);
      }
    }
  };

  // Immediate initial load on mount (hits prefetched cache when available)
  useEffect(() => {
    fetchStudents(1, limit, '', true);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Instant client-side search when all students fit on 1 page; 200ms debounced server search for 50+ students
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    if (allStudentsRef.current !== null && unfilteredTotalRef.current <= limit) {
      const filtered = filterLocally(allStudentsRef.current, searchQuery);
      setStudents(filtered);
      setTotal(filtered.length);
      setPages(filtered.length > 0 ? 1 : 0);
      setPage(1);
      return;
    }

    const delay = searchQuery === '' ? 0 : 200;
    const timer = setTimeout(() => {
      setPage(1);
      fetchStudents(1, limit, searchQuery, false);
    }, delay);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Only poll sync status while a student is actively syncing
  const hasActiveSync = Object.values(syncingMap).some(Boolean);
  useEffect(() => {
    if (!hasActiveSync) return;

    let isMounted = true;
    const checkSyncStatus = async () => {
      try {
        const status = await api.getSyncStatus();
        if (!isMounted) return;
        const activeIds: number[] = status.active_students_syncing || [];
        if (activeIds.length > 0) {
          const newMap: Record<number, boolean> = {};
          activeIds.forEach((id) => {
            newMap[id] = true;
          });
          setSyncingMap(newMap);
        } else {
          setSyncingMap({});
          fetchStudents(page, limit, searchQuery, false);
        }
      } catch (err) {
        // Polling error silently ignored
      }
    };

    const interval = setInterval(checkSyncStatus, 2500);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [hasActiveSync]);

  const handleSyncStudent = async (e: React.MouseEvent, studentId: number) => {
    e.stopPropagation();
    setSyncingMap((prev) => ({ ...prev, [studentId]: true }));
    setStatusMessage(null);

    try {
      const res = await api.syncStudent(studentId, false);
      setStatusMessage(`Sync complete: ${res.details?.new_prs ?? 0} new PRs, ${res.details?.updated_prs ?? 0} updated.`);
      await fetchStudents();
    } catch (err: any) {
      setStatusMessage(`Sync failed: ${err.message}`);
    } finally {
      setSyncingMap((prev) => ({ ...prev, [studentId]: false }));
    }
  };

  const handleDeleteStudent = async (e: React.MouseEvent, studentId: number, studentName: string) => {
    e.stopPropagation();
    if (
      !window.confirm(
        `Are you sure you want to permanently delete "${studentName}"?\n\nWarning: This will permanently delete this student and all their tracked pull requests from the database.`
      )
    ) {
      return;
    }

    try {
      await api.deleteStudent(studentId, true);
      setStatusMessage(`Student "${studentName}" was permanently deleted.`);
      fetchStudents();
    } catch (err: any) {
      alert(`Failed to delete student: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="border-l-4 border-[#0d3824] pl-3.5 py-0.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#09261a] tracking-tight">Student Directory</h2>
          <p className="text-xs sm:text-sm text-[#4a5a50] font-medium mt-0.5">
            Monitor students, track their open-source contributions, and run GitHub synchronizations.
          </p>
        </div>

        <button
          onClick={() => setIsAddModalOpen(true)}
          className="inline-flex items-center gap-2.5 px-4 py-2.5 bg-[#0d3824] hover:bg-[#072416] text-white text-sm font-semibold rounded-xl shadow-xs transition-colors"
        >
          <UserPlus className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} />
          <span>Add Student</span>
        </button>
      </div>

      {statusMessage && (
        <div className="p-3.5 bg-[#eaf4ed] border border-[#d6ecdc] text-[#1e613b] rounded-2xl text-xs flex items-center justify-between">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="text-[#1e613b] font-bold ml-4">
            ✕
          </button>
        </div>
      )}

      {/* Search Bar with Clear Cross Button */}
      <div className="relative">
        <Search className="w-4 h-4 text-[#718076] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search students by GitHub username or display name..."
          className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-white rounded-xl border border-[#ede6db] focus:outline-none focus:ring-2 focus:ring-[#0d3824]/20 focus:border-[#0d3824] transition-colors shadow-xs text-[#11241a]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#718076] hover:text-[#11241a] hover:bg-[#faf6ee] transition-colors"
            title="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-[#ede6db] overflow-hidden shadow-xs">
        {isFetching && (
          <div className="px-4 py-1.5 bg-[#faf6ee] border-b border-[#ede6db] text-xs font-medium text-[#516358] flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0d3824]" />
            <span>Updating results...</span>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#ede6db] bg-[#faf6ee]/70 text-xs font-bold text-[#516358] uppercase tracking-wider">
                <th className="py-3.5 px-4">Student</th>
                <th className="py-3.5 px-4">GitHub Username</th>
                <th className="py-3.5 px-4 text-center">PRs Today</th>
                <th className="py-3.5 px-4 text-center">Total PRs</th>
                <th className="py-3.5 px-4 text-center">Merged</th>
                <th className="py-3.5 px-4 text-center">Open</th>
                <th className="py-3.5 px-4 text-center">Unmerged</th>
                <th className="py-3.5 px-4">Merge Ratio</th>
                <th className="py-3.5 px-4">Last Synced</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm text-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    Loading student directory...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    No students found. Click "Add Student" above to start tracking.
                  </td>
                </tr>
              ) : (
                students.map((student) => {
                  const isSyncing = syncingMap[student.id] || false;
                  return (
                    <tr
                      key={student.id}
                      onClick={() => onSelectStudent(student.id)}
                      className="hover:bg-slate-50/80 cursor-pointer transition-colors group"
                    >
                      {/* Name / Avatar */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-700 font-bold flex items-center justify-center border border-slate-200 text-sm">
                            {student.github_username.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 group-hover:text-emerald-700 transition-colors text-sm">
                              {student.display_name || student.github_username}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* GitHub Link */}
                      <td className="py-3.5 px-4">
                        <a
                          href={student.profile_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 hover:text-emerald-700"
                        >
                          @{student.github_username}
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                        </a>
                      </td>

                      {/* PRs Today Badge */}
                      <td className="py-3.5 px-4 text-center">
                        <span
                          className={`inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                            student.prs_today > 0
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {student.prs_today}
                        </span>
                      </td>

                      {/* Counts */}
                      <td className="py-3.5 px-4 text-center font-bold text-slate-900 text-sm">
                        {student.total_prs}
                      </td>
                      <td className="py-3.5 px-4 text-center font-bold text-emerald-700 text-sm">
                        {student.merged_prs}
                      </td>
                      <td className="py-3.5 px-4 text-center font-bold text-blue-700 text-sm">
                        {student.open_prs}
                      </td>
                      <td className="py-3.5 px-4 text-center font-semibold text-slate-400 text-sm">
                        {student.closed_unmerged_prs}
                      </td>

                      {/* Merge Ratio */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <div className="w-16 bg-slate-100 h-2 rounded-full overflow-hidden">
                            <div
                              className="bg-emerald-500 h-full rounded-full"
                              style={{ width: `${student.merge_percentage}%` }}
                            />
                          </div>
                          <span className="text-xs font-bold text-slate-800">
                            {student.merge_percentage}%
                          </span>
                        </div>
                      </td>

                      {/* Last Synced */}
                      <td className="py-3.5 px-4 text-slate-500 text-xs font-medium">
                        {isSyncing ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-600 font-semibold">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            Syncing...
                          </span>
                        ) : student.last_synced_at ? (
                          new Date(student.last_synced_at).toLocaleString([], {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        ) : (
                          'Never'
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={(e) => handleSyncStudent(e, student.id)}
                            disabled={isSyncing}
                            className={`p-1.5 rounded-lg border text-slate-600 hover:bg-slate-100 transition-colors ${
                              isSyncing ? 'animate-spin text-emerald-600 border-emerald-200' : 'border-slate-200'
                            }`}
                            title="Sync PRs now"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => handleDeleteStudent(e, student.id, student.display_name || student.github_username)}
                            className="p-1.5 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:text-rose-700 hover:bg-rose-100 hover:border-rose-300 transition-colors shadow-2xs"
                            title="Delete student permanently"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-600 transition-colors" />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer — only show once students exceed page capacity */}
        {!isLoading && (pages > 1 || total > 25) && (
          <div className="px-4 py-3 border-t border-[#ede6db] bg-[#faf6ee]/50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#516358]">
            <div className="flex items-center gap-3">
              <span>
                Showing <strong className="text-[#11241a]">{(page - 1) * limit + 1}</strong>–
                <strong className="text-[#11241a]">{Math.min(page * limit, total)}</strong> of{' '}
                <strong className="text-[#11241a]">{total}</strong> students
              </span>
              <select
                aria-label="Students per page"
                value={limit}
                onChange={(e) => {
                  const newLimit = Number(e.target.value);
                  setLimit(newLimit);
                  setPage(1);
                  fetchStudents(1, newLimit, searchQuery, false);
                }}
                className="px-2 py-1 rounded-lg border border-[#ede6db] bg-white text-[#11241a] font-semibold focus:outline-none focus:ring-2 focus:ring-[#0d3824]/20"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {pages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1 || isFetching}
                  onClick={() => fetchStudents(page - 1, limit, searchQuery, false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#ede6db] bg-white text-[#11241a] font-semibold hover:bg-[#faf6ee] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>

                {Array.from({ length: pages }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === pages || Math.abs(p - page) <= 1)
                  .reduce<(number | 'ellipsis')[]>((acc, p, idx, arr) => {
                    if (idx > 0 && p - arr[idx - 1] > 1) acc.push('ellipsis');
                    acc.push(p);
                    return acc;
                  }, [])
                  .map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span key={`e-${idx}`} className="px-1.5 text-slate-400">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        disabled={isFetching}
                        onClick={() => fetchStudents(item, limit, searchQuery, false)}
                        className={`min-w-[28px] px-2 py-1.5 rounded-lg font-bold transition-colors ${
                          item === page
                            ? 'bg-[#0d3824] text-white'
                            : 'border border-[#ede6db] bg-white text-[#11241a] hover:bg-[#faf6ee]'
                        }`}
                      >
                        {item}
                      </button>
                    )
                  )}

                <button
                  type="button"
                  disabled={page >= pages || isFetching}
                  onClick={() => fetchStudents(page + 1, limit, searchQuery, false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#ede6db] bg-white text-[#11241a] font-semibold hover:bg-[#faf6ee] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <AddStudentModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onStudentAdded={(newStudent) => {
          allStudentsRef.current = null;
          setStudents((prev) => [newStudent, ...prev.filter((s) => s.id !== newStudent.id)].slice(0, limit));
          setTotal((t) => t + 1);
        }}
      />
    </div>
  );
};
