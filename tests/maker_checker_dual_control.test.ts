import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import http from 'node:http';
import {
  FinancialApprovalService,
  type ApprovalActor,
} from '../server/financialApprovalService.ts';
import { createFinancialApprovalRouter } from '../server/financialApprovalRouter.ts';
import {
  CorporateTreasuryEngine,
  type CorporateTreasuryActor,
} from '../server/corporateTreasuryEngine.ts';
import { tronNileVerificationService } from '../server/tron/tronNileVerificationService.ts';
import { OFFICIAL_MAINNET_USDT_CONTRACT } from '../server/tron/tronNetworkConfig.ts';

const OFFICER_NO_APPROVE: ApprovalActor = {
  uid: 'usr_officer_create_only',
  email: 'officer@rukn.local',
  role: 'FINANCE_OFFICER',
  permissions: ['CREATE_FINANCIAL_REQUEST', 'VIEW_APPROVAL_HISTORY'],
};

const OFFICER_WITH_APPROVE: ApprovalActor = {
  uid: 'usr_officer_full',
  email: 'officer.approver@rukn.local',
  role: 'FINANCE_OFFICER',
  permissions: [
    'CREATE_FINANCIAL_REQUEST',
    'APPROVE_FINANCIAL_REQUEST',
    'REJECT_FINANCIAL_REQUEST',
    'VIEW_APPROVAL_HISTORY',
  ],
};

const CHECKER_MANAGER: ApprovalActor = {
  uid: 'usr_checker_manager',
  email: 'manager@rukn.local',
  role: 'FINANCE_MANAGER',
};

const CHECKER_SUPER: ApprovalActor = {
  uid: 'usr_checker_super',
  email: 'super@rukn.local',
  role: 'SUPER_ADMIN',
};

const AUDITOR: ApprovalActor = {
  uid: 'usr_auditor',
  email: 'auditor@rukn.local',
  role: 'AUDITOR',
};

const CUSTOMER: ApprovalActor = {
  uid: 'usr_customer',
  email: 'customer@rukn.local',
  role: 'CUSTOMER',
};

function makeService() {
  return new FinancialApprovalService({ storagePath: ':memory:' });
}

test('Acceptance 1: Employee with CREATE + APPROVE permission creates and self-approves request', async () => {
  const svc = makeService();
  const { request } = await svc.createApprovalRequest(OFFICER_WITH_APPROVE, {
    requestType: 'USER_BALANCE_TOPUP',
    amount: '150',
    currency: 'USDT',
    beneficiaryName: 'خالد أحمد',
    reason: 'اعتماد ذاتي بصلاحية معتمدة',
    submitImmediately: true,
  });

  const approved = await svc.approveRequest(OFFICER_WITH_APPROVE, request.id, {
    reason: 'موافق كمنشئ يملك صلاحية الاعتماد',
    expectedPayloadHash: request.requestPayloadHash,
  });
  assert.equal(approved.request.status, 'APPROVED');
  assert.equal(approved.approvedCount, 1);

  const history = svc.getApprovalHistory(request.id);
  const aprLog = history.find((h) => h.action === 'REQUEST_APPROVED');
  assert.ok(aprLog);
  assert.equal(aprLog.metadata.selfApproved, true);

  const executed = await svc.executeApprovedRequest(OFFICER_WITH_APPROVE, request.id);
  assert.equal(executed.request.status, 'COMPLETED');
});

test('Acceptance 2 & 3: Creator submits -> another authorized reviewer approves or rejects', async () => {
  const svc = makeService();

  // Case 2: approve by another authorized reviewer
  const req1 = await svc.createApprovalRequest(OFFICER_NO_APPROVE, {
    requestType: 'CORPORATE_DEPOSIT',
    amount: '400',
    currency: 'USD',
    reason: 'إيداع بنكي',
    submitImmediately: true,
  });
  const ok = await svc.approveRequest(CHECKER_MANAGER, req1.request.id, { reason: 'مراجعة وموافقة' });
  assert.equal(ok.request.status, 'APPROVED');
  assert.equal(ok.approval.checkerId, CHECKER_MANAGER.uid);

  // Case 3: reject by authorized reviewer
  const req2 = await svc.createApprovalRequest(OFFICER_NO_APPROVE, {
    requestType: 'CORPORATE_DEPOSIT',
    amount: '900',
    currency: 'USD',
    reason: 'إيداع غير مكتمل المستندات',
    submitImmediately: true,
  });
  const rej = await svc.rejectRequest(CHECKER_MANAGER, req2.request.id, 'مستند الإيصال غير واضح');
  assert.equal(rej.request.status, 'REJECTED');
  assert.equal(rej.approval.decision, 'REJECTED');
});

