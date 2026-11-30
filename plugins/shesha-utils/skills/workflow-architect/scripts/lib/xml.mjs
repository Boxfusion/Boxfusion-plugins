// Emit Shesha-compatible BPMN 2.0 XML (semantics + DI) from a normalised spec and a layout.
const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&#34;').replace(/\r?\n/g, '&#10;');
const text = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (k, v) => (v === undefined || v === null ? '' : ` ${k}="${esc(v)}"`);
const ind = n => '  '.repeat(n);

function decisionsXml(decisions, d) {
  if (!decisions?.length) return `${ind(d)}<Shesha:userDecisions />\n`;
  return `${ind(d)}<Shesha:userDecisions>\n` + decisions.map(x =>
    `${ind(d + 1)}<Shesha:userDecision${attr('uid', x.uid)}${attr('alias', x.alias)}${attr('label', x.label)}${attr('outcome', x.outcome)}${attr('icon', x.icon)} />\n`).join('') +
    `${ind(d)}</Shesha:userDecisions>\n`;
}

function formXml(f, d) { return f ? `${ind(d)}<Shesha:formIdentifier${attr('module', f.module)}${attr('name', f.name)} />\n` : ''; }

const ASSIGNEE = {
  initiator: a => `<Shesha:userTaskInitiatorAssignee${attr('uid', a.uid)} assignmentModelUid="initiator" />`,
  person: a => `<Shesha:userTaskPersonAssignee${attr('uid', a.uid)} assignmentModelUid="person"${attr('personId', a.personId)} />`,
  role: a => `<Shesha:userTaskRoleAssignee${attr('uid', a.uid)} assignmentModelUid="role"${attr('roleId', a.roleId)} />`,
  position: a => `<Shesha:userTaskPositionAssignee${attr('uid', a.uid)} assignmentModelUid="position"${attr('positionId', a.positionId)} />`,
  workflowProperty: a => `<Shesha:userTaskWorkflowPropertyAssignee${attr('uid', a.uid)} assignmentModelUid="workflow-property"${attr('propertyPath', a.propertyPath)} />`,
};

function userTaskSettings(n, defaults, d) {
  const sb = n.sendBack || {};
  const sla = n.sla || { model: 'none' };
  const pi = n.progress || {};
  const notif = n.notifications || {};
  let x = `${ind(d)}<bpmn:extensionElements>\n`;
  x += `${ind(d + 1)}<Shesha:userTaskSettings${attr('alias', n.alias)}${attr('explicitUidExpression', n.explicitUidExpression)} allowAnonymousAccess="false" nameUseExpression="${n.nameExpression ? 'true' : 'false'}"${attr('nameExpression', n.nameExpression)}>\n`;
  const useExpr = !!n.assigneeExpression;
  x += `${ind(d + 2)}<Shesha:userTaskAssignees useExpression="${useExpr}" expression="${esc(n.assigneeExpression || '')}"${useExpr ? ' />' : '>'}\n`;
  if (!useExpr) {
    for (const a of n.assignees || []) {
      const f = ASSIGNEE[a.type];
      x += `${ind(d + 3)}${f ? f(a) : `<!-- unsupported assignee type ${text(a.type)} -->`}\n`;
    }
    x += `${ind(d + 2)}</Shesha:userTaskAssignees>\n`;
  }
  x += `${ind(d + 2)}<Shesha:userTaskReassignSettings allowReassignByAssignee="${!!n.allowReassign}">\n${ind(d + 3)}<Shesha:reassignPermission>${text(defaults.reassignPermission || 'workflow:ReassignUserTask')}</Shesha:reassignPermission>\n${ind(d + 2)}</Shesha:userTaskReassignSettings>\n`;
  x += `${ind(d + 2)}<Shesha:userTaskSendBackSettings allowSendBackByAssignee="${!!sb.allowByAssignee}" allowSendBackToThisTask="${sb.allowToThisTask === true}"${attr('subStatusOnSendBackToThisTask', sb.subStatus)} />\n`;
  x += `${ind(d + 2)}<Shesha:userTaskNotificationsSettings notifyAssigneeOnAssignment="${esc(notif.onAssignment || defaults.notifyAssigneeOnAssignment || 'inherited')}" notifyInitiatorOnCompletion="${esc(notif.onCompletion || 'inherited')}" />\n`;
  const slaModel = sla.model || 'none';
  x += `${ind(d + 2)}<Shesha:userTaskSlaSettings slaModel="${esc(slaModel)}"${slaModel !== 'none' ? attr('slaModelSettings', JSON.stringify({ days: sla.days })) : ''}${attr('daysBeforeSlaReminderNotification', sla.reminderDaysBefore)}>\n${ind(d + 3)}<Shesha:breachOfSlaNotificationSettings />\n${ind(d + 3)}<Shesha:breachOfSlaReassignmentSettings />\n${ind(d + 2)}</Shesha:userTaskSlaSettings>\n`;
  x += `${ind(d + 2)}<Shesha:userTaskProgressIndicatorSettings showOnIndicator="${pi.show !== false}" inclusionTrigger="${esc(pi.trigger || (n.assigneeExpression ? 'taskStart' : 'processStart'))}" sortOrder="${esc(pi.sortOrder ?? n._order ?? 0)}" sortOrderUseExpression="false" />\n`;
  x += decisionsXml(n.decisions, d + 2);
  x += formXml(n.form, d + 2);
  x += `${ind(d + 1)}</Shesha:userTaskSettings>\n${ind(d)}</bpmn:extensionElements>\n`;
  return x;
}

