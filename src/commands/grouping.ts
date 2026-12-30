import type { BoundaryPreset, FailureDomainWord } from '../document/types';
import { nodeIndex } from '../store/selectors';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

/** What a boundary made round a selection is made as: a kind, and the name it starts with. */
export interface GroupKind {
  boundaryPreset: BoundaryPreset;
  text: string;
  failureDomain?: FailureDomainWord;
}

/** The kinds worth asking for by name while shapes are selected (`⌘K`, "Group as VPC"). */
export const GROUP_KINDS: readonly (GroupKind & { id: string; title: string; keywords: string[] })[] = [
  { id: 'vpc', title: 'VPC', boundaryPreset: 'network', text: 'VPC', keywords: ['network', 'vnet', 'virtual private cloud'] },
  { id: 'public-subnet', title: 'public subnet', boundaryPreset: 'public-subnet', text: 'Public Subnet', keywords: ['subnet', 'network'] },
  { id: 'private-subnet', title: 'private subnet', boundaryPreset: 'private-subnet', text: 'Private Subnet', keywords: ['subnet', 'network'] },
  { id: 'zone', title: 'availability zone', boundaryPreset: 'zone', text: 'Availability Zone', failureDomain: 'zone', keywords: ['az', 'zone', 'failure domain'] },
  { id: 'cluster', title: 'cluster', boundaryPreset: 'cluster', text: 'Cluster', keywords: ['kubernetes', 'k8s', 'nodes', 'kafka'] },
];

/**
 * Puts a boundary round the selected shapes, with its name ready to be typed: as every other shape
 * is made. Without it the first letter of the name was a key, and "Store" added a Service called
 * "tore".
 */
export function groupSelected(as?: GroupKind): void {
  const before = useEditorStore.getState().document;
  useEditorStore.getState().groupSelection(as);
  const { document, selection } = useEditorStore.getState();
  const [made, ...others] = selection.nodes;
  if (made && others.length === 0 && document !== before && !nodeIndex(before.nodes).has(made)) useUiStore.getState().requestEdit(made);
}