test('Acceptance 4: Employee without approval permission is strictly rejected', async () => {
  const svc = makeService();
  const { request } = await svc.createApprovalRequest(OFFICER_NO_APPROVE, {
    requestType: 'CORPORATE_TRANSFER',
    amount: '200',
    currency: 'ILS',
    reason: 'تحويل مؤسسي',
    submitImmediately: true,
  });

  await assert.rejects(() => svc.approveRequest(OFFICER_NO_APPROVE, request.id), /APPROVE_FINANCIAL_REQUEST|غير كافية/);
  await assert.rejects(() => svc.approveRequest(AUDITOR, request.id), /AUDITOR/);
  await assert.rejects(() => svc.approveRequest(CUSTOMER, request.id), /CUSTOMER/);
  await assert.rejects(() => svc.rejectRequest(OFFICER_NO_APPROVE, request.id, 'محاولة غير مصرح بها'), /REJECT_FINANCIAL_REQUEST|غير كافية/);
});

test('Acceptance 5: Request requiring 2 approvals does NOT execute until both complete (idempotent)', async () => {
  const svc = makeService();
  const { request } = await svc.createApprovalRequest(CHECKER_MANAGER, {
    requestType: 'USDT_EXTERNAL_WITHDRAWAL', // policy requires 2 approvers
    amount: '2000',
    currency: 'USDT',
    beneficiaryId: 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV',
    reason: 'سحب خارجي يتطلب موافقتين',
    submitImmediately: true,
  });
  assert.equal(request.requiredApprovers, 2);

  // Creator with permission approves stage 1 -> still PENDING_REVIEW
  const stage1 = await svc.approveRequest(CHECKER_MANAGER, request.id, { reason: 'موافقة أولى' });
  assert.equal(stage1.request.status, 'PENDING_REVIEW');
  assert.equal(stage1.approvedCount, 1);
  assert.equal(stage1.remainingApprovals, 1);

  // Execution blocked until 2nd approval completes
  await assert.rejects(
    () => svc.executeApprovedRequest(CHECKER_SUPER, request.id),
    /غير مكتمل الاعتماد/
  );

  // Same user cannot fulfill stage 2 alone
  await assert.rejects(
    () => svc.approveRequest(CHECKER_MANAGER, request.id, { reason: 'مكرر' }),
    /مسبقاً/
  );

  // Stage 2 by second approver -> APPROVED
  const stage2 = await svc.approveRequest(CHECKER_SUPER, request.id, { reason: 'موافقة ثانية' });
  assert.equal(stage2.request.status, 'APPROVED');
  assert.equal(stage2.approvedCount, 2);

  // Concurrent execution executes strictly ONCE
  let execCount = 0;
  await Promise.all([
    svc.executeApprovedRequest(CHECKER_SUPER, request.id, () => {
      execCount++;
      return { ok: true };
    }),
    svc.executeApprovedRequest(CHECKER_MANAGER, request.id, () => {
      execCount++;
      return { ok: true };
    }),
  ]);
  assert.equal(execCount, 1);
});

test('Payload tamper invalidates prior approvals & audit logs remain immutable', async () => {
  const svc = makeService();
  const { request } = await svc.createApprovalRequest(CHECKER_MANAGER, {
    requestType: 'CORPORATE_TRANSFER',
    amount: '100',
    currency: 'USD',
    reason: 'تحويل للاختبار',
    submitImmediately: true,
  });
  await svc.approveRequest(CHECKER_MANAGER, request.id);
  const mod = await svc.modifyRequestPayload(CHECKER_MANAGER, request.id, { amount: '500' });
  assert.equal(mod.invalidatedApprovalsCount, 1);
  assert.equal(mod.request.status, 'PENDING_REVIEW');

  const logs = svc.getApprovalHistory(request.id);
  const firstAction = logs[0].action;
  logs[0].action = 'TAMPERED';
  assert.equal(svc.getApprovalHistory(request.id)[0].action, firstAction);
});

