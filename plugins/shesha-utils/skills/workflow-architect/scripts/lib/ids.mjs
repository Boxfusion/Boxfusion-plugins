// ID helpers that match what the Shesha designer (bpmn-js 15 + nanoid) produces.
import { randomBytes, createHash } from 'node:crypto';

const NANO = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';

/** 21-char nanoid, alphabet A-Za-z0-9_- (designer: decision/assignee/recipient uids). */
export function nanoid(size = 21) {
  const bytes = randomBytes(size);
  let id = '';
  for (let i = 0; i < size; i++) id += NANO[bytes[i] & 63];
  return id;
}

/** Stable 7-char base36 suffix derived from a spec id, so rebuilds produce identical BPMN ids. */
export function stableSuffix(seed) {
  const h = createHash('sha1').update(String(seed)).digest();
  let n = h.readBigUInt64BE(0);
  let s = '';
  for (let i = 0; i < 7; i++) { s += '0123456789abcdefghijklmnopqrstuvwxyz'[Number(n % 36n)]; n /= 36n; }
  return s;
}

const PREFIX = {
  startEvent: 'StartEvent', endEvent: 'Event', boundaryEvent: 'Event', intermediateCatchEvent: 'Event',
  userTask: 'Activity', serviceTask: 'Activity', scriptTask: 'Activity', sendTask: 'Activity', subProcess: 'Activity',
  exclusiveGateway: 'Gateway', parallelGateway: 'Gateway', inclusiveGateway: 'Gateway',
  flow: 'Flow',
};

export function bpmnId(type, seed) {
  return `${PREFIX[type] || 'Element'}_${stableSuffix(type + ':' + seed)}`;
}
