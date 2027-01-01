import { Fragment, useId, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { LIMITS } from '../document/limits';
import { cleanFailureDomain, cleanRecovery, cleanStandsAs, failureDomainLabel, keepsState } from '../document/standing';
import { FAILURE_DOMAIN_WORDS, ROLE_WORDS, type DraftNode, type Durability, type Succession } from '../document/types';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { useEditorStore } from '../store/editorStore';
import { standingReading } from '../store/standing';
import { PopoverField } from './PopoverParts';
import { InspectorSelect, type InspectorSelectOption } from './InspectorSelect';

/**
 * How a part stands among others like it, as its Details says it: the role it is labelled with, its
 * place when one of its set is lost, what it keeps, and an objective someone documented.
 *
 * Folded away until something is said, and each field shown only where it means something: a place
 * in line is asked of a shape that stands with others, what is kept of a store or a queue. Nothing
 * here is the way in. A replica or a standby is added with one action on the shape
 * (`commands/standIn.ts`); this is where what that action set can be read and changed by hand.
 */

const NOT_SAID = 'not-said';

/** The roles a person is most likely to mean come first; the legacy pair is offered last. */
const ROLE_SUGGESTIONS = ROLE_WORDS.map((word) => word.charAt(0).toUpperCase() + word.slice(1));

const SUCCESSION_OPTIONS: InspectorSelectOption[] = [
  { value: NOT_SAID, label: 'Not said', description: 'The drawing does not say what happens when one is lost.' },
  { value: 'holds', label: 'Holds the work', description: 'The one the others would take over from.' },
  { value: 'candidate', label: 'Can take over', description: 'Drawn as able to take the work when the one that holds it is lost.' },
  { value: 'never', label: 'Never takes over', description: 'A copy for reading, reporting or distribution only.' },
];

const ORDER_OPTIONS: InspectorSelectOption[] = [
  { value: NOT_SAID, label: 'No order', description: 'One of the candidates; the drawing does not say which.' },
  ...['First', 'Second', 'Third', 'Fourth', 'Fifth'].map((label, index) => ({ value: String(index + 1), label: `${label} in line` })),
];

const DURABILITY_OPTIONS: InspectorSelectOption[] = [
  { value: NOT_SAID, label: 'Not said' },
  { value: 'durable', label: 'Keeps what it accepted', description: 'Durable: what it had accepted is still there when it returns.' },
  { value: 'ephemeral', label: 'Loses it when it goes down', description: 'Ephemeral: what it held is gone when it returns.' },
];

const stop = (event: ReactKeyboardEvent<HTMLElement>) => {
  event.stopPropagation();
  if (isImeKeyEvent(event)) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    event.currentTarget.blur();
  }
};

function summaryOf(node: DraftNode): string {
  const said: string[] = [];
  if (node.standsAs) said.push(node.standsAs.charAt(0).toUpperCase() + node.standsAs.slice(1));
  if (node.standsWith && node.succession === 'holds') said.push('holds the work');
  if (node.standsWith && node.succession === 'candidate') said.push(node.successionOrder ? `can take over (${node.successionOrder})` : 'can take over');
  if (node.standsWith && node.succession === 'never') said.push('never takes over');
  return said.join(' · ');
}