function multiInstanceXml(mi, d) {
  if (!mi) return '';
  return `${ind(d)}<bpmn:multiInstanceLoopCharacteristics${mi.parallel === false ? ' isSequential="true"' : ''}>\n${ind(d + 1)}<bpmn:extensionElements>\n` +
    `${ind(d + 2)}<Shesha:multiInstanceSettings${attr('inputCollection', mi.inputCollection)}${attr('inputElement', mi.inputElement)}${attr('completionCondition', mi.completionCondition)} />\n` +
    `${ind(d + 1)}</bpmn:extensionElements>\n${ind(d)}</bpmn:multiInstanceLoopCharacteristics>\n`;
}

function timerDef(n, d) {
  const id = `TimerEventDefinition_${n.bpmnId.split('_')[1]}`;
  let inner = '';
  if (n.duration) inner = `${ind(d + 1)}<bpmn:timeDuration xsi:type="bpmn:tFormalExpression">${text(n.duration)}</bpmn:timeDuration>\n`;
  else if (n.date) inner = `${ind(d + 1)}<bpmn:timeDate xsi:type="bpmn:tFormalExpression">${text(n.date)}</bpmn:timeDate>\n`;
  else if (n.calculator) inner = `${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:timerEventSettings>\n${ind(d + 3)}<Shesha:timeCalculatorIdentifier${attr('module', n.calculator.module)}${attr('name', n.calculator.name)} />\n` +
    (n.calculator.args ? `${ind(d + 3)}<Shesha:timeCalculatorArguments>${text(JSON.stringify(n.calculator.args))}</Shesha:timeCalculatorArguments>\n` : '') + `${ind(d + 2)}</Shesha:timerEventSettings>\n${ind(d + 1)}</bpmn:extensionElements>\n`;
  return `${ind(d)}<bpmn:timerEventDefinition id="${id}">\n${inner}${ind(d)}</bpmn:timerEventDefinition>\n`;
}

function messageDef(n, d) {
  const id = `MessageEventDefinition_${n.bpmnId.split('_')[1]}`;
  return `${ind(d)}<bpmn:messageEventDefinition id="${id}">\n${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:messageEventSettings${attr('name', n.message)} nameUseExpression="${n.messageExpression ? 'true' : 'false'}"${attr('nameExpression', n.messageExpression || '')} />\n${ind(d + 1)}</bpmn:extensionElements>\n${ind(d)}</bpmn:messageEventDefinition>\n`;
}

function flowCondition(f) {
  const s = f.status ? ` updateStatus="true"${attr('newStatus', f.status.newStatus)}` : ' updateStatus="false"';
  if (f.when?.js !== undefined)
    return `<Shesha:sequenceFlowSettings transitionConditionType="javascript"${attr('transitionConditionJsExpression', f.when.js)}${s} />`;
  let logic = null;
  if (f.decisionUids) {
    const parts = f.decisionUids.map(u => ({ '==': [{ var: 'lastUserDecision' }, u] }));
    logic = parts.length === 1 ? { and: parts } : { or: parts };
  } else if (f.when?.jsonLogic) logic = f.when.jsonLogic;
  if (logic) return `<Shesha:sequenceFlowSettings${attr('transitionCondition', JSON.stringify(logic))} transitionConditionType="jsonLogic" transitionConditionJsExpression=""${s} />`;
  if (f.status) return `<Shesha:sequenceFlowSettings${s} />`;
  return null;
}

