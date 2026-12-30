import { useId, useMemo, useState } from 'react';
import type { VehicleProfile } from '@check/types';
import {
  PRESETS, RANGES, SCHEME_OPTIONS, TRAILER_OPTIONS, TYPE_OPTIONS, checkProfile, emptyProfile,
  type NumericField, type PresetId, type StoredProfile,
} from './profile';

interface Props {
  stored: StoredProfile;
  onSave: (s: StoredProfile) => void;
}

/** Numeric input that keeps what the driver typed and reports a number, null (empty) or NaN (unreadable).
 * Its text is set once on mount; the form remounts inputs (new key) when a preset replaces the values. */
function NumberInput(props: {
  id: string; label: string; unit: string; value: number | null; error?: string; integer?: boolean;
  onChange: (v: number | null) => void; hint?: string;
}) {
  const { id, label, unit, value, error, integer, onChange, hint } = props;
  const [text, setText] = useState(value === null || Number.isNaN(value) ? '' : String(value));
  const empty = text.trim() === '';
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <div className="num-wrap">
        <input
          id={id}
          type="text"
          inputMode={integer ? 'numeric' : 'decimal'}
          autoComplete="off"
          value={text}
          aria-invalid={!!error}
          aria-describedby={`${id}-msg`}
          onChange={(e) => {
            const t = e.target.value;
            setText(t);
            onChange(t.trim() === '' ? null : Number(t.replace(',', '.')));
          }}
        />
        {unit && <span className="unit">{unit}</span>}
      </div>
      <div id={`${id}-msg`} className={error ? 'msg error' : empty ? 'msg unknown' : 'msg'}>
        {error ?? (empty ? 'Not entered: checks for this will show Unknown limit' : hint ?? '')}
      </div>
    </div>
  );
}

