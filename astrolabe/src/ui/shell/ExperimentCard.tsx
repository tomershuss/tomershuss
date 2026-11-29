import { useStore } from '../../app/store';
import * as runtime from '../../app/runtime';
import { scenarioById, type ScenarioAction } from '../../data/scenarios';
import { useUI } from '../uiStore';
import { Icons } from '../components/primitives';

/**
 * The science behind the loaded experiment: what it shows, what to try, and where the model stops
 * being trustworthy. Collapses to a title pill; one-click interventions stay visible either way.
 */
export function ExperimentCard() {
  const scenarioId = useStore((s) => s.scenarioId);
  const open = useUI((s) => s.experimentOpen);
  const sc = scenarioId ? scenarioById(scenarioId) : undefined;
  if (!sc) return null;
  const ui = useUI.getState();
  const actions = sc.actions ?? [];
  const run = (a: ScenarioAction) => {
    try {
      a.run({ client: runtime.client, loadUniverse: runtime.loadUniverse, setConfig: runtime.setConfig });
    } catch (err) {
      console.error(err);
      ui.notify(`"${a.label}" failed: ${err instanceof Error ? err.message : String(err)}`, { kind: 'warn', ttl: 8000 });
    }
  };
  return (
    <section className={`experiment panel${open ? '' : ' collapsed'}${actions.length ? ' has-actions' : ''}`} aria-label="Experiment notes" data-tour="experiment">
      <button type="button" className="experiment-head" onClick={() => ui.set({ experimentOpen: !open })} aria-expanded={open} title={open ? 'Hide the notes' : 'Show the science and the limits of this experiment'}>
        {Icons.flask}<span className="ttl">{sc.title}</span><span className="chev">{Icons.chevronDown}</span>
      </button>
      {actions.length > 0 && (
        <div className="experiment-actions">
          {actions.map((a) => (
            <button type="button" key={a.id} className="btn primary sm" onClick={() => run(a)} title={a.description}>{a.label}</button>
          ))}
        </div>
      )}
      {open && (
        <div className="experiment-body">
          {sc.science.map((p, i) => <p key={i}>{p}</p>)}
          {sc.watch.length > 0 && <><h4>Try this</h4><ul>{sc.watch.map((w, i) => <li key={i}>{w}</li>)}</ul></>}
          {sc.limitations.length > 0 && <><h4 className="limits">Limits of this simulation</h4><ul>{sc.limitations.map((w, i) => <li key={i}>{w}</li>)}</ul></>}
          <div className="experiment-foot">
            <button type="button" className="btn sm" onClick={() => runtime.resetScenario()}>{Icons.reset} Restart</button>
            <button type="button" className="btn sm ghost" onClick={() => ui.showLeft('scenarios')}>{Icons.book} More experiments</button>
          </div>
        </div>
      )}
    </section>
  );
}
