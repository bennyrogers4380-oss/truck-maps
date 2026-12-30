import { useEffect, useRef } from 'react';
import type { CandidateRoute, RouteStatus } from '@check/types';
import { DISCLAIMER, SIGNS_OVERRIDE } from '../wording';
import { StatusBadge } from '../routes/RouteList';

interface Props {
  route: CandidateRoute;
  status: RouteStatus;
  profileConfirmed: boolean;
  onBack: () => void;
  onStart: () => void;
}

/** Shown before navigation starts, every time (SPEC rule 7). */
export function BeforeYouDrive({ route, status, profileConfirmed, onBack, onStart }: Props) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  const unknown = route.check.findings.filter((f) => f.result === 'unknown');
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="byd-title"
      onKeyDown={(e) => { if (e.key === 'Escape') onBack(); }}>
      <div className="sheet">
        <h2 id="byd-title">Before you drive</h2>
        <p className="big-text">{SIGNS_OVERRIDE}</p>
        <p className="big-text">{DISCLAIMER}</p>
        <div className="byd-route">
          <div>{route.label}</div>
          <StatusBadge status={status} count={unknown.length} />
        </div>
        {unknown.length > 0 && (
          <div className="notice warn">
            <p>No limit data for {unknown.length} item{unknown.length > 1 ? 's' : ''} on this route. Check the signs at each one:</p>
            <ul>{unknown.map((f, i) => <li key={i}>{f.message}</li>)}</ul>
          </div>
        )}
        {!profileConfirmed && (
          <p className="notice warn">Your vehicle details are not saved yet. Open Vehicle, check every value and save first.</p>
        )}
        <div className="actions">
          <button ref={back} type="button" className="btn big" onClick={onBack}>Back</button>
          <button type="button" className="btn primary big" disabled={!profileConfirmed} onClick={onStart}>
            I understand, start
          </button>
        </div>
      </div>
    </div>
  );
}