export function StandingFields({ node, readOnly }: { node: DraftNode; readOnly: boolean }) {
  const reading = useEditorStore((state) => standingReading(state, node.id));
  const said = Boolean(node.standsAs || node.standsWith || node.durability || node.recovery);
  const [open, setOpen] = useState(said);
  const listId = useId();
  const editor = () => useEditorStore.getState();
  const inSet = Boolean(node.standsWith);
  if (readOnly && !said) return null;

  // The offered words are kept lowercase and shown capitalised; a person's own word is shown as
  // written. Capitalising that too wrote "Reader" over "reader", an undo step and all, on a blur
  // that changed nothing.
  const shownRole = node.standsAs && (ROLE_WORDS as readonly string[]).includes(node.standsAs) ? node.standsAs.charAt(0).toUpperCase() + node.standsAs.slice(1) : (node.standsAs ?? '');
  const saveRole = (raw: string) => {
    if (raw === shownRole) return;
    const standsAs = cleanStandsAs(raw);
    if (standsAs === node.standsAs) return;
    editor().updateNodeById(node.id, { standsAs }, standsAs ? 'Set role' : 'Clear role');
  };
  const saveRecovery = (raw: string) => {
    const recovery = cleanRecovery(raw);
    if (recovery === node.recovery) return;
    editor().updateNodeById(node.id, { recovery }, recovery ? 'Set documented recovery' : 'Clear documented recovery');
  };

  return (
    <div className="dc-standing" data-open={open ? 'true' : undefined}>
      <PopoverField label="Recovery">
        <button type="button" className="dc-popover-add" data-said={said ? 'true' : undefined} aria-label={said ? `${summaryOf(node) || 'Said'}, role and recovery` : 'Add role and recovery'} aria-expanded={open} onClick={() => setOpen(!open)}>
          {said ? summaryOf(node) || 'Said' : 'Add role'}
        </button>
      </PopoverField>
      {open && (
        <div className="dc-standing-fields">
          <label className="dc-c4-field">
            <span>Role</span>
            <input
              key={node.standsAs ?? ''}
              dir="auto"
              className="dc-inspector-control"
              list={listId}
              defaultValue={shownRole}
              maxLength={LIMITS.maxRoleLength}
              placeholder="Primary, replica, standby… or your own word"
              spellCheck={false}
              readOnly={readOnly}
              onBlur={(event) => saveRole(event.currentTarget.value)}
              onKeyDown={stop}
            />
            <datalist id={listId}>
              {ROLE_SUGGESTIONS.map((word) => (
                <option key={word} value={word} />
              ))}
            </datalist>
          </label>
          {reading && (reading.peers.length > 0 || reading.elsewhere > 0) && (
            <p className="dc-standing-with">
              Stands with{' '}
              {reading.peers.map((peer, index) => (
                <Fragment key={peer.id}>
                  {index > 0 && (index === reading.peers.length - 1 && reading.elsewhere === 0 ? ' and ' : ', ')}
                  <button type="button" className="dc-element-same-link" onClick={() => editor().setSelection({ nodes: [peer.id], edges: [] })}>
                    {peer.name}
                    {peer.standsAs ? ` (${peer.standsAs})` : ''}
                  </button>
                </Fragment>
              ))}
              {reading.elsewhere > 0 && `${reading.peers.length > 0 ? ' and ' : ''}${reading.elsewhere} in ${reading.elsewhere === 1 ? 'another view' : 'other views'}`}
              {!readOnly && (
                <button type="button" className="dc-element-same-link dc-standing-leave" onClick={() => editor().standApart([node.id])}>
                  Stop standing in
                </button>
              )}
            </p>
          )}
          {inSet && (
            <div className="dc-c4-field">
              <span>When one is lost</span>
              <div className="dc-standing-row">
                <InspectorSelect
                  ariaLabel="When one of the set is lost"
                  value={node.succession ?? NOT_SAID}
                  options={SUCCESSION_OPTIONS}
                  onChange={(value) => !readOnly && editor().updateNodeById(node.id, { succession: value === NOT_SAID ? undefined : (value as Succession) }, 'Change what happens when one is lost')}
                />
                {node.succession === 'candidate' && (
                  <InspectorSelect
                    ariaLabel="Place in line"
                    value={node.successionOrder ? String(node.successionOrder) : NOT_SAID}
                    options={ORDER_OPTIONS}
                    onChange={(value) => !readOnly && editor().updateNodeById(node.id, { successionOrder: value === NOT_SAID ? undefined : Number(value) }, 'Change place in line')}
                  />
                )}
              </div>
            </div>
          )}
          {keepsState(node) && (
            <div className="dc-c4-field">
              <span>What it keeps</span>
              <InspectorSelect
                ariaLabel="What it keeps when it goes down"
                value={node.durability ?? NOT_SAID}
                options={DURABILITY_OPTIONS}
                onChange={(value) => !readOnly && editor().updateNodeById(node.id, { durability: value === NOT_SAID ? undefined : (value as Durability) }, 'Change what it keeps')}
              />
            </div>
          )}
          <label className="dc-c4-field">
            <span>Documented recovery</span>
            <input
              key={node.recovery ?? ''}
              dir="auto"
              className="dc-inspector-control"
              defaultValue={node.recovery ?? ''}
              maxLength={LIMITS.maxRecoveryLength}
              placeholder="An objective someone wrote down, e.g. RPO 5 min"
              spellCheck={false}
              readOnly={readOnly}
              onBlur={(event) => saveRecovery(event.currentTarget.value)}
              onKeyDown={stop}
            />
          </label>
        </div>
      )}
    </div>
  );
}

const DOMAIN_NONE = 'none';
const DOMAIN_OWN = 'own-word';

/**
 * What fails together inside a Boundary, beside its kind: nothing said (a Boundary only groups), one
 * of the scopes offered, or the person's own word. Apart from the kind on purpose: a Boundary of
 * any look can be a zone, and most Boundaries are not a failure scope at all.
 */
export function FailureDomainControl({ node, preferredDirection, getAvoidRect }: { node: DraftNode; preferredDirection: 'up' | 'down'; getAvoidRect: () => { top: number; bottom: number } | null }) {
  const [typing, setTyping] = useState(false);
  const current = node.failureDomain;
  const offered = current !== undefined && (FAILURE_DOMAIN_WORDS as readonly string[]).includes(current);
  const options: InspectorSelectOption[] = [
    { value: DOMAIN_NONE, label: 'Groups only', description: 'Says nothing about how what is inside fails.' },
    ...FAILURE_DOMAIN_WORDS.map((word) => ({ value: word, label: `Fails together: ${failureDomainLabel(word).toLowerCase()}`, description: `Everything inside shares one ${failureDomainLabel(word).toLowerCase()}.` })),
    ...(current && !offered ? [{ value: current, label: `Fails together: ${current}` }] : []),
    { value: DOMAIN_OWN, label: 'Your own word…', description: 'A scope of failure this diagram names itself.' },
  ];
  const save = (failureDomain: string | undefined) => {
    if (failureDomain === current) return;
    useEditorStore.getState().updateNodeById(node.id, { failureDomain }, failureDomain ? 'Say what fails together' : 'Clear what fails together');
  };
  if (typing) {
    return (
      <input
        autoFocus
        dir="auto"
        className="dc-inspector-control dc-failure-domain-input"
        aria-label="What fails together, in your own word"
        maxLength={LIMITS.maxRoleLength}
        placeholder="Cage, cell, provider…"
        spellCheck={false}
        onBlur={(event) => {
          setTyping(false);
          const value = cleanFailureDomain(event.currentTarget.value);
          if (value) save(value);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (isImeKeyEvent(event)) return;
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.currentTarget.value = '';
            event.currentTarget.blur();
          }
        }}
      />
    );
  }
  return (
    <InspectorSelect
      ariaLabel="What fails together"
      value={current ?? DOMAIN_NONE}
      options={options}
      onChange={(value) => {
        if (value === DOMAIN_OWN) setTyping(true);
        else save(value === DOMAIN_NONE ? undefined : value);
      }}
      preferredDirection={preferredDirection}
      getAvoidRect={getAvoidRect}
      layout="rich"
    />
  );
}
