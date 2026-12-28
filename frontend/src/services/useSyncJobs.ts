import { useEffect, useState } from 'react';
import { api, ApiError, invalidateApiCache } from './api';

type Job = { studentId: number; id: number };
type Notice = { text: string; error?: boolean };

export function useSyncJobs(authenticated: boolean) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  function refresh() {
    invalidateApiCache();
    setRevision(n => n + 1);
  }

  function track(studentId: number, id: number) {
    setJobs(previous => [...previous.filter(job => job.studentId !== studentId), { studentId, id }]);
    setNotice({ text: 'Sync queued. You can keep working while GitHub updates.' });
  }

  async function start(studentId: number) {
    setNotice(null);
    try {
      const result = await api.syncStudent(studentId);
      if (result.job_id) track(studentId, result.job_id);
      else refresh();
    } catch (err) {
      // Older API versions include the raw GitHub response and a "Sync failed" prefix.
      const message = err instanceof ApiError ? err.message : '';
      const text = message.includes('GitHub API error 401')
        ? 'GitHub rejected the sync token. Ask the administrator to update it and retry.'
        : message.startsWith('Sync failed:') || !message ? 'Could not sync this student. Please try again.' : message;
      setNotice({ text, error: true });
    }
  }

  useEffect(() => {
    if (!authenticated) {
      setJobs([]);
      setNotice(null);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!jobs.length || !authenticated) return;
    let active = true;
    let delay = 1500;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden) {
        const results = await Promise.all(jobs.map(async job => {
          try {
            return await api.getSyncJob(job.id);
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) return { ...job, status: 'removed', detail: undefined };
            return null;
          }
        }));
        if (!active) return;
        const finished = results.filter(result => result && !['pending', 'running'].includes(result.status));
        if (finished.length) {
          setJobs(previous => previous.filter(job => !finished.some(result => result?.id === job.id)));
          const issue = finished.find(result => result?.detail) ?? finished.find(result => result?.status !== 'completed');
          setNotice(issue
            ? { text: issue.detail ?? `Sync ${issue.status}. Check the student’s latest activity.`, error: true }
            : { text: 'GitHub sync complete.' });
          if (finished.some(result => result?.status !== 'failed')) refresh();
          return;
        }
        delay = Math.min(30000, delay * 1.7);
      }
      timer = setTimeout(poll, delay);
    };
    timer = setTimeout(poll, delay);
    return () => { active = false; clearTimeout(timer); };
  }, [authenticated, jobs]);

  return {
    start, track, refresh, revision, notice, dismiss: () => setNotice(null),
    busy: (studentId: number) => jobs.some(job => job.studentId === studentId),
  };
}

export type SyncJobs = ReturnType<typeof useSyncJobs>;