function scopeXml(scope, defaults, d) {
  let x = '';
  const inc = new Map(), out = new Map();
  for (const f of scope.flows) {
    (out.get(f.from) || out.set(f.from, []).get(f.from)).push(f);
    (inc.get(f.to) || inc.set(f.to, []).get(f.to)).push(f);
  }
  let order = 10;
  for (const n of scope.nodes) {
    const io = (inc.get(n.id) || []).map(f => `${ind(d + 1)}<bpmn:incoming>${f.bpmnId}</bpmn:incoming>\n`).join('') +
      (out.get(n.id) || []).map(f => `${ind(d + 1)}<bpmn:outgoing>${f.bpmnId}</bpmn:outgoing>\n`).join('');
    const nm = attr('name', n.name);
    if (n.type === 'userTask') n._order = (order += 10);
    const defFlow = (out.get(n.id) || []).find(f => f.default);
    switch (n.type) {
      case 'startEvent': {
        let ext = '';
        if (n.form || n.decisions?.length)
          ext = `${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:startEventSettings${attr('alias', n.alias)} allowAnonymousAccess="false" showOnProgressIndicator="${n.showOnProgressIndicator === true}">\n${decisionsXml(n.decisions, d + 3)}${formXml(n.form, d + 3)}${ind(d + 2)}</Shesha:startEventSettings>\n${ind(d + 1)}</bpmn:extensionElements>\n`;
        x += `${ind(d)}<bpmn:startEvent id="${n.bpmnId}"${nm}>\n${ext}${io}${ind(d)}</bpmn:startEvent>\n`; break;
      }
      case 'endEvent': x += `${ind(d)}<bpmn:endEvent id="${n.bpmnId}"${nm}>\n${io}${ind(d)}</bpmn:endEvent>\n`; break;
      case 'userTask': x += `${ind(d)}<bpmn:userTask id="${n.bpmnId}"${nm}>\n${userTaskSettings(n, defaults, d + 1)}${io}${multiInstanceXml(n.multiInstance, d + 1)}${ind(d)}</bpmn:userTask>\n`; break;
      case 'serviceTask': {
        const args = n.args ? `${ind(d + 3)}<Shesha:serviceTaskArguments>${text(typeof n.args === 'string' ? n.args : JSON.stringify(n.args))}</Shesha:serviceTaskArguments>\n` : '';
        x += `${ind(d)}<bpmn:serviceTask id="${n.bpmnId}"${nm}>\n${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:serviceTaskSettings>\n${ind(d + 3)}<Shesha:serviceTaskIdentifier${attr('module', n.serviceModule)}${attr('name', n.class)} />\n${args}${ind(d + 2)}</Shesha:serviceTaskSettings>\n${ind(d + 1)}</bpmn:extensionElements>\n${io}${multiInstanceXml(n.multiInstance, d + 1)}${ind(d)}</bpmn:serviceTask>\n`; break;
      }
      case 'scriptTask':
        x += `${ind(d)}<bpmn:scriptTask id="${n.bpmnId}"${nm}>\n${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:scriptTaskSettings>\n${ind(d + 3)}<Shesha:javaScript>${text(n.script)}</Shesha:javaScript>\n${ind(d + 2)}</Shesha:scriptTaskSettings>\n${ind(d + 1)}</bpmn:extensionElements>\n${io}${ind(d)}</bpmn:scriptTask>\n`; break;
      case 'sendTask': {
        const rec = n.recipientsExpression
          ? `${ind(d + 3)}<Shesha:sendTaskRecipients useExpression="true"${attr('expression', n.recipientsExpression)} />\n`
          : `${ind(d + 3)}<Shesha:sendTaskRecipients useExpression="false" expression="">\n` + (n.recipients || []).map(r =>
            r.type === 'initiator' ? `${ind(d + 4)}<Shesha:notificationInitiatorRecipient${attr('uid', r.uid)} recipientTypeUid="initiator" />\n`
              : r.type === 'person' ? `${ind(d + 4)}<Shesha:notificationPersonRecipient${attr('uid', r.uid)} recipientTypeUid="person"${attr('personId', r.personId)} />\n`
                : `${ind(d + 4)}<Shesha:notificationRoleRecipient${attr('uid', r.uid)} recipientTypeUid="role">\n${ind(d + 5)}<Shesha:roleIdentifier${attr('module', r.role?.module)}${attr('name', r.role?.name)} />\n${ind(d + 4)}</Shesha:notificationRoleRecipient>\n`).join('') + `${ind(d + 3)}</Shesha:sendTaskRecipients>\n`;
        const data = n.dataExpression ? `${ind(d + 3)}<Shesha:sendTaskNotificationData${attr('expression', n.dataExpression)} />\n` : '';
        x += `${ind(d)}<bpmn:sendTask id="${n.bpmnId}"${nm}>\n${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}<Shesha:sendTaskSettings>\n${ind(d + 3)}<Shesha:notificationIdentifier${attr('module', n.notification?.module)}${attr('name', n.notification?.name)} />\n${data}${rec}${ind(d + 2)}</Shesha:sendTaskSettings>\n${ind(d + 1)}</bpmn:extensionElements>\n${io}${ind(d)}</bpmn:sendTask>\n`; break;
      }
      case 'exclusiveGateway': case 'inclusiveGateway': case 'parallelGateway':
        x += `${ind(d)}<bpmn:${n.type} id="${n.bpmnId}"${nm}${defFlow && n.type !== 'parallelGateway' ? attr('default', defFlow.bpmnId) : ''}>\n${io}${ind(d)}</bpmn:${n.type}>\n`; break;
      case 'boundaryEvent':
        x += `${ind(d)}<bpmn:boundaryEvent id="${n.bpmnId}"${nm} cancelActivity="${n.interrupting === true}" attachedToRef="${n.attachedToBpmnId}">\n${io}${n.event === 'timer' ? timerDef(n, d + 1) : messageDef(n, d + 1)}${ind(d)}</bpmn:boundaryEvent>\n`; break;
      case 'intermediateCatchEvent':
        x += `${ind(d)}<bpmn:intermediateCatchEvent id="${n.bpmnId}"${nm}>\n${io}${timerDef(n, d + 1)}${ind(d)}</bpmn:intermediateCatchEvent>\n`; break;
      case 'subProcess':
        x += `${ind(d)}<bpmn:subProcess id="${n.bpmnId}"${nm}>\n${io}${multiInstanceXml(n.multiInstance, d + 1)}${scopeXml(n, defaults, d + 1)}${ind(d)}</bpmn:subProcess>\n`; break;
    }
  }
  for (const f of scope.flows) {
    const c = flowCondition(f);
    const head = `${ind(d)}<bpmn:sequenceFlow id="${f.bpmnId}"${attr('name', f.label)} sourceRef="${f.srcNode.bpmnId}" targetRef="${f.tgtNode.bpmnId}"`;
    x += c ? `${head}>\n${ind(d + 1)}<bpmn:extensionElements>\n${ind(d + 2)}${c}\n${ind(d + 1)}</bpmn:extensionElements>\n${ind(d)}</bpmn:sequenceFlow>\n` : `${head} />\n`;
  }
  return x;
}

