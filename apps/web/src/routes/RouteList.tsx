import type { CandidateRoute, Finding, RouteResultSet, RouteStatus } from '../types';
import { AT_LIMIT_TEXT, STATUS_GLYPH, STATUS_TEXT } from '../wording';

/** Status shown for a route. A whole-request error, or a malformed status, makes it Unverified (SPEC rule 4). */
export function effectiveStatus(set: RouteResultSet, r: CandidateRoute): RouteStatus {
  if (set.error) return 'UNVERIFIED';
  const s = r.check?.status;
  return s === 'BLOCKED' || s === 'UNKNOWN_ITEMS' || s === 'NO_KNOWN_RESTRICTION' ? s : 'UNVERIFIED';
}

/** Start is offered only when the engine offers it AND the route is not blocked (two guards, SPEC rule 3). */
export function canStart(set: RouteResultSet, r: CandidateRoute): boolean {
  const s = effectiveStatus(set, r);
  return s !== 'BLOCKED' && Array.isArray(r.check?.actions) && r.check.actions.includes('start');
}

const fmtKm = (m: number) => (m >= 10000 ? `${Math.round(m / 1000)} km` : `${(m / 1000).toFixed(1)} km`);
const fmtTime = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};

export function StatusBadge({ status, count }: { status: RouteStatus; count?: number }) {
  return (
    <span className={`badge st-${status}`}>
      <span className="glyph" aria-hidden="true">{STATUS_GLYPH[status]}</span>
      {STATUS_TEXT[status]}
      {status === 'UNKNOWN_ITEMS' && count ? ` (${count})` : ''}
    </span>
  );
}

const RESULT_TEXT: Record<Finding['result'], string> = {
  exceeded: 'Exceeds known limit',
  at_limit: AT_LIMIT_TEXT,
  unknown: 'Unknown limit',
  within: 'Within known limit',
  check_failed: 'Check could not run',
};

const unitFor = (k: Finding['kind']) => (k === 'maxweight' || k === 'maxaxleload' ? ' t' : k ? ' m' : '');

function FindingRow({ f }: { f: Finding }) {
  const u = unitFor(f.kind);
  return (
    <li className={`finding fr-${f.result}`}>
      <div className="f-head">
        <strong>{RESULT_TEXT[f.result]}</strong>
        <span>{f.message}</span>
      </div>
      {(f.limit !== undefined || f.vehicleValue !== undefined) && (
        <div className="f-vals">
          Limit: {f.limit === null || f.limit === undefined ? 'no limit data' : `${f.limit}${u}`}
          {f.vehicleValue !== undefined && f.vehicleValue !== null && <> · Your vehicle: {`${f.vehicleValue}${u}`}</>}
        </div>
      )}
      {f.provenance ? (
        <div className="f-prov">
          Source: {f.provenance.source} · Licence: {f.provenance.licence} · Retrieved: {f.provenance.retrievedAt} ·
          Confidence: {f.provenance.confidence}
        </div>
      ) : (
        f.restrictionId && <div className="f-prov warn">No source recorded for this item</div>
      )}
    </li>
  );
}

interface Props {
  set: RouteResultSet | null;
  loading?: boolean;
  /** Shown when there is no result set (e.g. routing service not connected). */
  emptyText: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onStart: (id: string) => void;
}

export function RouteList({ set, loading, emptyText, selectedId, onSelect, onStart }: Props) {
  if (loading) return <p className="notice">Finding and checking routes...</p>;
  if (!set) return <p className="notice">{emptyText}</p>;
  const unknownCount = (r: CandidateRoute) => r.check?.findings?.filter((f) => f.result === 'unknown').length ?? 0;
  const allBlocked = set.routes.length > 0 && set.routes.every((r) => effectiveStatus(set, r) === 'BLOCKED');

  return (
    <div className="routes">
      {set.fixture && (
        <p className="notice fixture" role="note">
          DEMO DATA: synthetic, not real roads or real limits. Development builds only.
        </p>
      )}
      {set.error && (
        <p className="notice st-UNVERIFIED" role="alert">
          {STATUS_TEXT.UNVERIFIED}. {set.error}
        </p>
      )}
      {set.routes.length === 0 && <p className="notice">No route found.</p>}
      {allBlocked && (
        <p className="notice st-BLOCKED" role="alert">
          No route found within known limits. Every candidate exceeds a known limit.
        </p>
      )}
      <ol className="route-list">
        {set.routes.map((r, i) => {
          const status = effectiveStatus(set, r);
          const sel = r.id === selectedId;
          const startable = canStart(set, r);
          return (
            <li key={r.id} className={`route st-border-${status} ${sel ? 'sel' : ''}`}>
              <button type="button" className="route-main" aria-pressed={sel} onClick={() => onSelect(r.id)}>
                <span className="route-title">
                  <span className="route-n">{i + 1}</span>
                  {r.label}
                </span>
                <span className="route-meta">{fmtKm(r.distanceM)} · {fmtTime(r.durationS)}</span>
                <StatusBadge status={status} count={unknownCount(r)} />
                <span className="route-msg">{set.error ? 'Checks could not run for this request.' : r.check?.message}</span>
              </button>
              {sel && (
                <div className="route-detail">
                  {r.check?.findings?.length ? (
                    <ul className="findings">
                      {r.check.findings
                        .filter((f) => f.result !== 'within')
                        .map((f, j) => <FindingRow key={`${f.restrictionId}-${j}`} f={f} />)}
                    </ul>
                  ) : null}
                  {status === 'BLOCKED' ? (
                    <p className="blocked-note">
                      This route cannot be started. Choose another route, or check your vehicle details are right.
                    </p>
                  ) : startable ? (
                    <button type="button" className="btn primary big" onClick={() => onStart(r.id)}>
                      Start
                    </button>
                  ) : (
                    <p className="blocked-note">Start is not available for this route.</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
