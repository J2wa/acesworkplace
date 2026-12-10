'use client';

import { useEffect, useState } from 'react';
import { Archive, ChevronLeft, ChevronRight } from 'lucide-react';
import LoadingStatus from './loading-status';

type Entry = {id:string;video_id:string;date:string;updated_at:number;notes:string;project:string;account:string};
type ArchivePage = {tasks:Entry[];total:number;limit:number};
const failedDate = new Intl.DateTimeFormat('en-PH', { dateStyle:'medium', timeZone:'Asia/Manila' });

export default function EmployeeTaskArchive() {
    const [page, setPage] = useState(0);
    const [result, setResult] = useState<ArchivePage | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const request = new AbortController();
        void (async () => {
            try {
                const response = await fetch('/api/tasks/archive?page='+page, {signal:request.signal});
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load your archive.');
                if (!request.signal.aborted) setResult(data);
            } catch (error) {
                if (!request.signal.aborted) setError((error as Error).message);
            }
        })();
        return () => request.abort();
    }, [page]);

    function changePage(next: number) {
        setResult(null);
        setError('');
        setPage(next);
    }

    const data = result;
    if (error) return <div className="notice" role="alert">{error}</div>;
    if (!data) return <LoadingStatus>Loading your task archive…</LoadingStatus>;
    if (!data.total) return <section className="card"><div className="empty"><Archive size={26}/><h3>No failed tasks</h3><p>Tasks marked as failed will appear here.</p></div></section>;

    return <section className="card">
        <div className="table-scroll"><table>
            <thead><tr><th>Task ID</th><th>Project / account</th><th>Work date</th><th>Archived</th><th>Status</th><th>Notes</th></tr></thead>
            <tbody>{data.tasks.map(task => <tr key={task.id}>
                <td><b>{task.video_id}</b></td>
                <td>{task.project}<small className="cell-sub">{task.account}</small></td>
                <td>{task.date}</td>
                <td>{failedDate.format(task.updated_at)}</td>
                <td><span className="badge returned"><span/>Failed</span></td>
                <td className="archived-task-notes">{task.notes || '—'}</td>
            </tr>)}</tbody>
        </table></div>
        <div className="table-footer">
            <span>Showing {page*data.limit+1}–{Math.min(data.total,(page+1)*data.limit)} of {data.total}</span>
            <div className="pagination">
                <button className="icon-button" aria-label="Previous archive page" disabled={page===0} onClick={() => changePage(page-1)}><ChevronLeft size={17}/></button>
                <button className="icon-button" aria-label="Next archive page" disabled={(page+1)*data.limit>=data.total} onClick={() => changePage(page+1)}><ChevronRight size={17}/></button>
            </div>
        </div>
    </section>;
}