export function diXml(layout, d) {
  let x = '';
  for (const s of layout.shapes) {
    x += `${ind(d)}<bpmndi:BPMNShape id="${s.id}_di" bpmnElement="${s.id}"${s.expanded ? ' isExpanded="true"' : ''}${s.gateway ? ' isMarkerVisible="true"' : ''}>\n${ind(d + 1)}<dc:Bounds x="${r(s.x)}" y="${r(s.y)}" width="${r(s.w)}" height="${r(s.h)}" />\n`;
    if (s.label) x += `${ind(d + 1)}<bpmndi:BPMNLabel>\n${ind(d + 2)}<dc:Bounds x="${r(s.label.x)}" y="${r(s.label.y)}" width="${r(s.label.w)}" height="${r(s.label.h)}" />\n${ind(d + 1)}</bpmndi:BPMNLabel>\n`;
    x += `${ind(d)}</bpmndi:BPMNShape>\n`;
  }
  for (const e of layout.edges) {
    x += `${ind(d)}<bpmndi:BPMNEdge id="${e.id}_di" bpmnElement="${e.id}">\n` + e.points.map(p => `${ind(d + 1)}<di:waypoint x="${r(p.x)}" y="${r(p.y)}" />\n`).join('');
    if (e.label) x += `${ind(d + 1)}<bpmndi:BPMNLabel>\n${ind(d + 2)}<dc:Bounds x="${r(e.label.x)}" y="${r(e.label.y)}" width="${r(e.label.w)}" height="${r(e.label.h)}" />\n${ind(d + 1)}</bpmndi:BPMNLabel>\n`;
    x += `${ind(d)}</bpmndi:BPMNEdge>\n`;
  }
  return x;
}
const r = v => Math.round(v);

export function toXml(model, layout) {
  const { process: p } = model;
  let ext = '';
  if (p.detailsForm || p.subStatusRefList || p.notifications) {
    ext = `    <bpmn:extensionElements>\n      <Shesha:processSettings isStartable="${p.isStartable}">\n${formXml(p.detailsForm, 4)}`;
    if (p.subStatusRefList) ext += `        <Shesha:refListIdentifier${attr('module', p.subStatusRefList.module)}${attr('name', p.subStatusRefList.name)} />\n`;
    if (p.notifications) ext += `        <Shesha:processNotificationsSettings notifyAssigneeOnUserTaskAssignment="${!!p.notifications.assigneeOnAssignment}" notifyInitiatorOnUserTaskCompletion="${!!p.notifications.initiatorOnCompletion}" sendUserTaskSlaReminderNotifications="${!!p.notifications.slaReminders}" />\n`;
    ext += `      </Shesha:processSettings>\n    </bpmn:extensionElements>\n`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:Shesha="https://shesha.io/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="Definitions_${p.id.split('_')[1]}" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="${p.id}"${attr('name', p.name)} isExecutable="true">
${ext}${scopeXml(model, model.defaults || {}, 2)}  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${p.id}">
${diXml(layout, 3)}    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}