test('API allows authorized self-approval & blocks unauthorized roles; corporate deposits allow authorized self-approval', async () => {
  const svc = makeService();
  const app = express();
  app.use(express.json());
  const users: Record<string, { uid: string; email: string; role: string }> = {
    mgr: { uid: 'api_mgr', email: 'mgr@rukn.local', role: 'FINANCE_MANAGER' },
    off: { uid: 'api_off', email: 'off@rukn.local', role: 'FINANCE_OFFICER' },
    aud: { uid: 'api_aud', email: 'aud@rukn.local', role: 'AUDITOR' },
  };
  const authMw = (req: express.Request & { authUser?: { uid: string; email: string; emailVerified: boolean; idToken: string } }, res: express.Response, next: express.NextFunction) => {
    const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const u = users[tok];
    if (!u) return res.status(401).json({ ok: false });
    req.authUser = { uid: u.uid, email: u.email, emailVerified: true, idToken: tok };
    return next();
  };
  app.use('/api', createFinancialApprovalRouter({
    requireAuth: authMw,
    requireAdmin: authMw,
    resolveAdminRole: async (u) => Object.values(users).find((x) => x.uid === u.uid)?.role || null,
    service: svc,
  }));
  const srv = http.createServer(app);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

  try {
    const cRes = await fetch(`${base}/api/admin/approvals/requests`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mgr', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'CORPORATE_DEPOSIT',
        amount: '300',
        currency: 'USD',
        reason: 'إيداع عبر API',
        submitImmediately: true,
      }),
    });
    assert.equal(cRes.status, 201);
    const created = (await cRes.json()) as { request: { id: string; requestPayloadHash: string } };

    // Unauthorized officer rejected (403)
    const offRes = await fetch(`${base}/api/admin/approvals/requests/${created.request.id}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer off', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(offRes.status, 403);

    // Auditor rejected (403)
    const audRes = await fetch(`${base}/api/admin/approvals/requests/${created.request.id}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer aud', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(audRes.status, 403);

    // Authorized creator (mgr) self-approves successfully (200)
    const selfRes = await fetch(`${base}/api/admin/approvals/requests/${created.request.id}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mgr', 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedPayloadHash: created.request.requestPayloadHash }),
    });
    assert.equal(selfRes.status, 200);
  } finally {
    srv.close();
  }

  // Corporate deposit self-approval works in engine; AUDITOR blocked
  const engine = new CorporateTreasuryEngine({ storagePath: ':memory:', requireDualApproval: true });
  const mgr: CorporateTreasuryActor = { uid: 'dep_mgr', email: 'm@rukn.local', role: 'FINANCE_MANAGER' };
  const aud: CorporateTreasuryActor = { uid: 'dep_aud', email: 'a@rukn.local', role: 'AUDITOR' };
  const dep = await engine.createCorporateDeposit(mgr, {
    assetCode: 'USD',
    sourceType: 'CASH',
    amount: '250',
    paymentReference: 'SELF-DEP-01',
  });
  await assert.rejects(() => engine.reviewAndTransitionDeposit(aud, dep.id, 'COMPLETE'), /AUDITOR/);
  const done = await engine.reviewAndTransitionDeposit(mgr, dep.id, 'COMPLETE');
  assert.equal(done.status, 'COMPLETED');

  // Verify SQL migration 007 contains permissions & zero old self-approval error text
  const sql006 = fs.readFileSync('supabase/migrations/006_maker_checker_dual_control.sql', 'utf8');
  const sql007 = fs.readFileSync('supabase/migrations/007_allow_self_approval_with_permissions.sql', 'utf8');
  const forbiddenMsg = 'لا يمكنك اعتماد طلب قمت بإنشائه';
  assert.equal(sql006.includes(forbiddenMsg), false);
  assert.equal(sql007.includes(forbiddenMsg), false);
  for (const perm of [
    'CREATE_FINANCIAL_REQUEST',
    'APPROVE_FINANCIAL_REQUEST',
    'REJECT_FINANCIAL_REQUEST',
    'VIEW_APPROVAL_HISTORY',
  ]) {
    assert.ok(sql007.includes(perm), `Missing SQL permission: ${perm}`);
  }
});

test('Nile Testnet verification service rejects Mainnet USDT contract on Nile', async () => {
  const res = await tronNileVerificationService.verifyOfficialUsdtContract({
    network: 'nile',
    contractAddress: OFFICIAL_MAINNET_USDT_CONTRACT,
  });
  assert.equal(res.status, 'MAINNET_CONTRACT_ON_NILE_FORBIDDEN');
  assert.equal(res.isOfficialMainnetAddress, true);
});