export function ProfileForm({ stored, onSave }: Props) {
  const uid = useId();
  const [draft, setDraft] = useState<VehicleProfile>(stored.profile);
  const [preset, setPreset] = useState<PresetId | null>(stored.preset);
  const [checked, setChecked] = useState(stored.confirmed);
  const [savedNote, setSavedNote] = useState('');
  const [gen, setGen] = useState(0); // bumps when a preset replaces all values, to remount inputs
  const issues = useMemo(() => checkProfile(draft), [draft]);
  const hasErrors = Object.keys(issues.errors).length > 0;
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored.profile);

  const set = <K extends keyof VehicleProfile>(k: K, v: VehicleProfile[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setChecked(false);
    setSavedNote('');
  };
  const applyPreset = (id: PresetId) => {
    setDraft(structuredClone(PRESETS[id].profile));
    setPreset(id);
    setGen((g) => g + 1);
    setChecked(false);
    setSavedNote('');
  };
  const setGroup = (i: number, v: number | null) =>
    set('axleGroupMassesT', draft.axleGroupMassesT.map((m, j) => (j === i ? v : m)));

  return (
    <form
      className="profile"
      onSubmit={(e) => {
        e.preventDefault();
        if (hasErrors || !checked) return;
        onSave({ profile: draft, confirmed: true, preset, savedAt: '' });
        setSavedNote('Saved on this device.');
      }}
    >
      <h2>Vehicle</h2>
      {!stored.confirmed && !dirty && (
        <p className="notice warn">
          {stored.preset
            ? `These are ${PRESETS[stored.preset].name.toLowerCase()} limits, not your truck. Check every value, then save.`
            : 'Check every value, then save.'}
        </p>
      )}

      <fieldset>
        <legend>Start from</legend>
        <div className="seg">
          {(Object.keys(PRESETS) as PresetId[]).map((id) => (
            <button type="button" key={id} className="btn" onClick={() => applyPreset(id)}>
              {PRESETS[id].name}
            </button>
          ))}
          <button type="button" className="btn" onClick={() => { setDraft(emptyProfile()); setPreset(null); setGen((g) => g + 1); setChecked(false); }}>
            Blank
          </button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Type</legend>
        <div className="seg" role="radiogroup" aria-label="Vehicle type">
          {TYPE_OPTIONS.map((o) => (
            <button
              type="button"
              role="radio"
              aria-checked={draft.type === o.value}
              key={o.value}
              disabled={o.comingLater}
              className={`btn choice ${draft.type === o.value ? 'on' : ''}`}
              onClick={() => {
                set('type', o.value);
                if (o.value === 'semi') setDraft((d) => ({ ...d, type: 'semi', trailer: 'semi-trailer' }));
                if (o.value === 'rigid' && draft.trailer === 'semi-trailer') setDraft((d) => ({ ...d, type: 'rigid', trailer: 'none' }));
              }}
            >
              {o.label}
              {o.comingLater && <span className="later">coming later</span>}
            </button>
          ))}
        </div>
        {issues.errors.type && <div className="msg error">{issues.errors.type}</div>}
      </fieldset>

      <fieldset>
        <legend>Dimensions</legend>
        <div className="grid2">
          {(['heightM', 'widthM', 'lengthM'] as NumericField[]).map((k) => (
            <NumberInput
              key={`${gen}-${k}`}
              id={`${uid}-${k}`}
              label={RANGES[k].label}
              unit={RANGES[k].unit}
              value={draft[k]}
              error={issues.errors[k]}
              hint={k === 'heightM' ? 'Highest point, including load' : undefined}
              onChange={(v) => set(k, v)}
            />
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>Mass</legend>
        <div className="grid2">
          <NumberInput key={`${gen}-gm`} id={`${uid}-gm`} label="Gross mass" unit="t" value={draft.grossMassT}
            error={issues.errors.grossMassT} onChange={(v) => set('grossMassT', v)} />
          <NumberInput key={`${gen}-ac`} id={`${uid}-ac`} label="Axle count" unit="" integer value={draft.axleCount}
            error={issues.errors.axleCount} onChange={(v) => set('axleCount', v)} />
        </div>
        <div className="groups">
          <div className="groups-head">
            <span>Axle group masses (front to back)</span>
          </div>
          {draft.axleGroupMassesT.map((m, i) => (
            <div className="group-row" key={`${gen}-${i}`}>
              <NumberInput id={`${uid}-g${i}`} label={i === 0 ? 'Group 1 (steer)' : `Group ${i + 1}`} unit="t"
                value={m} onChange={(v) => setGroup(i, v)} />
            </div>
          ))}
          <div className="seg">
            <button type="button" className="btn" disabled={draft.axleGroupMassesT.length >= 8}
              onClick={() => set('axleGroupMassesT', [...draft.axleGroupMassesT, null])}>Add group</button>
            <button type="button" className="btn" disabled={draft.axleGroupMassesT.length <= 1}
              onClick={() => set('axleGroupMassesT', draft.axleGroupMassesT.slice(0, -1))}>Remove last</button>
          </div>
          {issues.errors.axleGroups && <div className="msg error">{issues.errors.axleGroups}</div>}
        </div>
      </fieldset>

      <fieldset>
        <legend>Trailer</legend>
        <div className="seg" role="radiogroup" aria-label="Trailer">
          {TRAILER_OPTIONS.map((o) => (
            <button type="button" role="radio" aria-checked={draft.trailer === o.value} key={o.value}
              disabled={o.comingLater} className={`btn choice ${draft.trailer === o.value ? 'on' : ''}`}
              onClick={() => set('trailer', o.value)}>
              {o.label}
              {o.comingLater && <span className="later">coming later</span>}
            </button>
          ))}
        </div>
        {issues.errors.trailer && <div className="msg error">{issues.errors.trailer}</div>}
      </fieldset>

      <fieldset>
        <legend>Mass scheme</legend>
        <div className="seg" role="radiogroup" aria-label="Mass scheme">
          {SCHEME_OPTIONS.map((o) => (
            <button type="button" role="radio" aria-checked={draft.massScheme === o.value} key={o.value}
              className={`btn choice ${draft.massScheme === o.value ? 'on' : ''}`} title={o.note}
              onClick={() => set('massScheme', o.value)}>
              {o.label}
              <span className="sub">{o.note}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {(issues.missing.length > 0 || issues.warnings.length > 0) && (
        <div className="notice warn">
          {issues.missing.length > 0 && <p>Not entered: {issues.missing.join(', ')}. Route checks for these will show Unknown limit.</p>}
          {issues.warnings.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}

      <label className="confirm">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>I have checked these values against my truck and load</span>
      </label>
      <div className="actions">
        <button type="submit" className="btn primary big" disabled={hasErrors || !checked}>Save vehicle</button>
        <span className="msg" role="status">{savedNote || (stored.confirmed && !dirty ? 'Saved on this device.' : '')}</span>
      </div>
    </form>
  );
}
