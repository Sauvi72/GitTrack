import React, { useState, useEffect } from 'react';
import { useSyncJobs } from './services/useSyncJobs';
import { api, ApiError, canUseSessionCookie, SLOW_START_MESSAGE } from './services/api';
import { Teacher } from './types';
import { Header } from './components/Header';
import { Assistant } from './components/Assistant';
import { OverviewPage } from './pages/OverviewPage';
import { StudentsPage } from './pages/StudentsPage';
import { StudentDetailPage } from './pages/StudentDetailPage';
import { LoginPage } from './pages/LoginPage';

export const App: React.FC = () => {
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [checking, setChecking] = useState(() => Boolean(localStorage.getItem('opentrack_token')));
  const [attempt, setAttempt] = useState<number | null>(0);
  const [slow, setSlow] = useState(false);
  const [problem, setProblem] = useState('');
  const [currentTab, setCurrentTab] = useState<string>('overview');
  const [studentsEverVisited, setStudentsEverVisited] = useState<boolean>(false);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);

  const sync = useSyncJobs(Boolean(teacher));

  function signedOut() {
    setAttempt(null);
    setChecking(false);
    setProblem('');
    setTeacher(null);
    setCurrentTab('overview');
    setSelectedStudentId(null);
    setStudentsEverVisited(false);
  }

  useEffect(() => {
    window.addEventListener('auth-unauthorized', signedOut);
    return () => window.removeEventListener('auth-unauthorized', signedOut);
  }, []);

  useEffect(() => {
    if (attempt === null) return;
    let current = true;
    setSlow(false);
    setProblem('');
    const timer = window.setTimeout(() => setSlow(true), 4000);
    // A cookie-only session can be restored without blocking the sign-in form.
    async function verify() {
      if (!current) return;
      if (!checking && !canUseSessionCookie) {
        window.clearTimeout(timer);
        void api.warmUp();
        return;
      }
      try {
        const profile = await api.getMe();
        if (!current) return;
        setTeacher(profile);
        setChecking(false);
        setAttempt(null);
      } catch (error) {
        if (!current) return;
        if (!checking || (error instanceof ApiError && error.status === 401)) {
          signedOut();
        } else {
          setProblem(error instanceof ApiError && error.status === 408
            ? error.message : 'Couldn’t verify your session. Check your connection and try again.');
        }
      } finally {
        window.clearTimeout(timer);
      }
    }
    // Avoid starting a duplicate request during StrictMode's setup/cleanup cycle.
    void Promise.resolve().then(verify);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [attempt, checking]);

  function loggedIn(profile?: Teacher) {
    if (profile) {
      setTeacher(profile);
      setAttempt(null);
    } else {
      // Compatibility with API versions that only return the token.
      setChecking(true);
      setAttempt(0);
    }
  }

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      signedOut();
    }
  };

  if (!teacher && !checking) {
    return <LoginPage onLoginStart={() => setAttempt(null)} onLoginSuccess={loggedIn} />;
  }

  return (
    <div className="min-h-screen bg-[#faf6ee] text-[#11241a] flex flex-col font-sans">
      <Header
        teacher={teacher}
        onLogout={handleLogout}
        onTeacherUpdated={(updated) => setTeacher(updated)}
        currentTab={selectedStudentId ? 'students' : currentTab}
        onSelectTab={(tab) => {
          setSelectedStudentId(null);
          if (tab === 'students') setStudentsEverVisited(true);
          setCurrentTab(tab);
        }}
      />

      <main className="p-4 sm:p-6 lg:p-8 flex-1 max-w-7xl w-full mx-auto">
        {checking && (
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-[#d6e9da] bg-[#edf6ef] px-4 py-3 text-sm text-[#1a5132]">
            {problem ? (
              <>
                <span role="alert">{problem}</span>
                <button className="rounded-lg bg-[#0d3824] px-4 py-2 font-semibold text-white"
                  onClick={() => setAttempt(n => (n ?? 0) + 1)}>Retry</button>
              </>
            ) : (
              <span role="status" className="flex items-center gap-2">
                <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-600 motion-safe:animate-pulse" />
                {slow ? SLOW_START_MESSAGE : 'Checking your session…'}
              </span>
            )}
          </div>
        )}
        {sync.notice && (
          <div role={sync.notice.error ? 'alert' : 'status'}
            className={`mb-4 flex justify-between gap-3 rounded-xl px-4 py-3 text-sm ${sync.notice.error
              ? 'bg-red-50 text-red-800' : 'bg-[#eaf4ed] text-[#1e613b]'}`}>
            {sync.notice.text}
            <button onClick={sync.dismiss} className="font-bold">Dismiss</button>
          </div>
        )}
        {teacher && selectedStudentId ? (
          <StudentDetailPage
            key={selectedStudentId}
            studentId={selectedStudentId}
            sync={sync}
            onBack={() => setSelectedStudentId(null)}
          />
        ) : null}

        <div className={!selectedStudentId && currentTab === 'overview' ? '' : 'hidden'}>
          <OverviewPage
            revision={sync.revision}
            active={!!teacher && !selectedStudentId && currentTab === 'overview'}
            checking={checking}
            onSelectStudent={(id) => setSelectedStudentId(id)}
            onNavigateTab={(tab) => {
              if (tab === 'students') setStudentsEverVisited(true);
              setCurrentTab(tab);
            }}
          />
        </div>

        {teacher && studentsEverVisited && (
          <div className={!selectedStudentId && currentTab === 'students' ? '' : 'hidden'}>
            <StudentsPage sync={sync} active={!selectedStudentId && currentTab === 'students'} onSelectStudent={(id) => setSelectedStudentId(id)} />
          </div>
        )}
      </main>
      {teacher && <Assistant key={teacher.id} studentId={selectedStudentId}
        onSelect={id => {
          setStudentsEverVisited(true);
          setCurrentTab('students');
          setSelectedStudentId(id);
          window.scrollTo({ top: 0 });
        }} />}
    </div>
  );
};

export default App;
