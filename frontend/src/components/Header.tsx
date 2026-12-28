import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  LogOut,
  Check,
  X,
  Loader2,
  ChevronDown
} from 'lucide-react';
import { Teacher } from '../types';
import { api } from '../services/api';

interface HeaderProps {
  teacher: Teacher | null;
  onLogout: () => void;
  onTeacherUpdated?: (updated: Teacher) => void;
  currentTab: string;
  onSelectTab: (tab: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  teacher,
  onLogout,
  onTeacherUpdated,
  currentTab,
  onSelectTab,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [nameInput, setNameInput] = useState(teacher?.full_name || '');
  const [isSaving, setIsSaving] = useState(false);

  const startEdit = () => {
    setNameInput(teacher?.full_name || '');
    setIsEditing(true);
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setNameInput(teacher?.full_name || '');
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = nameInput.trim();
    if (!clean || clean === teacher?.full_name) {
      setIsEditing(false);
      return;
    }

    setIsSaving(true);
    try {
      const updated = await api.updateMe({ full_name: clean });
      if (onTeacherUpdated) {
        onTeacherUpdated(updated);
      }
      setIsEditing(false);
    } catch (err) {
      console.error('Failed to update teacher name:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSave();
    } else if (e.key === 'Escape') {
      cancelEdit();
    }
  };

  const initialLetter = teacher?.full_name ? teacher.full_name.charAt(0).toUpperCase() : 'S';

  return (
    <header className="topbar sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-1 sm:gap-4">
        <button className="brand" aria-label="GitTrack home" disabled={!teacher} onClick={() => onSelectTab('overview')}>
          <img src="/gittrack.svg" alt="" width="36" height="36" />
          <span className="hidden sm:inline">GitTrack</span>
        </button>
        <nav aria-label="Workspace" className={isEditing ? 'hidden sm:flex' : 'flex'}>
          {(['overview', 'students'] as const).map(tab => (
            <button key={tab} disabled={!teacher} onClick={() => onSelectTab(tab)}
              aria-current={currentTab === tab ? 'page' : undefined}>
              {tab === 'overview' ? <LayoutDashboard size={16}/> : <Users size={16}/>}
              <span>{tab === 'overview' ? 'Overview' : 'Students'}</span>
            </button>
          ))}
        </nav>

        {!teacher ? (
          <div aria-hidden className="flex items-center gap-2 motion-safe:animate-pulse">
            <div className="h-8 w-8 rounded-full bg-emerald-100" />
            <div className="hidden h-3 w-24 rounded bg-emerald-100 sm:block" />
          </div>
        ) : (
        <div className="flex items-center sm:gap-3 shrink-0">
          {/* User Profile */}
          <div className="flex items-center gap-2">
            <button onClick={startEdit} disabled={isEditing} aria-label="Edit teacher name"
              className="w-8 h-8 rounded-full bg-[#e2f2e8] text-[#085343] font-extrabold text-sm flex items-center justify-center shadow-xs">
              {initialLetter}
            </button>

            {isEditing ? (
              <div className="flex items-center gap-1.5 animate-in fade-in duration-150">
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  autoFocus
                  placeholder="Enter name..."
                  disabled={isSaving}
                  className="px-2.5 py-1 text-sm border border-emerald-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-400 font-bold text-slate-900 bg-white shadow-xs w-32 sm:w-40"
                />
                <button
                  onClick={() => handleSave()}
                  disabled={isSaving}
                  className="p-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-xs"
                  title="Save (Enter)"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  onClick={cancelEdit}
                  disabled={isSaving}
                  className="p-1.5 rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                  title="Cancel (Esc)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div
                onClick={startEdit}
                className="group hidden md:flex items-center gap-1 cursor-pointer py-1 px-2 rounded-lg hover:bg-[#edf6f0] transition-colors"
                title="Click to customize professor name"
              >
                <span className="text-sm font-bold text-[#1d392e] tracking-tight truncate max-w-[13vw] transition-colors">
                  {teacher.full_name || teacher.email}
                </span>
                <ChevronDown className="w-4 h-4 text-[#72837a] group-hover:text-[#09392e] transition-colors" />
              </div>
            )}
          </div>

          {/* Logout */}
          <button
            onClick={onLogout}
            className="p-1.5 text-[#587067] hover:text-[#073c32] hover:bg-[#edf6f0] rounded-lg transition-colors ml-1"
            title="Log out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
        )}
      </div>
    </header>
  );
};
