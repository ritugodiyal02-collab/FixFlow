import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INITIAL_MOCK_AUDIT_LOGS,
  INITIAL_MOCK_INVENTORY_CHECKS,
  INITIAL_MOCK_JOBS,
  INITIAL_MOCK_PURCHASE_REQUESTS,
  INITIAL_MOCK_REVISITS,
  INITIAL_MOCK_VISIT_REPORTS,
  MOCK_SLA_ALERTS,
} from '@/src/services/mock/mockData';
import type { ServiceJobDetail } from '@/src/types/domain';
import {
  buildAgentActivityFeed,
  buildGuidedDiagnosisPlan,
  deriveWorkflowSteps,
} from '@/src/utils/technicianWorkflow';

function makeDetail(jobId: string): ServiceJobDetail {
  const job = INITIAL_MOCK_JOBS.find((item) => item.id === jobId);
  if (!job) {
    throw new Error(`Missing test fixture job ${jobId}`);
  }
  return {
    job,
    visitReports: INITIAL_MOCK_VISIT_REPORTS.filter((r) => r.jobId === jobId),
    latestInventoryCheck: INITIAL_MOCK_INVENTORY_CHECKS[jobId] ?? null,
    purchaseRequests: INITIAL_MOCK_PURCHASE_REQUESTS.filter((pr) => pr.jobId === jobId),
    revisit: INITIAL_MOCK_REVISITS.find((rv) => rv.jobId === jobId) ?? null,
    slaAlerts: MOCK_SLA_ALERTS.filter((alert) => alert.jobId === jobId),
    auditTrail: INITIAL_MOCK_AUDIT_LOGS.filter((log) => log.jobId === jobId),
  };
}

test('deriveWorkflowSteps tracks pending, in-progress, completed, and failed states accurately', () => {
  const assignedDetail = makeDetail('JOB-RF-1088');
  const assignedSteps = deriveWorkflowSteps(assignedDetail, {
    connectionState: 'disconnected',
    pendingReport: null,
    pendingAction: null,
    errorMessage: null,
  });
  assert.equal(assignedSteps[0].status, 'pending');
  assert.equal(assignedSteps[1].status, 'pending');

  const awaitingDetail = makeDetail('JOB-AC-2041');
  const awaitingSteps = deriveWorkflowSteps(awaitingDetail, {
    connectionState: 'connected',
    pendingReport: null,
    pendingAction: null,
    errorMessage: null,
  });
  assert.equal(awaitingSteps.find((s) => s.id === 'diagnosis')?.status, 'completed');
  assert.equal(awaitingSteps.find((s) => s.id === 'visit_report')?.status, 'completed');
  assert.equal(awaitingSteps.find((s) => s.id === 'inventory_check')?.status, 'completed');
  assert.equal(awaitingSteps.find((s) => s.id === 'procurement')?.status, 'in_progress');
  assert.equal(awaitingSteps.find((s) => s.id === 'resolution')?.status, 'pending');

  const rejectedDetail: ServiceJobDetail = {
    ...awaitingDetail,
    purchaseRequests: [
      {
        ...awaitingDetail.purchaseRequests[0],
        status: 'REJECTED',
        decisionNote: 'Non-OEM part rejected',
      },
    ],
  };
  const rejectedSteps = deriveWorkflowSteps(rejectedDetail, {
    connectionState: 'disconnected',
    pendingReport: null,
    pendingAction: null,
    errorMessage: null,
  });
  assert.equal(rejectedSteps.find((s) => s.id === 'procurement')?.status, 'failed');
  assert.equal(rejectedSteps.find((s) => s.id === 'resolution')?.status, 'failed');
});

test('deriveWorkflowSteps reflects pending voice report confirmation as in_progress', () => {
  const assignedDetail = makeDetail('JOB-RF-1088');
  const steps = deriveWorkflowSteps(assignedDetail, {
    connectionState: 'connected',
    pendingReport: {
      confirmationId: 'conf-1',
      technician: 'Rohan Verma',
      report: {
        visitDateTimeIso: '2026-12-06T10:00:00Z',
        workPerformed: 'Inspected compressor',
        observations: 'High start current',
        diagnosis: 'Faulty compressor',
        outcome: 'INCOMPLETE',
        requiredPartName: 'LG Compressor',
        requiredQuantity: 1,
      },
    },
    pendingAction: null,
    errorMessage: null,
  });

  assert.equal(steps.find((s) => s.id === 'visit_report')?.status, 'in_progress');
  assert.equal(steps.find((s) => s.id === 'inventory_check')?.status, 'in_progress');
});

test('buildAgentActivityFeed merges live WebSocket events with persisted audit history', () => {
  const detail = makeDetail('JOB-AC-2041');
  const feed = buildAgentActivityFeed(detail, [
    {
      id: 'live-1',
      category: 'visit_reporting',
      title: 'Visit report prepared for review',
      summary: 'Waiting for technician confirmation.',
      status: 'in_progress',
      timestampIso: '2026-12-08T01:50:00Z',
    },
  ]);

  assert.equal(feed[0].id, 'live-1');
  assert.equal(feed[0].status, 'in_progress');
  assert.ok(feed.some((item) => item.category === 'inventory_check'));
  assert.ok(feed.some((item) => item.category === 'purchase_request'));
});

test('buildGuidedDiagnosisPlan produces tailored bilingual steps for refrigerator and AC jobs', () => {
  const rfSteps = buildGuidedDiagnosisPlan(makeDetail('JOB-RF-1088').job);
  assert.ok(rfSteps.length >= 3);
  assert.ok(rfSteps.every((step) => step.voicePromptEn.length > 0 && step.voicePromptHi.length > 0));

  const acPcbSteps = buildGuidedDiagnosisPlan(makeDetail('JOB-AC-2044').job);
  assert.ok(acPcbSteps.some((step) => step.title.toLowerCase().includes('pcb')));
});
