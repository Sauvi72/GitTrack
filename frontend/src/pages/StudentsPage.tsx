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
import type { SyncJobs } from '../services/useSyncJobs';
import { Student } from '../types';
import { AddStudentModal } from '../components/AddStudentModal';

interface StudentsPageProps {
  sync: SyncJobs;
  active: boolean;
  onSelectStudent: (id: number) => void;
}

export const StudentsPage: React.FC<StudentsPageProps> = ({ onSelectStudent, sync, active }) => {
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

  const lastQuery = useRef(searchQuery);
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
      setStatusMessage('Could not load students. Please try again.');
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsFetching(false);
      }
    }
  };

  useEffect(() => {
    if (!active) return;
    allStudentsRef.current = null;
    fetchStudents(page, limit, searchQuery, isLoading);
    return () => abortControllerRef.current?.abort();
  }, [active, sync.revision]);

  // Instant client-side search when all students fit on 1 page; 200ms debounced server search for 50+ students
  useEffect(() => {
    if (!active || lastQuery.current === searchQuery) return;
    lastQuery.current = searchQuery;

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
  }, [searchQuery, active]);

  const handleSyncStudent = async (e: React.MouseEvent, studentId: number) => {
    e.stopPropagation();
    setSyncingMap(prev => ({ ...prev, [studentId]: true }));
    setStatusMessage(null);
    try {
      await sync.start(studentId);
    } finally {
      setSyncingMap(prev => ({ ...prev, [studentId]: false }));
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
      if (students.length === 1 && page > 1) setPage(page - 1);
      sync.refresh();
    } catch (err: any) {
      alert(`Failed to delete student: ${err.message}`);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="py-0.5">
          <h2 className="directory-title">Student Directory</h2>
          <p className="text-xs sm:text-sm text-[#4a5a50] font-medium mt-0.5">
            {isLoading ? 'Loading students…' : `${total} ${total === 1 ? 'student' : 'students'}${searchQuery.trim() ? ' found' : ' tracked'}`}
          </p>
        </div>

        <button
          onClick={() => setIsAddModalOpen(true)}
          className="primary-action inline-flex items-center gap-2 px-3 sm:px-4 py-2.5 text-xs sm:text-sm rounded-xl transition-colors"
        >
          <UserPlus className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.2} />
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
          aria-label="Search students" placeholder="Name or GitHub username"
          className="w-full pl-10 pr-10 py-2.5 text-base sm:text-sm bg-white rounded-xl border border-[#dde6e1] focus:outline-none focus:ring-2 focus:ring-[#0d3824]/20 focus:border-[#0d3824] transition-colors shadow-xs text-[#11241a]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#718076] hover:text-[#11241a] hover:bg-[#f2f7f4] transition-colors"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Table */}
      <div className="directory-table overflow-hidden">
        {isFetching && (
          <div className="px-4 py-1.5 bg-[#f2f7f4] border-b border-[#dde6e1] text-xs font-medium text-[#516358] flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0d3824]" />
            <span>Updating results...</span>
          </div>
        )}
        <div className="overflow-x-auto">
          <table aria-label="Student contributions" className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#dde6e1] bg-[#f2f7f4]/70 text-xs font-semibold text-[#516358]">
                <th className="py-3.5 px-4">Student</th>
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
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    Loading student directory...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    {searchQuery.trim() ? 'No matching students. Try a different name or username.' : 'Add a student to start tracking contributions.'}
                  </td>
                </tr>
              ) : (
                students.map((student) => {
                  const isSyncing = syncingMap[student.id] || sync.busy(student.id);
                  return (
                    <tr
                      key={student.id}
                      onClick={() => onSelectStudent(student.id)}
                      className="directory-row hover:bg-[#f3faf6] cursor-pointer transition-colors group"
                    >
                      {/* Name / Avatar */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="student-initial" aria-hidden>
                            {(student.display_name || student.github_username).charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <button className="block text-left font-semibold text-sm group-hover:text-emerald-700">
                              {student.display_name || student.github_username}
                            </button>
                            <a href={student.profile_url} target="_blank" rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-xs text-[#567066] hover:text-emerald-700">
                              @{student.github_username}<ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          </div>
                        </div>
                      </td>

                      <td data-label="Today" className="py-3.5 px-4 text-center">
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
                      <td data-label="Total" className="py-3.5 px-4 text-center font-bold text-slate-900 text-sm">
                        {student.total_prs}
                      </td>
                      <td data-label="Merged" className="py-3.5 px-4 text-center font-bold text-emerald-700 text-sm">
                        {student.merged_prs}
                      </td>
                      <td data-label="Open" className="py-3.5 px-4 text-center font-bold text-amber-700 text-sm">
                        {student.open_prs}
                      </td>
                      <td data-label="Unmerged" className="py-3.5 px-4 text-center font-semibold text-slate-500 text-sm">
                        {student.closed_unmerged_prs}
                      </td>

                      {/* Merge Ratio */}
                      <td data-label="Merge ratio" className="py-3.5 px-4">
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
                      <td data-label="Last synced" className="py-3.5 px-4 text-slate-500 text-xs font-medium">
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
                            aria-label={`Sync ${student.github_username}`} title="Sync PRs now"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => handleDeleteStudent(e, student.id, student.display_name || student.github_username)}
                            className="p-1.5 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:text-rose-700 hover:bg-rose-100 hover:border-rose-300 transition-colors shadow-2xs"
                            aria-label={`Delete ${student.github_username} permanently`} title="Delete student permanently"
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
          <div className="px-4 py-3 border-t border-[#dde6e1] bg-[#f2f7f4]/50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#516358]">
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
                className="px-2 py-1 rounded-lg border border-[#dde6e1] bg-white text-[#11241a] font-semibold focus:outline-none focus:ring-2 focus:ring-[#0d3824]/20"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dde6e1] bg-white text-[#11241a] font-semibold hover:bg-[#f2f7f4] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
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
                            : 'border border-[#dde6e1] bg-white text-[#11241a] hover:bg-[#f2f7f4]'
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dde6e1] bg-white text-[#11241a] font-semibold hover:bg-[#f2f7f4] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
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
          setPage(1);
          lastQuery.current = '';
          setSearchQuery('');
          if (newStudent.sync_job_id) sync.track(newStudent.id, newStudent.sync_job_id);
          sync.refresh();
        }}
      />
    </div>
  );
};
